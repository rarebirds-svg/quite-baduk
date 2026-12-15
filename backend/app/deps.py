"""Dependency injection helpers."""
from __future__ import annotations

from collections.abc import AsyncGenerator
from typing import Annotated

from fastapi import Cookie, Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

import app.db as _db_module
from app import last_seen_cache
from app.config import settings
from app.models import Account, Session

COOKIE_SESSION = "baduk_session"


def bearer_token(authorization: str | None) -> str | None:
    """Authorization 헤더에서 Bearer 토큰을 추출한다. 형식이 다르면 None.

    RFC 7235에 따라 스킴 이름은 대소문자 무관("bearer"/"BEARER" 허용).
    """
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip() or None
    return None


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with _db_module.AsyncSessionLocal() as s:
        yield s


# Type alias used by every endpoint that needs a DB session — keeps signatures
# short and satisfies ruff B008 (no Depends() in default-argument position).
DbSession = Annotated[AsyncSession, Depends(get_db)]


async def get_current_session(
    db: DbSession,
    baduk_session: Annotated[str | None, Cookie()] = None,
    authorization: Annotated[str | None, Header()] = None,
) -> Session:
    """Resolve the current session from the cookie (web) or the
    ``Authorization: Bearer`` header (Capacitor app shell), bumping
    ``last_seen_at``. Cookie wins when both are present.

    Raises 401 if neither credential resolves to a live session row.
    """
    token = baduk_session or bearer_token(authorization)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="no_session"
        )
    result = await db.execute(select(Session).where(Session.token == token))
    sess = result.scalar_one_or_none()
    if sess is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid_session"
        )
    # last_seen_at은 디바운스 캐시(app.last_seen_cache)에 메모리 stamp만 한다.
    # 60s 단위로 백그라운드 flusher가 DB UPDATE. SELECT 직후 다른 코루틴이
    # 세션을 삭제하는 race는 다음 요청의 SELECT가 401로 처리한다.
    last_seen_cache.stamp(sess.id)
    return sess


async def get_optional_session(
    db: DbSession,
    baduk_session: Annotated[str | None, Cookie()] = None,
    authorization: Annotated[str | None, Header()] = None,
) -> Session | None:
    """:func:`get_current_session`의 익명 허용판 — 자격증명이 없거나
    무효하면 401 대신 ``None``을 돌려준다.

    공개 콘텐츠(데일리 퍼즐·관전)에서 세션 유무로 동작을 나누되 로그인
    벽은 세우지 않을 때 쓴다. 유효한 세션이면 인증 경로와 동일하게
    ``last_seen_at``을 디바운스 stamp 한다.
    """
    token = baduk_session or bearer_token(authorization)
    if not token:
        return None
    result = await db.execute(select(Session).where(Session.token == token))
    sess = result.scalar_one_or_none()
    if sess is None:
        return None
    last_seen_cache.stamp(sess.id)
    return sess


# Admin gate: the app has no proper admin auth layer — for the single-operator
# dev use case we gate on a well-known nickname key. The `대공` key is
# case-folded NFKC, matching what `session.nickname_key` stores. Registering
# that nickname first is effectively how you claim admin access.
ADMIN_NICKNAME_KEYS: frozenset[str] = frozenset({"대공", "레어버드"})


async def is_email_admin(db: AsyncSession, sess: Session) -> bool:
    """``ADMIN_EMAILS``에 있는 구글 계정과 연동된 세션인지.

    예약 닉네임은 비어 있으면 누구나 선점할 수 있으므로, 회원 이메일 같은
    개인정보는 이 판정을 통과한 어드민에게만 준다.
    계정 이메일은 구글이 검증한(email_verified) 값만 저장되므로 그대로 비교한다.
    """
    emails = settings.admin_email_set
    if not emails or sess.account_id is None:
        return False
    email = (
        await db.execute(select(Account.email).where(Account.id == sess.account_id))
    ).scalar_one_or_none()
    return email is not None and email.strip().lower() in emails


async def is_admin(db: AsyncSession, sess: Session) -> bool:
    """예약 닉네임 키이거나, ``ADMIN_EMAILS``에 있는 구글 계정과 연동된 세션이면 어드민."""
    if sess.nickname_key in ADMIN_NICKNAME_KEYS:
        return True
    return await is_email_admin(db, sess)


CurrentSession = Annotated[Session, Depends(get_current_session)]
OptionalSession = Annotated[Session | None, Depends(get_optional_session)]


async def require_admin(sess: CurrentSession, db: DbSession) -> Session:
    if not await is_admin(db, sess):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="admin_only"
        )
    return sess


AdminSession = Annotated[Session, Depends(require_admin)]
