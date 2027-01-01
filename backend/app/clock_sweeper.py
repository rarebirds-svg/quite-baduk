"""시간 초과 대국 정리 루프.

사용자가 탭을 닫고 떠나도 시계는 서버 시각으로 계속 흐른다. 이 루프가 주기적으로
시간을 넘긴 진행 중 대국을 찾아 시간패(한 수도 두지 않았으면 중단)로 끝낸다.
시계가 없는 대국(어드민·배포 전 대국)은 app/stale_games.py가 맡는다.
"""
from __future__ import annotations

import asyncio
import datetime as dt
from collections.abc import Awaitable, Callable

import structlog
from sqlalchemy import select

import app.db as _db_module
from app.engine_pool import game_lock
from app.models import Game
from app.services.game_service import clock_overdue, expire_if_overdue, utcnow_naive

log = structlog.get_logger()


async def expire_overdue_games_once(
    *,
    now: dt.datetime | None = None,
    on_expired: Callable[[Game], Awaitable[None]] | None = None,
) -> list[int]:
    """시간을 넘긴 대국을 끝내고 그 id 목록을 돌려준다. ``now``는 naive UTC."""
    async with _db_module.AsyncSessionLocal() as db:
        running = (
            await db.execute(
                select(Game).where(
                    Game.status == "active", Game.clock_started_at.is_not(None)
                )
            )
        ).scalars().all()
    candidates = [g.id for g in running if clock_overdue(g, now or utcnow_naive())]

    expired: list[int] = []
    for game_id in candidates:
        try:
            # 착수 처리와 겹치지 않게 대국 락을 잡은 채 다시 읽고 판정한다.
            async with game_lock(game_id), _db_module.AsyncSessionLocal() as db:
                game = await db.get(Game, game_id)
                if game is None or not await expire_if_overdue(
                    db, game, now or utcnow_naive()
                ):
                    continue
        except Exception:
            # 한 대국의 기록이 깨져 있어도 나머지 대국은 계속 정리한다.
            log.exception("clock_expire_failed", game_id=game_id)
            continue
        expired.append(game_id)
        if on_expired is not None:
            await on_expired(game)
    return expired


async def run_clock_loop(
    *, interval_sec: int, on_expired: Callable[[Game], Awaitable[None]] | None = None
) -> None:
    while True:
        try:
            await asyncio.sleep(interval_sec)
            ids = await expire_overdue_games_once(on_expired=on_expired)
            if ids:
                log.info("games_timed_out", count=len(ids), ids=ids)
        except asyncio.CancelledError:
            raise
        except Exception:  # pragma: no cover
            log.exception("clock_sweep_failed")
