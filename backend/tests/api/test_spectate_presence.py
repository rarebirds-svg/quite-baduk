# 관전자 현황(/api/spectate/{id}/presence) — 하트비트 집계·익명·당사자 제외·이탈
from __future__ import annotations

from collections.abc import AsyncIterator

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app import spectator_presence
from app.models import Game

VID_A = "viewer-aaaaaaaa"
VID_B = "viewer-bbbbbbbb"


@pytest.fixture(autouse=True)
def _reset_presence() -> None:
    spectator_presence.reset()


@pytest_asyncio.fixture
async def other(client: AsyncClient) -> AsyncIterator[AsyncClient]:
    """대국 당사자와 쿠키를 공유하지 않는 별도 브라우저."""
    c = AsyncClient(transport=client._transport, base_url=client.base_url)
    try:
        yield c
    finally:
        await c.aclose()


async def _signup(c: AsyncClient, nickname: str) -> None:
    r = await c.post("/api/session", json={"nickname": nickname})
    assert r.status_code == 201, r.text


async def _live_game(client: AsyncClient) -> int:
    await _signup(client, "player")
    r = await client.post(
        "/api/games", json={"ai_rank": "5k", "handicap": 0, "user_color": "black"}
    )
    assert r.status_code == 201, r.text
    return int(r.json()["id"])


async def _ping(c: AsyncClient, gid: int, vid: str = VID_A) -> dict:  # type: ignore[type-arg]
    r = await c.post(f"/api/spectate/{gid}/presence", json={"viewer_id": vid})
    assert r.status_code == 200, r.text
    return r.json()  # type: ignore[no-any-return]


@pytest.mark.asyncio
async def test_guest_and_named_viewers(client: AsyncClient, other: AsyncClient) -> None:
    gid = await _live_game(client)

    body = await _ping(other, gid, VID_A)  # 세션 없는 손님
    assert body["total"] == 1 and body["guests"] == 1 and body["viewers"] == []
    assert body["heartbeat_sec"] == spectator_presence.HEARTBEAT_SEC

    await _signup(other, "watcher")
    body = await _ping(other, gid, VID_A)  # 이제 닉네임 세션 — 별도 관전자로 집계
    assert body["total"] == 2 and body["guests"] == 1
    assert body["viewers"] == [{"nickname": "watcher", "country": None, "is_you": True}]


@pytest.mark.asyncio
async def test_same_session_counts_once(client: AsyncClient, other: AsyncClient) -> None:
    gid = await _live_game(client)
    await _signup(other, "watcher")
    await _ping(other, gid, VID_A)
    body = await _ping(other, gid, VID_B)  # 같은 세션, 다른 탭
    assert body["total"] == 1


@pytest.mark.asyncio
async def test_player_is_not_listed(client: AsyncClient, other: AsyncClient) -> None:
    gid = await _live_game(client)
    body = await _ping(client, gid)  # 당사자가 자기 대국 관전 화면을 열어도
    assert body["total"] == 0
    body = await _ping(other, gid, VID_B)
    assert body["total"] == 1 and body["viewers"] == []


@pytest.mark.asyncio
async def test_admin_is_not_listed(client: AsyncClient, other: AsyncClient) -> None:
    gid = await _live_game(client)
    await _signup(other, "대공")
    body = await _ping(other, gid)
    assert body["total"] == 0


@pytest.mark.asyncio
async def test_leave_removes_viewer(client: AsyncClient, other: AsyncClient) -> None:
    gid = await _live_game(client)
    await _ping(other, gid, VID_A)
    r = await other.post(f"/api/spectate/{gid}/presence/leave", json={"viewer_id": VID_A})
    assert r.status_code == 204
    assert spectator_presence.count(gid) == 0


@pytest.mark.asyncio
async def test_finished_game_records_nothing(
    client: AsyncClient, other: AsyncClient, db_session: AsyncSession
) -> None:
    gid = await _live_game(client)
    await db_session.execute(
        update(Game)
        .where(Game.id == gid)
        .values(status="finished", result="B+R", move_count=50)
    )
    await db_session.commit()
    body = await _ping(other, gid)
    assert body["total"] == 0


@pytest.mark.asyncio
async def test_unknown_game_and_bad_viewer_id(
    client: AsyncClient, other: AsyncClient
) -> None:
    r = await other.post("/api/spectate/999999/presence", json={"viewer_id": VID_A})
    assert r.status_code == 404
    gid = await _live_game(client)
    r = await other.post(f"/api/spectate/{gid}/presence", json={"viewer_id": "bad id!!"})
    assert r.status_code == 422


def test_ttl_expiry_and_cap() -> None:
    spectator_presence.touch(1, "a:x", nickname=None, country=None, now=100.0)
    assert spectator_presence.count(1, now=100.0 + spectator_presence.TTL_SEC - 1) == 1
    assert spectator_presence.count(1, now=100.0 + spectator_presence.TTL_SEC + 1) == 0

    for i in range(spectator_presence.MAX_VIEWERS_PER_GAME + 5):
        spectator_presence.touch(2, f"a:{i}", nickname=None, country=None, now=float(i))
    snap = spectator_presence.snapshot(2, now=float(spectator_presence.MAX_VIEWERS_PER_GAME))
    keys = {v.key for v in snap}
    assert len(keys) <= spectator_presence.MAX_VIEWERS_PER_GAME
    assert "a:0" not in keys
    spectator_presence.leave(3, "a:none")  # 없는 대국 — 조용히 무시
