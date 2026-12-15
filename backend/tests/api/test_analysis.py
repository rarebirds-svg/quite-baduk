"""Coverage for /api/games/{id}/analyze — the analysis endpoint runs the
mock KataGo adapter and persists a row in analysis_cache."""
from __future__ import annotations

import pytest
from httpx import AsyncClient


async def _signup_and_create_game(client: AsyncClient, nickname: str) -> int:
    r = await client.post("/api/session", json={"nickname": nickname})
    assert r.status_code == 201
    g = await client.post(
        "/api/games",
        json={"ai_rank": "5k", "handicap": 0, "user_color": "black"},
    )
    assert g.status_code == 201
    gid = int(g.json()["id"])
    # 진행 중 대국의 현재 국면은 분석이 막혀 있으므로(AI 찬스 우회 방지) 끝낸 뒤 분석한다.
    assert (await client.post(f"/api/games/{gid}/resign")).status_code == 200
    return gid


@pytest.mark.asyncio
async def test_analyze_returns_winrate_and_top_moves(client: AsyncClient) -> None:
    gid = await _signup_and_create_game(client, "analyzer1")
    r = await client.post(f"/api/games/{gid}/analyze?moveNum=0")
    assert r.status_code == 200
    body = r.json()
    assert "winrate" in body
    assert isinstance(body["top_moves"], list)
    assert "ownership" in body


@pytest.mark.asyncio
async def test_analyze_caches_subsequent_calls(client: AsyncClient) -> None:
    """Second call for the same (game, move) reads from analysis_cache, hitting
    the cached-branch in api/analysis.py."""
    gid = await _signup_and_create_game(client, "analyzer2")
    first = await client.post(f"/api/games/{gid}/analyze?moveNum=0")
    second = await client.post(f"/api/games/{gid}/analyze?moveNum=0")
    assert first.status_code == 200
    assert second.status_code == 200
    # The cache deserialization path returns the same payload.
    assert first.json()["winrate"] == second.json()["winrate"]


@pytest.mark.asyncio
async def test_analyze_404_when_game_missing(client: AsyncClient) -> None:
    r = await client.post("/api/session", json={"nickname": "analyzer3"})
    assert r.status_code == 201
    r2 = await client.post("/api/games/99999/analyze?moveNum=0")
    assert r2.status_code == 404


@pytest.mark.asyncio
async def test_analyze_403_when_other_session(client: AsyncClient) -> None:
    gid = await _signup_and_create_game(client, "analyzer_owner")
    other = AsyncClient(transport=client._transport, base_url=client.base_url)
    try:
        await other.post("/api/session", json={"nickname": "analyzer_intruder"})
        r = await other.post(f"/api/games/{gid}/analyze?moveNum=0")
        assert r.status_code == 403
    finally:
        await other.aclose()


@pytest.mark.asyncio
async def test_analyze_survives_concurrent_cache_insert(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """같은 수 분석이 겹쳐 다른 요청이 캐시 행을 먼저 넣어도 500이 아니라 200이다 (#150)."""
    from app import db as db_module
    from app.core.katago.mock import MockKataGoAdapter
    from app.models import AnalysisCache

    gid = await _signup_and_create_game(client, "analyzer_race")
    original = MockKataGoAdapter.analyze

    async def analyze_then_lose_race(self, **kwargs):  # type: ignore[no-untyped-def]
        result = await original(self, **kwargs)
        # 분석이 도는 사이 겹친 요청이 먼저 캐시를 저장한 상황을 만든다.
        async with db_module.AsyncSessionLocal() as other:
            other.add(AnalysisCache(game_id=gid, move_number=0, payload="{}"))
            await other.commit()
        return result

    monkeypatch.setattr(MockKataGoAdapter, "analyze", analyze_then_lose_race)

    r = await client.post(f"/api/games/{gid}/analyze?moveNum=0")
    assert r.status_code == 200
    assert "winrate" in r.json()
