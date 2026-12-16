"""AI 찬스(옛 이름 힌트) 이용 한도와 사용권.

규칙
- 어드민: 무제한.
- 그 밖의 모든 사용자(손님 포함): 대국 한 판마다 무료 ``settings.ai_chance_free_per_game``회
  (기본 3회). 사용 횟수는 ``games.hint_count``로 센다.
- 무료 횟수를 다 쓰면 계정의 사용권에서 쓴다. 무제한 사용권이 유효하면 차감 없이,
  아니면 횟수 사용권(5·10·30·100회)에서 1회씩 차감한다(만료가 빠른 것부터).
- 사용권은 계정에 붙으므로 구글 계정을 연동한 세션만 쓸 수 있다.
- 계정마다 처음 한 번 50회 사용권(welcome_50)을 무료로 준다(:func:`grant_welcome_pass`).

예상 형세(대국 중 형세판단)도 같은 방식이다: 대국당 무료 ``settings.estimate_free_per_game``회
(기본 3회, ``games.estimate_count``로 셈). 사용권도 기능별로 따로 둔다(``ai_chance_passes.kind``):
AI 찬스 사용권은 AI 찬스에만, 형세 판단 사용권은 예상 형세에만 쓴다. 구글 연동 시 두 가지
50회권을 한 장씩 준다(welcome_50, estimate_welcome_50).

결제는 아직 없다. 결제 완료 처리나 운영자 지급이 생기면 :func:`grant_pass`를 부르면 된다.
"""
from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import Select, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.deps import is_admin
from app.models import AiChancePass, Game, Session

# 횟수 제한이 붙는 기능. 무료 횟수와 사용권 모두 기능마다 따로다.
ChanceKind = Literal["hint", "estimate"]


def _free_per_game(kind: ChanceKind) -> int:
    if kind == "estimate":
        return settings.estimate_free_per_game
    return settings.ai_chance_free_per_game


def _used(game: Game, kind: ChanceKind) -> int:
    if kind == "estimate":
        return game.estimate_count or 0
    return game.hint_count or 0


def used_column(kind: ChanceKind) -> str:
    """대국 락을 잡은 뒤 ``db.refresh(game, [...])``로 다시 읽을 열 이름."""
    return "estimate_count" if kind == "estimate" else "hint_count"


@dataclass(frozen=True)
class PassProduct:
    code: str
    count: int | None  # None = 무제한
    valid_days: int | None = None  # None = 만료 없음
    sellable: bool = True  # False면 판매하지 않는 지급 전용 상품
    kind: ChanceKind = "hint"  # 어느 기능에 쓰는 사용권인지


# 계정마다 처음 한 번 무료로 주는 사용권(기능별 한 장씩).
WELCOME_PRODUCT = "welcome_50"
ESTIMATE_WELCOME_PRODUCT = "estimate_welcome_50"
WELCOME_PRODUCTS: dict[ChanceKind, str] = {
    "hint": WELCOME_PRODUCT,
    "estimate": ESTIMATE_WELCOME_PRODUCT,
}

# 판매 단위. 가격·무제한 사용권의 기간은 유료화할 때 정한다(지금은 만료 없음).
PASS_PRODUCTS: dict[str, PassProduct] = {
    p.code: p
    for p in (
        PassProduct("pass_5", 5),
        PassProduct("pass_10", 10),
        PassProduct("pass_30", 30),
        PassProduct("pass_100", 100),
        PassProduct("pass_unlimited", None),
        PassProduct(WELCOME_PRODUCT, 50, sellable=False),
        PassProduct("estimate_pass_5", 5, kind="estimate"),
        PassProduct("estimate_pass_10", 10, kind="estimate"),
        PassProduct("estimate_pass_30", 30, kind="estimate"),
        PassProduct("estimate_pass_100", 100, kind="estimate"),
        PassProduct("estimate_pass_unlimited", None, kind="estimate"),
        PassProduct(ESTIMATE_WELCOME_PRODUCT, 50, sellable=False, kind="estimate"),
    )
}


class AiChanceLimitReached(Exception):
    """무료 횟수와 사용권을 모두 써서 더 쓸 수 없다."""


@dataclass(frozen=True)
class AiChanceStatus:
    unlimited: bool  # 어드민이거나 유효한 무제한 사용권이 있음
    free_per_game: int
    free_remaining: int  # 이 대국에서 남은 무료 횟수
    pass_remaining: int  # 계정의 횟수 사용권 잔여 합계

    @property
    def remaining(self) -> int | None:
        """이 대국에서 지금 더 쓸 수 있는 횟수. None = 무제한."""
        if self.unlimited:
            return None
        return self.free_remaining + self.pass_remaining


def now_utc_naive() -> dt.datetime:
    # DB 시각은 naive UTC로 저장된다.
    return dt.datetime.now(dt.UTC).replace(tzinfo=None)


def _active_passes(
    account_id: int, now: dt.datetime, kind: ChanceKind
) -> Select[AiChancePass]:
    return select(AiChancePass).where(
        AiChancePass.account_id == account_id,
        AiChancePass.kind == kind,
        or_(AiChancePass.expires_at.is_(None), AiChancePass.expires_at > now),
    )


async def account_passes(
    db: AsyncSession, account_id: int | None, kind: ChanceKind = "hint"
) -> tuple[bool, int]:
    """(유효한 무제한 사용권 여부, 횟수 사용권 잔여 합계)."""
    if account_id is None:
        return False, 0
    now = now_utc_naive()
    sub = _active_passes(account_id, now, kind).subquery()
    row = (
        await db.execute(
            select(
                func.count().filter(sub.c.granted.is_(None)),
                func.coalesce(func.sum(sub.c.remaining), 0),
            ).select_from(sub)
        )
    ).one()
    return int(row[0]) > 0, int(row[1])


async def ai_chance_status(
    db: AsyncSession, sess: Session, game: Game, kind: ChanceKind = "hint"
) -> AiChanceStatus:
    free = _free_per_game(kind)
    free_remaining = max(0, free - _used(game, kind))
    if await is_admin(db, sess):
        return AiChanceStatus(True, free, free_remaining, 0)
    unlimited, pass_remaining = await account_passes(db, sess.account_id, kind)
    return AiChanceStatus(unlimited, free, free_remaining, pass_remaining)


async def consume_ai_chance(
    db: AsyncSession, sess: Session, game: Game, kind: ChanceKind = "hint"
) -> None:
    """AI 찬스(또는 예상 형세) 1회를 쓴다(커밋은 호출자가).

    쓸 수 없으면 :class:`AiChanceLimitReached`.

    대국 락을 잡은 채 부른다. 사용권 차감은 조건부 UPDATE라 다른 대국의 동시 요청과
    겹쳐도 잔여가 음수가 되지 않는다.
    """
    status = await ai_chance_status(db, sess, game, kind)
    if not status.unlimited and status.free_remaining <= 0:
        if sess.account_id is None:
            raise AiChanceLimitReached
        now = now_utc_naive()
        candidates = (
            await db.execute(
                _active_passes(sess.account_id, now, kind)
                .where(AiChancePass.remaining > 0)
                # 만료가 있는 것부터, 그다음 오래된 것부터 쓴다.
                .order_by(
                    AiChancePass.expires_at.is_(None),
                    AiChancePass.expires_at,
                    AiChancePass.id,
                )
                .with_only_columns(AiChancePass.id)
            )
        ).scalars().all()
        for pass_id in candidates:
            res = await db.execute(
                update(AiChancePass)
                .where(AiChancePass.id == pass_id, AiChancePass.remaining > 0)
                .values(remaining=AiChancePass.remaining - 1)
            )
            if res.rowcount:  # type: ignore[attr-defined]  # CursorResult에만 있다
                break
        else:
            raise AiChanceLimitReached
    if kind == "estimate":
        game.estimate_count = (game.estimate_count or 0) + 1
    else:
        game.hint_count = (game.hint_count or 0) + 1


async def grant_pass(
    db: AsyncSession,
    account_id: int,
    product_code: str,
    *,
    source: str = "purchase",
    order_ref: str | None = None,
) -> AiChancePass:
    """계정에 사용권을 지급한다(커밋은 호출자가). 결제 완료·운영자 지급에서 쓴다."""
    product = PASS_PRODUCTS[product_code]
    expires_at = (
        now_utc_naive() + dt.timedelta(days=product.valid_days)
        if product.valid_days is not None
        else None
    )
    row = AiChancePass(
        account_id=account_id,
        product=product.code,
        kind=product.kind,
        granted=product.count,
        remaining=product.count,
        expires_at=expires_at,
        source=source,
        order_ref=order_ref,
    )
    db.add(row)
    await db.flush()
    return row


def welcome_order_ref(account_id: int, kind: ChanceKind = "hint") -> str:
    prefix = "estimate_welcome" if kind == "estimate" else "welcome"
    return f"{prefix}:{account_id}"


async def grant_welcome_pass(db: AsyncSession, account_id: int) -> bool:
    """계정에 첫 무료 사용권(AI 찬스 50회 + 형세 판단 50회)을 한 번만 준다(커밋은 호출자가).
    하나라도 새로 줬으면 True.

    주문 번호를 ``welcome:<계정 id>``·``estimate_welcome:<계정 id>``로 고정해, 여러 번
    불려도(로그인마다, 마이그레이션 보충분과 겹쳐도) 계정당 기능별 한 장만 남는다.
    """
    granted_any = False
    for kind, product in WELCOME_PRODUCTS.items():
        ref = welcome_order_ref(account_id, kind)
        exists = (
            await db.execute(select(AiChancePass.id).where(AiChancePass.order_ref == ref))
        ).scalar_one_or_none()
        if exists is not None:
            continue
        await grant_pass(db, account_id, product, source="grant", order_ref=ref)
        granted_any = True
    return granted_any
