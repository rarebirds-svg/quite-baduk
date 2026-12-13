# 관리자 관전 형세판단 — 권한, 대국자 흔적 없음(엔진 슬롯·DB), 캐시, 유휴 종료
from __future__ import annotations

from collections.abc import AsyncIterator

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import admin_analysis, engine_pool
from app.core.katago.mock import MockKataGoAdapter
from app.models import AnalysisCache, Game, Move


class _CountingMock(MockKataGoAdapter):
    created = 0
    analyzed = 0
    stopped = 0

    def __init__(self) -> None:
        super().__init__()
        type(self).created += 1

    async def analyze(self, *, side: str = "B", max_visits: int = 100):  # type: ignore[no-untyped-def]
        type(self).analyzed += 1
        self.last_side = side
        return await super().analyze(side=side, max_visits=max_visits)

    async def stop(self) -> None:
        type(self).stopped += 1
        await super().stop()


@pytest.fixture(autouse=True)
def _counting_factory() -> None:
    _CountingMock.created = _CountingMock.analyzed = _CountingMock.stopped = 0
    admin_analysis.set_factory(_CountingMock)


@pytest_asyncio.fixture
async def other(client: AsyncClient) -> AsyncIterator[AsyncClient]:
    """대국자와 쿠키를 공유하지 않는 별도 브라우저(관리자)."""
    c = AsyncClient(transport=client._transport, base_url=client.base_url)
    try:
        yield c
    finally:
        await c.aclose()


async def _signup(c: AsyncClient, nickname: str) -> None:
    r = await c.post("/api/session", json={"nickname": nickname})
    assert r.status_code == 201, r.text


async def _live_game(
    client: AsyncClient, db: AsyncSession, coords: list[str], handicap: int = 0
) -> int:
    await _signup(client, "player")
    r = await client.post(
        "/api/games",
        json={"ai_rank": "5k", "handicap": handicap, "user_color": "black"},
    )
    assert r.status_code == 201, r.text
    gid = int(r.json()["id"])
    color = "W" if handicap else "B"
    for i, coord in enumerate(coords, start=1):
        assert not handicap, "치석 대국은 AI 첫 수가 있어 수를 덧붙이지 않는다"
        db.add(Move(game_id=gid, move_number=i, color=color, coord=coord, captures=0))
        color = "W" if color == "B" else "B"
    game = await db.get(Game, gid)
    assert game is not None
    if coords:
        game.move_count = len(coords)
    await db.commit()
    return gid


def _pool_mock() -> MockKataGoAdapter:
    return engine_pool.get_pool()._adapters[0]  # type: ignore[return-value]


@pytest.mark.asyncio
async def test_requires_admin(
    client: AsyncClient, other: AsyncClient, db_session: AsyncSession
) -> None:
    gid = await _live_game(client, db_session, ["D4", "Q16"])
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 2})
    assert r.status_code == 401
    await _signup(other, "watcher")
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 2})
    assert r.status_code == 403
    # 대국자 본인도 관리자가 아니면 못 쓴다.
    r = await client.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 2})
    assert r.status_code == 403
    assert _CountingMock.created == 0


@pytest.mark.asyncio
async def test_admin_estimate_leaves_no_trace(
    client: AsyncClient, other: AsyncClient, db_session: AsyncSession
) -> None:
    gid = await _live_game(client, db_session, ["D4", "Q16", "C3"])
    pool_mock = _pool_mock()
    history_before = list(pool_mock.move_history)
    board_before = pool_mock.board
    owners_before = dict(engine_pool._adapter_owners)
    states_before = dict(engine_pool._states)
    game_locks_before = set(engine_pool._game_locks)

    await _signup(other, "대공")
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 3})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["upto"] == 3
    assert len(body["ownership"]) == 19 * 19
    assert 0.0 <= body["winrate_black"] <= 1.0

    # 대국용 엔진 슬롯·국면 캐시·대국 락을 건드리지 않았다.
    assert pool_mock.move_history == history_before
    assert pool_mock.board is board_before
    assert engine_pool._adapter_owners == owners_before
    assert engine_pool._states == states_before
    assert set(engine_pool._game_locks) == game_locks_before
    # 전용 엔진만 썼다.
    assert _CountingMock.created == 1 and _CountingMock.analyzed == 1

    # DB에 흔적이 없다 — 복기 분석 캐시·대국 행 그대로.
    n_cache = (
        await db_session.execute(select(func.count()).select_from(AnalysisCache))
    ).scalar_one()
    assert n_cache == 0
    game = await db_session.get(Game, gid)
    await db_session.refresh(game)
    assert game is not None and game.status == "active" and game.move_count == 3

    # 같은 국면은 메모리 캐시로 — 엔진을 다시 돌리지 않는다.
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 3})
    assert r.status_code == 200
    assert _CountingMock.analyzed == 1
    # 다른 국면은 새로 읽는다. 1수 뒤라 백 차례.
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 1})
    assert r.status_code == 200
    assert _CountingMock.analyzed == 2


@pytest.mark.asyncio
async def test_white_to_move_normalised_to_black(
    client: AsyncClient, other: AsyncClient, db_session: AsyncSession
) -> None:
    # 흑 2수·백 1수 → 백 차례. mock 승률은 둘 차례 기준 돌 수 차이라 흑이 유리.
    gid = await _live_game(client, db_session, ["D4", "Q16", "C3", "pass"])
    await _signup(other, "대공")
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 3})
    assert r.status_code == 200, r.text
    assert r.json()["winrate_black"] > 0.5
    adapter = admin_analysis._adapter
    assert isinstance(adapter, _CountingMock) and adapter.last_side == "W"
    # pass가 포함된 국면도 처리된다(4수 뒤 흑 차례).
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 4})
    assert r.status_code == 200, r.text
    assert adapter.last_side == "B"


@pytest.mark.asyncio
async def test_handicap_game_places_stones(
    client: AsyncClient, other: AsyncClient, db_session: AsyncSession
) -> None:
    # 치석 대국은 생성 때 AI(백)가 첫 수를 둔다 — 그 전 국면(치석만)을 본다.
    gid = await _live_game(client, db_session, [], handicap=2)
    await _signup(other, "대공")
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 0})
    assert r.status_code == 200, r.text
    adapter = admin_analysis._adapter
    assert isinstance(adapter, _CountingMock)
    assert adapter.last_side == "W"
    assert len([m for m in adapter.move_history if m[0] == "B"]) == 2


@pytest.mark.asyncio
async def test_hidden_or_unknown_game_404(
    client: AsyncClient, other: AsyncClient, db_session: AsyncSession
) -> None:
    await _signup(other, "대공")
    r = await other.post("/api/admin/spectate/9999/estimate", json={"upto": 0})
    assert r.status_code == 404
    # 관전 목록에 안 나오는 대국(테스트 하네스 닉네임)은 형세판단도 안 된다.
    gid = await _live_game(client, db_session, ["D4"])
    game = await db_session.get(Game, gid)
    assert game is not None
    game.status = "abandoned"
    await db_session.commit()
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 1})
    assert r.status_code == 404
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": -1})
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_idle_engine_is_stopped(
    client: AsyncClient, other: AsyncClient, db_session: AsyncSession
) -> None:
    assert await admin_analysis.stop_if_idle(600) is False  # 아직 안 띄움
    gid = await _live_game(client, db_session, ["D4"])
    await _signup(other, "대공")
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 1})
    assert r.status_code == 200
    assert await admin_analysis.stop_if_idle(600) is False  # 방금 씀
    assert await admin_analysis.stop_if_idle(0) is True
    assert _CountingMock.stopped == 1 and admin_analysis._adapter is None
    # 다시 요청하면 새로 띄운다(캐시 밖 국면).
    r = await other.post(f"/api/admin/spectate/{gid}/estimate", json={"upto": 0})
    assert r.status_code == 200
    assert _CountingMock.created == 2
