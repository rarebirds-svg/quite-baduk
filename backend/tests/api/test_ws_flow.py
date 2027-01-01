"""End-to-end WebSocket flow tests using Starlette's synchronous TestClient.

These exercise the bulk of api/ws.py — the move handler, ai_move emission,
undo handling, and the per-game lock — plus the service-layer paths that
are otherwise only reachable through a live WS.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import os
import tempfile
from collections.abc import Callable

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool
from starlette.testclient import TestClient


async def _create_schema(engine, base) -> None:  # type: ignore[no-untyped-def]
    async with engine.begin() as conn:
        await conn.run_sync(base.metadata.create_all)


def _wire_test_app(
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[TestClient, Callable[[], None]]:
    """Boot a fresh app instance bound to an isolated temp DB and the mock
    KataGo. Returns (client, cleanup) — caller invokes cleanup() in a
    finally block; it closes the client, disposes the engine and deletes
    the temp DB file."""
    import app.api.ws as _ws_mod
    import app.engine_pool as _pool_mod
    from app.core.katago.mock import MockKataGoAdapter
    from app.db import Base
    from app.engine_pool import set_adapter
    from app.rate_limit import rate_limiter

    # 테스트 격리: 이전 테스트에서 누적된 rate_limiter 버킷을 초기화한다.
    # 프로세스-글로벌 싱글턴이라 파일 간 오염을 막아야 한다.
    rate_limiter._buckets.clear()
    # temp DB마다 game_id가 1부터 다시 시작하므로, 이전 테스트의 게임 상태
    # 캐시·락·WS 연결이 같은 id로 새 테스트에 재사용되지 않게 비운다.
    _pool_mod._game_locks.clear()
    _pool_mod._states.clear()
    _ws_mod._connections.clear()
    # last_seen 캐시도 프로세스-글로벌 — 남겨두면 새 앱의 flusher가 startup
    # 직후 이전 테스트의 세션 id들을 이 테스트 DB에 UPDATE하고, StaticPool
    # 단일 커넥션에서 첫 요청 트랜잭션과 섞여 간헐 실패를 만든다.
    import app.last_seen_cache as _lsc_mod
    _lsc_mod._cache.clear()

    tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    tmp.close()
    db_path = tmp.name

    # NullPool — 커넥션을 풀에 보관하지 않는다. 이 헬퍼는 스키마 생성
    # (asyncio.run 임시 루프)과 TestClient(portal 루프)가 서로 다른 이벤트
    # 루프라서, StaticPool처럼 커넥션 1개를 루프 너머로 재사용하면 aiosqlite
    # 워커 스레드가 닫힌 루프에 응답하다 죽는 레이스가 생긴다(CI 간헐 실패).
    # 파일 DB라 커넥션을 매번 새로 열어도 데이터는 유지된다.
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_path}",
        connect_args={"check_same_thread": False},
        poolclass=NullPool,
    )
    asyncio.run(_create_schema(engine, Base))
    factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

    import app.db as db_module
    monkeypatch.setattr(db_module, "engine", engine)
    monkeypatch.setattr(db_module, "AsyncSessionLocal", factory)

    os.environ["KATAGO_MOCK"] = "true"
    mock = MockKataGoAdapter()
    set_adapter(mock)
    asyncio.run(mock.start())

    from app.main import create_app
    tc = TestClient(create_app(), raise_server_exceptions=True)

    def cleanup() -> None:
        # dispose는 살아 있는 루프에서 해야 한다 — 그러지 않으면 aiosqlite
        # 워커 스레드가 닫힌 루프에 call_soon_threadsafe를 시도하다 죽고,
        # 이후 테스트가 ValueError: Connection closed로 오염된다 (CI 간헐 실패).
        tc.close()
        asyncio.run(engine.dispose())
        _pool_mod._game_locks.clear()
        _pool_mod._states.clear()
        _ws_mod._connections.clear()
        _lsc_mod._cache.clear()
        try:
            os.unlink(db_path)
        except OSError:
            pass

    return tc, cleanup


def test_ws_move_emits_state_and_ai_move(monkeypatch: pytest.MonkeyPatch) -> None:
    tc, cleanup = _wire_test_app(monkeypatch)
    try:
        with tc:
            r = tc.post("/api/session", json={"nickname": "ws_mover"})
            assert r.status_code == 201
            cookie = r.cookies.get("baduk_session")
            assert cookie is not None
            r = tc.post(
                "/api/games",
                json={
                    "board_size": 9,
                    "handicap": 0,
                    "ai_rank": "5k",
                    "user_color": "black",
                },
                cookies={"baduk_session": cookie},
            )
            game_id = r.json()["id"]

            with tc.websocket_connect(
                f"/api/ws/games/{game_id}",
                cookies={"baduk_session": cookie},
            ) as ws:
                # Initial state push.
                init = ws.receive_json()
                assert init["type"] == "state"
                assert init["board_size"] == 9

                # Send a move; expect at minimum: state (post-user) + ai_move.
                ws.send_json({"type": "move", "coord": "E5"})
                seen = {"state": 0, "ai_move": 0, "winrate": 0}
                # Drain a few messages — exact ordering depends on whether
                # the engine emits a winrate push first.
                for _ in range(8):
                    msg = ws.receive_json()
                    if msg["type"] in seen:
                        seen[msg["type"]] += 1
                    if seen["ai_move"] >= 1 and seen["state"] >= 2:
                        break
                assert seen["state"] >= 2  # post-user + post-AI
                assert seen["ai_move"] >= 1
    finally:
        cleanup()


def test_ws_undo_reverts_state(monkeypatch: pytest.MonkeyPatch) -> None:
    tc, cleanup = _wire_test_app(monkeypatch)
    try:
        with tc:
            r = tc.post("/api/session", json={"nickname": "ws_undoer"})
            cookie = r.cookies.get("baduk_session")
            r = tc.post(
                "/api/games",
                json={
                    "board_size": 9,
                    "handicap": 0,
                    "ai_rank": "5k",
                    "user_color": "black",
                },
                cookies={"baduk_session": cookie},
            )
            game_id = r.json()["id"]

            with tc.websocket_connect(
                f"/api/ws/games/{game_id}",
                cookies={"baduk_session": cookie},
            ) as ws:
                ws.receive_json()  # initial state
                ws.send_json({"type": "move", "coord": "E5"})
                # Drain messages until we've seen the AI's response.
                for _ in range(8):
                    m = ws.receive_json()
                    if m["type"] == "ai_move":
                        break

                ws.send_json({"type": "undo"})
                # Server emits a state with an undo_count bump and reverted board.
                for _ in range(4):
                    m = ws.receive_json()
                    if m["type"] == "state" and m.get("undo_count", 0) >= 1:
                        # Empty cells dominate again because we undid both plies.
                        assert m["board"].count(".") > 70
                        return
                pytest.fail("never saw a state with undo_count >= 1")
    finally:
        cleanup()


def test_ws_send_after_close_during_place_move_is_silent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """If the socket is closed (heartbeat expiry / eviction) while place_move
    is in flight, the post-move send_json must be swallowed — not surface as a
    RuntimeError('Cannot call "send" once a close message has been sent.') that
    floods baduk-api.err (#39)."""
    from starlette.websockets import WebSocketDisconnect

    tc, cleanup = _wire_test_app(monkeypatch)
    try:
        with tc:
            r = tc.post("/api/session", json={"nickname": "ws_racer"})
            cookie = r.cookies.get("baduk_session")
            r = tc.post(
                "/api/games",
                json={
                    "board_size": 9,
                    "handicap": 0,
                    "ai_rank": "5k",
                    "user_color": "black",
                },
                cookies={"baduk_session": cookie},
            )
            game_id = r.json()["id"]

            from app.api import ws as ws_module

            real_place_move = ws_module.place_move

            async def closing_place_move(db, **kwargs):  # type: ignore[no-untyped-def]
                result = await real_place_move(db, **kwargs)
                # Simulate the heartbeat/eviction task closing the socket
                # while we were busy computing the AI reply. The handler's
                # next send_json now hits a closed socket.
                await ws_module._connections[game_id].close()
                return result

            monkeypatch.setattr(ws_module, "place_move", closing_place_move)

            with tc.websocket_connect(
                f"/api/ws/games/{game_id}",
                cookies={"baduk_session": cookie},
            ) as ws:
                ws.receive_json()  # initial state
                ws.send_json({"type": "move", "coord": "E5"})
                # Draining must end in a clean WebSocketDisconnect, never a
                # RuntimeError leaking from the server handler.
                try:
                    for _ in range(12):
                        ws.receive_json()
                except WebSocketDisconnect:
                    pass
    finally:
        cleanup()


def test_ws_receive_after_disconnect_is_silent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """If the socket flips to DISCONNECTED (eviction / client drop / heartbeat
    close) between loop iterations, the top-of-loop websocket.receive_json()
    raises RuntimeError('WebSocket is not connected. Need to call "accept"
    first.') instead of WebSocketDisconnect. That must be swallowed too — not
    surface as a server error that floods baduk-api.err (#39 receive-side
    variant, 70x).

    We patch the *server-side* WebSocket.receive_json (a different class than
    the TestClient's WebSocketTestSession, so the client side is unaffected) to
    raise that exact RuntimeError on its first call — i.e. the loop's line 186.
    """
    from starlette.websockets import WebSocket, WebSocketDisconnect

    real_receive_json = WebSocket.receive_json
    calls = {"n": 0}

    async def flaky_receive_json(self, mode: str = "text"):  # type: ignore[no-untyped-def]
        calls["n"] += 1
        if calls["n"] == 1:
            # Simulate a concurrent close (heartbeat expiry / eviction) having
            # flipped the socket to DISCONNECTED before this loop iteration:
            # close the transport, then raise exactly what Starlette's
            # receive_json raises when entered on a disconnected socket.
            await self.close()
            raise RuntimeError(
                'WebSocket is not connected. Need to call "accept" first.'
            )
        return await real_receive_json(self, mode)

    monkeypatch.setattr(WebSocket, "receive_json", flaky_receive_json)

    tc, cleanup = _wire_test_app(monkeypatch)
    try:
        with tc:
            r = tc.post("/api/session", json={"nickname": "ws_recv_racer"})
            cookie = r.cookies.get("baduk_session")
            r = tc.post(
                "/api/games",
                json={
                    "board_size": 9,
                    "handicap": 0,
                    "ai_rank": "5k",
                    "user_color": "black",
                },
                cookies={"baduk_session": cookie},
            )
            game_id = r.json()["id"]

            with tc.websocket_connect(
                f"/api/ws/games/{game_id}",
                cookies={"baduk_session": cookie},
            ) as ws:
                ws.receive_json()  # initial state (sent before the loop)
                # The server's first loop receive_json now raises the
                # RuntimeError. Draining must end in a clean WebSocketDisconnect,
                # never a RuntimeError leaking from the server handler.
                with pytest.raises(WebSocketDisconnect):
                    for _ in range(5):
                        ws.receive_json()
    finally:
        cleanup()


def test_ws_eviction_on_second_connection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Opening a second WS for the same game evicts the first with a
    SESSION_REPLACED error frame — exercises the existing-connection cleanup
    branch in ws.py."""
    tc, cleanup = _wire_test_app(monkeypatch)
    try:
        with tc:
            r = tc.post("/api/session", json={"nickname": "ws_evictor"})
            cookie = r.cookies.get("baduk_session")
            r = tc.post(
                "/api/games",
                json={
                    "board_size": 9,
                    "handicap": 0,
                    "ai_rank": "5k",
                    "user_color": "black",
                },
                cookies={"baduk_session": cookie},
            )
            game_id = r.json()["id"]

            with tc.websocket_connect(
                f"/api/ws/games/{game_id}",
                cookies={"baduk_session": cookie},
            ) as ws1:
                ws1.receive_json()  # initial state — confirms ws1 is open

                # Second connection should cause ws1 to receive an error frame
                # then close. We just check that the second one accepts.
                with tc.websocket_connect(
                    f"/api/ws/games/{game_id}",
                    cookies={"baduk_session": cookie},
                ) as ws2:
                    init2 = ws2.receive_json()
                    assert init2["type"] == "state"
    finally:
        cleanup()


def test_ws_clock_check_and_reconnect_report_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """화면 시계가 0이 되면 바로 시간패가 오고, 다시 접속해도 결과를 받는다."""
    import app.services.game_service as gs

    tc, cleanup = _wire_test_app(monkeypatch)
    try:
        with tc:
            cookie = tc.post("/api/session", json={"nickname": "ws_clock"}).cookies["baduk_session"]
            jar = {"baduk_session": cookie}
            body = {"board_size": 9, "handicap": 0, "ai_rank": "5k", "user_color": "black"}
            gid = tc.post("/api/games", json=body, cookies=jar).json()["id"]

            def _until(ws, kind: str) -> dict:  # type: ignore[no-untyped-def,type-arg]
                for _ in range(10):
                    msg = ws.receive_json()
                    if msg["type"] == kind:
                        return msg
                raise AssertionError(kind)

            with tc.websocket_connect(f"/api/ws/games/{gid}", cookies=jar) as ws:
                clock = _until(ws, "state")["clock"]
                assert clock["running"] and 295_000 < clock["main_ms"] <= 300_000
                ws.send_json({"type": "move", "coord": "E5"})
                assert _until(ws, "state")["clock"]["running"] is False
                _until(ws, "ai_move")
                ws.send_json({"type": "clock_check"})
                assert _until(ws, "clock")["clock"]["running"] is True

                real = gs.utcnow_naive
                late = dt.timedelta(minutes=10)
                import app.api.ws as ws_mod
                monkeypatch.setattr(ws_mod, "utcnow_naive", lambda: real() + late)
                ws.send_json({"type": "clock_check"})
                over = _until(ws, "game_over")
                assert (over["result"], over["winner"], over["reason"]) == ("W+T", "ai", "timeout")

            with tc.websocket_connect(f"/api/ws/games/{gid}", cookies=jar) as ws:
                assert _until(ws, "state")["move_count"] == 2
                assert _until(ws, "game_over")["reason"] == "timeout"
    finally:
        cleanup()
