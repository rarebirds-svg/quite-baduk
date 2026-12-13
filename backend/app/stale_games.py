"""멈춘 진행 중 대국 자동 중단 루프.

마지막 착수(착수가 없으면 대국 시작) 뒤로 ``idle_sec`` 넘게 아무 수도 없는
``active`` 대국을 ``abandoned``로 바꾼다. 관전 목록의 '진행 중'에 며칠씩 남아 있던
대국을 막고(2026-12-13 운영 결정: 1시간), 그 대국이 쥐고 있던 KataGo 슬롯·메모리도
풀어 준다.

기권패가 아니라 중단이므로 ``result``·``winner``는 건드리지 않는다 — 승패 통계와
관전 목록(종료 대국은 result가 있어야 노출)에서 모두 빠진다.
"""
from __future__ import annotations

import asyncio
import datetime as dt
from typing import Any

import structlog
from sqlalchemy import ScalarSelect, func, select

import app.db as _db_module
from app.engine_pool import game_lock, release_game
from app.models import Game, Move

log = structlog.get_logger()


def _last_activity_subquery() -> ScalarSelect[Any]:
    return (
        select(func.max(Move.played_at))
        .where(Move.game_id == Game.id)
        .correlate(Game)
        .scalar_subquery()
    )


async def abandon_stale_games_once(
    idle_sec: int, *, now: dt.datetime | None = None
) -> list[int]:
    """멈춘 active 대국을 abandoned로 바꾸고 바꾼 대국 id 목록을 돌려준다."""
    n = now or dt.datetime.now(dt.UTC)
    # DB 시각(played_at·started_at)은 naive UTC로 저장된다.
    cutoff = n.astimezone(dt.UTC).replace(tzinfo=None) - dt.timedelta(seconds=idle_sec)
    last_activity = func.coalesce(_last_activity_subquery(), Game.started_at)

    async with _db_module.AsyncSessionLocal() as db:
        candidates = (
            await db.execute(
                select(Game.id).where(Game.status == "active", last_activity < cutoff)
            )
        ).scalars().all()

    abandoned: list[int] = []
    for game_id in candidates:
        # 착수 처리와 겹치지 않게 대국 락을 잡은 채 다시 확인하고 바꾼다.
        async with game_lock(game_id):
            async with _db_module.AsyncSessionLocal() as db:
                game = (
                    await db.execute(
                        select(Game).where(
                            Game.id == game_id,
                            Game.status == "active",
                            last_activity < cutoff,
                        )
                    )
                ).scalar_one_or_none()
                if game is None:
                    continue
                game.status = "abandoned"
                game.finished_at = n.astimezone(dt.UTC).replace(tzinfo=None)
                await db.commit()
        await release_game(game_id)
        abandoned.append(game_id)
    return abandoned


async def run_stale_game_loop(*, interval_sec: int, idle_sec: int) -> None:
    while True:
        try:
            await asyncio.sleep(interval_sec)
            ids = await abandon_stale_games_once(idle_sec)
            if ids:
                log.info("stale_games_abandoned", count=len(ids), ids=ids, idle_sec=idle_sec)
        except asyncio.CancelledError:
            raise
        except Exception:  # pragma: no cover
            log.exception("stale_games_abandon_failed")
