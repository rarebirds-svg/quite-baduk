"""AI 찬스 보유 현황 — 설정 화면의 계정 칸에서 사용권 잔여 횟수를 보여 줄 때 쓴다."""
from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import or_, select

from app.config import settings
from app.deps import CurrentSession, DbSession, is_admin
from app.entitlements import account_passes, now_utc_naive
from app.models import AiChancePass
from app.schemas.datetime_utc import UtcDatetime

router = APIRouter(prefix="/api/ai-chance", tags=["ai-chance"])


class PassEntry(BaseModel):
    product: str
    kind: str  # hint(AI 찬스) | estimate(예상 형세)
    granted: int | None  # None = 무제한
    remaining: int | None
    expires_at: UtcDatetime | None


class AiChanceWallet(BaseModel):
    admin: bool
    linked: bool  # 구글 계정 연동 여부(사용권은 계정에만 붙는다)
    free_per_game: int
    unlimited: bool
    pass_remaining: int
    # 예상 형세(형세 판단) 사용권 — AI 찬스와 따로 센다.
    estimate_free_per_game: int
    estimate_unlimited: bool
    estimate_pass_remaining: int
    passes: list[PassEntry]


@router.get("", response_model=AiChanceWallet)
async def wallet(db: DbSession, sess: CurrentSession) -> AiChanceWallet:
    admin = await is_admin(db, sess)
    unlimited, remaining = await account_passes(db, sess.account_id)
    est_unlimited, est_remaining = await account_passes(db, sess.account_id, "estimate")
    passes: list[PassEntry] = []
    if sess.account_id is not None:
        now = now_utc_naive()
        rows = (
            await db.execute(
                select(AiChancePass)
                .where(
                    AiChancePass.account_id == sess.account_id,
                    or_(AiChancePass.expires_at.is_(None), AiChancePass.expires_at > now),
                    or_(AiChancePass.granted.is_(None), AiChancePass.remaining > 0),
                )
                .order_by(AiChancePass.id)
            )
        ).scalars().all()
        passes = [
            PassEntry(
                product=r.product,
                kind=r.kind,
                granted=r.granted,
                remaining=r.remaining,
                expires_at=r.expires_at,
            )
            for r in rows
        ]
    return AiChanceWallet(
        admin=admin,
        linked=sess.account_id is not None,
        free_per_game=settings.ai_chance_free_per_game,
        unlimited=admin or unlimited,
        pass_remaining=remaining,
        estimate_free_per_game=settings.estimate_free_per_game,
        estimate_unlimited=admin or est_unlimited,
        estimate_pass_remaining=est_remaining,
        passes=passes,
    )
