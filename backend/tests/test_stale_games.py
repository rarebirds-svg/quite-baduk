"""멈춘 진행 중 대국 자동 중단(app.stale_games) 테스트."""
from __future__ import annotations

import datetime as dt

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Game, Move
from app.stale_games import abandon_stale_games_once

NOW = dt.datetime(2026, 12, 13, 12, 0, tzinfo=dt.UTC)
HOUR = 3600


def _naive(delta: dt.timedelta) -> dt.datetime:
    return (NOW - delta).replace(tzinfo=None)


@pytest_asyncio.fixture
async def wired_db(db_engine):
    from app import db as _db_mod
    original = _db_mod.AsyncSessionLocal
    _db_mod.AsyncSessionLocal = async_sessionmaker(
        db_engine, expire_on_commit=False, class_=AsyncSession
    )
    yield
    _db_mod.AsyncSessionLocal = original


async def _game(db: AsyncSession, *, started_ago: dt.timedelta, status: str = "active") -> Game:
    g = Game(user_nickname="u", ai_rank="5k", board_size=19, handicap=0, komi=6.5,
             user_color="black", status=status, started_at=_naive(started_ago))
    db.add(g)
    await db.commit()
    await db.refresh(g)
    return g


async def _move(db: AsyncSession, game: Game, n: int, ago: dt.timedelta) -> None:
    db.add(Move(game_id=game.id, move_number=n, color="B" if n % 2 else "W",
                coord="Q16", played_at=_naive(ago)))
    await db.commit()


@pytest.mark.asyncio
async def test_abandons_only_games_idle_past_threshold(db_session, wired_db):
    # 시작은 오래전이지만 10분 전에 둔 수가 있다 → 유지
    recent_move = await _game(db_session, started_ago=dt.timedelta(hours=5))
    await _move(db_session, recent_move, 1, dt.timedelta(minutes=10))
    # 마지막 수가 2시간 전 → 중단
    idle_move = await _game(db_session, started_ago=dt.timedelta(hours=3))
    await _move(db_session, idle_move, 1, dt.timedelta(hours=2, minutes=30))
    await _move(db_session, idle_move, 2, dt.timedelta(hours=2))
    # 수 없이 2시간 전 시작 → 중단 / 30분 전 시작 → 유지
    no_moves_old = await _game(db_session, started_ago=dt.timedelta(hours=2))
    no_moves_new = await _game(db_session, started_ago=dt.timedelta(minutes=30))
    # 이미 끝난 대국은 건드리지 않는다
    finished = await _game(db_session, started_ago=dt.timedelta(days=3), status="resigned")

    ids = await abandon_stale_games_once(HOUR, now=NOW)
    assert sorted(ids) == sorted([idle_move.id, no_moves_old.id])

    db_session.expire_all()
    rows = {g.id: g for g in (await db_session.execute(select(Game))).scalars()}
    assert rows[idle_move.id].status == "abandoned"
    assert rows[idle_move.id].finished_at == NOW.replace(tzinfo=None)
    assert rows[idle_move.id].result is None and rows[idle_move.id].winner is None
    assert rows[no_moves_old.id].status == "abandoned"
    assert rows[recent_move.id].status == "active"
    assert rows[no_moves_new.id].status == "active"
    assert rows[finished.id].status == "resigned"

    # 두 번째 실행은 할 일이 없다
    assert await abandon_stale_games_once(HOUR, now=NOW) == []


@pytest.mark.asyncio
async def test_abandoned_game_leaves_spectate_list(client, db_session, wired_db):
    from app.models import Session

    s = Session(token="t-spec", nickname="viewer", nickname_key="viewer")  # noqa: S106 (test session token, not a password)
    db_session.add(s)
    await db_session.commit()
    await db_session.refresh(s)
    g = Game(session_id=s.id, user_nickname="viewer", ai_rank="5k", board_size=19,
             handicap=0, komi=6.5, user_color="black", status="active",
             started_at=_naive(dt.timedelta(hours=2)))
    db_session.add(g)
    await db_session.commit()

    before = (await client.get("/api/spectate")).json()["rows"]
    assert g.id in [r["id"] for r in before if r["is_live"]]

    await abandon_stale_games_once(HOUR, now=NOW)

    after = (await client.get("/api/spectate")).json()["rows"]
    assert g.id not in [r["id"] for r in after]
