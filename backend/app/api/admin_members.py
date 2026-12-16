# 어드민 회원 현황 API — 구글 계정을 연동한 회원 목록과 요약 수치를 돌려준다.
from __future__ import annotations

import datetime as dt

from fastapi import APIRouter, Response
from pydantic import BaseModel
from sqlalchemy import case, func, or_, select

from app.config import settings
from app.core.nickname import normalize, to_key
from app.deps import AdminSession, DbSession, is_email_admin
from app.entitlements import now_utc_naive
from app.models import Account, AiChancePass, Game, Session
from app.schemas.datetime_utc import UtcDatetime

router = APIRouter(prefix="/api/admin", tags=["admin"])

RECENT_DAYS = 7


class AdminMemberRow(BaseModel):
    id: int
    nickname: str | None  # 없거나, emails_masked일 때 구글 이름·이메일에서 온 값이면 None
    email: str | None  # AdminMembers.emails_masked면 가린 값
    session_id: int | None  # 가장 최근 연동 세션(만료·해제됐으면 None)
    joined_at: UtcDatetime
    last_seen_at: UtcDatetime
    last_game_at: UtcDatetime | None
    games: int
    wins: int
    losses: int
    preferred_ai_rank: str | None
    pass_unlimited: bool
    pass_remaining: int
    pass_granted: int


class AdminMembersSummary(BaseModel):
    total: int
    new_recent: int
    active_recent: int
    with_games: int
    passes_used: int  # 횟수 사용권에서 차감된 횟수 합계
    recent_days: int


class AdminMembers(BaseModel):
    summary: AdminMembersSummary
    emails_masked: bool
    rows: list[AdminMemberRow]


def mask_email(email: str) -> str:
    local, _, domain = email.partition("@")
    return f"{local[:2] if len(local) > 2 else ''}***@{domain}"


def _from_google(nickname: str, acc: Account) -> bool:
    """구글로 바로 시작한 세션의 닉네임은 구글 이름이나 이메일 앞부분에서 만들어진다."""
    local = (acc.email or "").partition("@")[0]
    sources = {
        to_key(normalize(v[: settings.nickname_max_len])) for v in (acc.display_name, local) if v
    }
    return to_key(nickname) in sources


@router.get("/members", response_model=AdminMembers)
async def list_members(
    admin: AdminSession, db: DbSession, response: Response
) -> AdminMembers:
    response.headers["Cache-Control"] = "no-store"  # 개인정보라 어디에도 캐시하지 않는다.
    now = now_utc_naive()
    show_email = await is_email_admin(db, admin)
    accounts = (
        await db.execute(
            select(Account)
            .where(Account.provider == "google")
            .order_by(Account.created_at.desc(), Account.id.desc())
        )
    ).scalars().all()

    # 오래된 것부터 덮어써서 계정마다 가장 최근 세션만 남긴다.
    sessions = {
        s.account_id: s
        for s in (
            await db.execute(
                select(Session)
                .where(Session.account_id.is_not(None))
                .order_by(Session.last_seen_at, Session.id)
            )
        ).scalars()
    }
    games = {
        r.account_id: r
        for r in (
            await db.execute(
                select(
                    Game.account_id,
                    func.count().label("total"),
                    func.sum(case((Game.winner == "user", 1), else_=0)).label("wins"),
                    func.sum(case((Game.winner == "ai", 1), else_=0)).label("losses"),
                    func.max(Game.started_at).label("last_at"),
                )
                .where(Game.account_id.is_not(None))
                .group_by(Game.account_id)
            )
        )
    }
    game_nicknames = {
        account_id: nickname
        for account_id, nickname in (
            await db.execute(
                select(Game.account_id, Game.user_nickname).where(
                    Game.id.in_(
                        select(func.max(Game.id))
                        .where(Game.account_id.is_not(None))
                        .group_by(Game.account_id)
                    )
                )
            )
        ).all()
    }
    valid = or_(AiChancePass.expires_at.is_(None), AiChancePass.expires_at > now)
    # 무제한 사용권은 두 값이 NULL이라 0으로 센다.
    remaining = func.coalesce(AiChancePass.remaining, 0)
    granted = func.coalesce(AiChancePass.granted, 0)
    passes = {
        r.account_id: r
        for r in (
            await db.execute(
                select(
                    AiChancePass.account_id,
                    func.sum(case((valid & AiChancePass.granted.is_(None), 1), else_=0)).label(
                        "unlimited"
                    ),
                    func.sum(case((valid, remaining), else_=0)).label("remaining"),
                    func.sum(case((valid, granted), else_=0)).label("granted"),
                    func.sum(granted - remaining).label("used"),
                )
                # 이 표는 AI 찬스 사용권 기준(형세 판단 사용권은 따로 센다).
                .where(AiChancePass.kind == "hint")
                .group_by(AiChancePass.account_id)
            )
        )
    }

    rows: list[AdminMemberRow] = []
    for acc in accounts:
        sess = sessions.get(acc.id)
        game = games.get(acc.id)
        pas = passes.get(acc.id)
        seen = [acc.last_login_at]
        if sess is not None:
            seen.append(sess.last_seen_at)
        if game is not None:
            seen.append(game.last_at)
        nickname = sess.nickname if sess is not None else game_nicknames.get(acc.id)
        email = acc.email
        if not show_email:
            if email is not None:
                email = mask_email(email)
            if nickname is not None and _from_google(nickname, acc):
                nickname = None
        rows.append(
            AdminMemberRow(
                id=acc.id,
                nickname=nickname,
                email=email,
                session_id=sess.id if sess is not None else None,
                joined_at=acc.created_at,
                last_seen_at=max(seen),
                last_game_at=game.last_at if game is not None else None,
                games=game.total if game is not None else 0,
                wins=game.wins if game is not None else 0,
                losses=game.losses if game is not None else 0,
                preferred_ai_rank=acc.preferred_ai_rank,
                pass_unlimited=pas is not None and pas.unlimited > 0,
                pass_remaining=pas.remaining if pas is not None else 0,
                pass_granted=pas.granted if pas is not None else 0,
            )
        )

    since = now - dt.timedelta(days=RECENT_DAYS)
    return AdminMembers(
        summary=AdminMembersSummary(
            total=len(rows),
            new_recent=sum(r.joined_at >= since for r in rows),
            active_recent=sum(r.last_seen_at >= since for r in rows),
            with_games=sum(r.games > 0 for r in rows),
            passes_used=sum(passes[a.id].used for a in accounts if a.id in passes),
            recent_days=RECENT_DAYS,
        ),
        emails_masked=not show_email,
        rows=rows,
    )
