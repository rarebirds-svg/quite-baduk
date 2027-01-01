"""시간 제한 — 시계 차감, 시간패/중단 판정, 어드민 예외, 정리 루프."""
from __future__ import annotations

import datetime as dt
import secrets

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock_sweeper import expire_overdue_games_once
from app.config import settings
from app.core.katago.mock import MockKataGoAdapter
from app.engine_pool import set_adapter
from app.models import Account, Game, Session
from app.services.game_service import (
    GameError,
    clock_payload,
    create_game,
    place_move,
    resign_game,
    undo_move,
    utcnow_naive,
)


async def _session(db: AsyncSession, nickname: str = "clocker") -> Session:
    s = Session(token=secrets.token_urlsafe(8), nickname=nickname, nickname_key=nickname)
    db.add(s)
    await db.commit()
    await db.refresh(s)
    return s


async def _new(db: AsyncSession, s: Session, **kw: object) -> Game:
    args: dict[str, object] = {
        "ai_rank": "5k", "handicap": 0, "user_color": "black", "board_size": 9, **kw,
    }
    return await create_game(db, session=s, **args)  # type: ignore[arg-type]


async def _rewind(db: AsyncSession, game: Game, seconds: float) -> None:
    """시계가 seconds초 전에 시작된 것으로 만든다."""
    game.clock_started_at = utcnow_naive() - dt.timedelta(seconds=seconds)
    await db.commit()


@pytest.fixture(autouse=True)
def _mock_engine() -> None:
    set_adapter(MockKataGoAdapter())


@pytest.mark.asyncio
@pytest.mark.parametrize("kw", [{}, {"user_color": "white"}, {"handicap": 2}])
async def test_clock_starts_on_user_turn(db_session: AsyncSession, kw: dict[str, object]) -> None:
    g = await _new(db_session, await _session(db_session), **kw)
    await db_session.refresh(g)
    assert (g.time_control, g.clock_main_ms, g.clock_periods) == ("normal", 300_000, 3)
    assert g.clock_started_at is not None


@pytest.mark.asyncio
async def test_move_charges_user_time_and_pauses_for_ai(db_session: AsyncSession) -> None:
    s = await _session(db_session)
    g = await _new(db_session, s)
    await _rewind(db_session, g, 100)
    during_ai: list[dict[str, object] | None] = []

    async def _hook(_state: object, _captures: int) -> None:
        during_ai.append(clock_payload(g))

    await place_move(db_session, game=g, session=s, coord="E5", on_user_applied=_hook)
    assert during_ai[0] is not None and during_ai[0]["running"] is False
    await db_session.refresh(g)
    assert g.clock_main_ms is not None and 199_000 < g.clock_main_ms <= 200_000
    assert g.clock_started_at is not None
    assert (utcnow_naive() - g.clock_started_at).total_seconds() < 5


@pytest.mark.asyncio
async def test_late_move_loses_on_time(db_session: AsyncSession) -> None:
    s = await _session(db_session)
    g = await _new(db_session, s)
    await place_move(db_session, game=g, session=s, coord="E5")
    await _rewind(db_session, g, 300 + 90 + 2)
    with pytest.raises(GameError) as exc:
        await place_move(db_session, game=g, session=s, coord="C3")
    assert exc.value.code == "TIME_EXPIRED"
    await db_session.refresh(g)
    assert (g.status, g.winner, g.result) == ("finished", "ai", "W+T")
    assert g.sgf_cache and "RE[W+T]" in g.sgf_cache
    assert g.move_count == 2


@pytest.mark.asyncio
async def test_undo_and_resign_after_deadline(db_session: AsyncSession) -> None:
    s = await _session(db_session)
    a = await _new(db_session, s)
    await place_move(db_session, game=a, session=s, coord="E5")
    await _rewind(db_session, a, 1000)
    with pytest.raises(GameError, match="TIME_EXPIRED"):
        await undo_move(db_session, game=a, session=s)
    assert a.result == "W+T"

    b = await _new(db_session, s, user_color="white")
    await place_move(db_session, game=b, session=s, coord="C3")
    await _rewind(db_session, b, 1000)
    await resign_game(db_session, game=b, session=s)
    assert b.result == "B+T"


@pytest.mark.asyncio
async def test_undone_moves_still_count_as_played(db_session: AsyncSession) -> None:
    s = await _session(db_session)
    g = await _new(db_session, s)
    await place_move(db_session, game=g, session=s, coord="E5")
    await undo_move(db_session, game=g, session=s)
    await _rewind(db_session, g, 1000)
    await resign_game(db_session, game=g, session=s)
    assert g.result == "W+T"


@pytest.mark.asyncio
async def test_engine_failure_does_not_burn_user_time(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = await _session(db_session)
    g = await _new(db_session, s)
    await _rewind(db_session, g, 60)

    async def _boom(*_a: object, **_k: object) -> str:
        raise TimeoutError("engine")

    monkeypatch.setattr(MockKataGoAdapter, "genmove", _boom)
    with pytest.raises(TimeoutError):
        await place_move(db_session, game=g, session=s, coord="E5")
    await db_session.refresh(g)
    assert g.move_count == 0 and g.status == "active"
    assert g.clock_main_ms is not None and 239_000 < g.clock_main_ms <= 240_000
    assert g.clock_started_at is not None


@pytest.mark.asyncio
async def test_sweeper_ends_overdue_games_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = await _session(db_session)
    played = await _new(db_session, s)
    await place_move(db_session, game=played, session=s, coord="E5")
    # AI만 둔 대국(사용자 백) — 사용자는 한 수도 두지 않았다.
    untouched = await _new(db_session, s, user_color="white")
    in_time = await _new(db_session, s)
    legacy = await _new(db_session, s)
    legacy.time_control = legacy.clock_main_ms = legacy.clock_periods = None
    legacy.clock_started_at = None
    await _rewind(db_session, played, 1000)
    await _rewind(db_session, untouched, 1000)

    told: list[int] = []

    async def _tell(game: Game) -> None:
        told.append(game.id)

    ids = await expire_overdue_games_once(on_expired=_tell)
    assert sorted(ids) == sorted(told) == sorted([played.id, untouched.id])
    for g in (played, untouched, in_time, legacy):
        await db_session.refresh(g)
    assert (played.status, played.winner, played.result) == ("finished", "ai", "W+T")
    assert (untouched.status, untouched.winner, untouched.result) == ("abandoned", None, None)
    assert untouched.finished_at is not None
    assert in_time.status == legacy.status == "active"

    # 시간패는 일반 패배와 똑같이 통계에 들어가고, 중단은 빠진다.
    client.cookies.set("baduk_session", s.token)
    stats = (await client.get("/api/stats")).json()
    assert (stats["total"], stats["losses"]) == (1, 1)


@pytest.mark.asyncio
async def test_admins_have_no_limit(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "admin_emails", "boss@example.com")
    acc = Account(provider="google", provider_sub="1", email="boss@example.com")
    db_session.add(acc)
    await db_session.commit()
    by_email = await _session(db_session, "someone")
    by_email.account_id = acc.id
    await db_session.commit()
    for s in (by_email, await _session(db_session, "대공")):
        g = await _new(db_session, s, time_control="fast")
        assert g.time_control == "unlimited"
        assert g.clock_main_ms is None and g.clock_started_at is None
        assert clock_payload(g) == {"unlimited": True}
        await place_move(db_session, game=g, session=s, coord="E5")
        assert g.clock_started_at is None


@pytest.mark.asyncio
async def test_api_accepts_speed_but_not_unlimited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await client.post("/api/session", json={"nickname": "speedy"})
    body = {"ai_rank": "5k", "handicap": 0, "user_color": "black", "board_size": 19}
    r = await client.post("/api/games", json={**body, "time_control": "slow"})
    assert r.status_code == 201
    g = await db_session.get(Game, r.json()["id"])
    assert g is not None and g.clock_main_ms == 40 * 60_000
    r = await client.post("/api/games", json={**body, "time_control": "unlimited"})
    assert r.status_code == 422
