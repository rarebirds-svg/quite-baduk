# 프로 기보 관리자 API — 직접 기록한 SGF 업로드·목록·삭제 (관리자 전용)
from __future__ import annotations

from datetime import date

from fastapi import APIRouter, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy import delete as _sa_delete
from sqlalchemy import select

from app.core.pro.classify import classify_collection
from app.core.sgf.import_sgf import InvalidProSgf, decode_sgf_bytes, parse_pro_sgf
from app.deps import AdminSession, DbSession
from app.models import ProGame

router = APIRouter(prefix="/api/admin/pro-games", tags=["admin"])

# 운영자가 공개 중계를 보며 착수를 직접 기록해 올린 기보의 출처 표시.
# 외부 SGF·기보 DB를 복제하지 않는다는 운영 원칙의 기록용
# (docs/ops/runbooks/pro-game-manual-entry.md).
MANUAL_SOURCE_NOTE = "manual:inkbaduk"


class UploadResult(BaseModel):
    inserted: int
    skipped: int
    failed: list[str]


class AdminProRow(BaseModel):
    id: int
    collection: str
    black_player: str
    white_player: str
    event: str | None
    game_date: date | None
    result: str | None
    move_count: int
    source_note: str | None


class AdminProList(BaseModel):
    rows: list[AdminProRow]


@router.post("", response_model=UploadResult)
async def upload_pro_games(
    _: AdminSession,
    db: DbSession,
    files: list[UploadFile],
) -> UploadResult:
    """직접 기록한 SGF를 파싱·정제해 적재한다. 해설·변화도·출처 속성은 정제 단계에서
    빠지고 본선 수순과 기본 메타만 남는다.

    컬렉션은 대회명으로 world/masterpiece를 가른다 — 예전처럼 'recent'로 넣으면 1년이
    지나 '최근 기보' 탭에서 빠진 뒤 어느 탭에도 보이지 않는다. 대국일(DT)이 없으면
    목록 어디에도 정렬되지 않으므로 거부한다. content_hash가 이미 있으면 스킵."""
    inserted = 0
    skipped = 0
    failed: list[str] = []
    seen: set[str] = set()
    for f in files:
        raw = decode_sgf_bytes(await f.read())
        try:
            parsed = parse_pro_sgf(raw)
        except InvalidProSgf:
            failed.append(f.filename or "(unnamed)")
            continue
        if parsed.game_date is None:
            failed.append(f"{f.filename or '(unnamed)'} (DT 없음)")
            continue
        dup = (
            await db.execute(
                select(ProGame.id).where(
                    ProGame.content_hash == parsed.content_hash
                )
            )
        ).scalar_one_or_none()
        if parsed.content_hash in seen or dup is not None:
            skipped += 1
            continue
        db.add(
            ProGame.from_parsed(
                parsed,
                collection=classify_collection(parsed.event),
                source_note=MANUAL_SOURCE_NOTE,
            )
        )
        seen.add(parsed.content_hash)
        inserted += 1
    await db.commit()
    return UploadResult(inserted=inserted, skipped=skipped, failed=failed)


@router.get("", response_model=AdminProList)
async def list_pro_games(_: AdminSession, db: DbSession) -> AdminProList:
    """관리자 관리 화면용 전체 목록 (최근 등록 순)."""
    games = (
        await db.execute(select(ProGame).order_by(ProGame.id.desc()))
    ).scalars().all()
    return AdminProList(
        rows=[AdminProRow.model_validate(g, from_attributes=True) for g in games]
    )


@router.delete("/{game_id}")
async def delete_pro_game(
    game_id: int,
    _: AdminSession,
    db: DbSession,
) -> dict[str, bool]:
    res = await db.execute(_sa_delete(ProGame).where(ProGame.id == game_id))
    await db.commit()
    if getattr(res, "rowcount", 0) == 0:
        raise HTTPException(status_code=404, detail="pro_game_not_found")
    return {"deleted": True}
