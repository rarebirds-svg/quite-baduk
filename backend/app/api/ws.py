from __future__ import annotations

import asyncio
from typing import Annotated, Any

from fastapi import APIRouter, Cookie, WebSocket, WebSocketDisconnect, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import last_seen_cache
from app.api.games import chance_info
from app.core.rules.engine import GameState
from app.deps import COOKIE_SESSION, DbSession
from app.engine_pool import game_lock
from app.entitlements import (
    AiChanceLimitReached,
    ai_chance_status,
    consume_ai_chance,
    used_column,
)
from app.models import Game, Session
from app.ownership import owns
from app.rate_limit import rate_limiter
from app.services.game_service import (
    GameError,
    clock_payload,
    estimate_score,
    expire_if_overdue,
    place_move,
    score_by_request,
    undo_move,
    utcnow_naive,
)

router = APIRouter(tags=["ws"])

_connections: dict[int, WebSocket] = {}
_connection_locks: dict[int, asyncio.Lock] = {}

HEARTBEAT_SECONDS = 30


def _get_connection_lock(game_id: int) -> asyncio.Lock:
    """Per-game-id lock so concurrent WS connects can't race the
    `_connections` swap (would otherwise leave both sockets thinking
    they own the slot)."""
    lock = _connection_locks.get(game_id)
    if lock is None:
        lock = asyncio.Lock()
        _connection_locks[game_id] = lock
    return lock


async def _heartbeat(websocket: WebSocket, game_id: int, sess: Session) -> None:
    """Every HEARTBEAT_SECONDS, re-check that the session row still
    exists. If it doesn't (idle TTL purge or explicit logout), send a
    SESSION_EXPIRED error and close the WS. Cancelled via task.cancel()
    when the WS handler exits."""
    from app.db import AsyncSessionLocal

    while True:
        await asyncio.sleep(HEARTBEAT_SECONDS)
        async with AsyncSessionLocal() as db:
            row = await db.execute(select(Session).where(Session.id == sess.id))
            if row.scalar_one_or_none() is None:
                try:
                    await websocket.send_json(
                        {"type": "error", "code": "SESSION_EXPIRED"}
                    )
                except Exception:  # noqa: S110 (best-effort; client may already be gone)
                    pass
                try:
                    await websocket.close()
                except Exception:  # noqa: S110
                    pass
                return


def _serialize_points(pts: frozenset[tuple[int, int]]) -> list[list[int]]:
    """Convert a frozenset of (x, y) coords to JSON-friendly [[x, y], ...]."""
    return [[x, y] for (x, y) in sorted(pts)]


def _serialize_board(state: GameState) -> str:
    cells: list[str] = []
    b = state.board
    for y in range(b.size):
        for x in range(b.size):
            cells.append(b.get(x, y))
    return "".join(cells)


async def _state_payload(
    state: GameState,
    move_count: int,
    winrate_black: float | None = None,
    undo_count: int | None = None,
    score_lead_black: float | None = None,
    endgame_phase: bool | None = None,
    clock: dict[str, Any] | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "type": "state",
        "board": _serialize_board(state),
        "board_size": state.board.size,
        "to_move": state.to_move,
        "move_count": move_count,
        "captures": state.captures,
        "clock": clock,
    }
    if winrate_black is not None:
        payload["winrate_black"] = winrate_black
    if undo_count is not None:
        payload["undo_count"] = undo_count
    if score_lead_black is not None:
        payload["score_lead_black"] = score_lead_black
    if endgame_phase is not None:
        payload["endgame_phase"] = endgame_phase
    return payload


def _ended_payload(game: Game) -> dict[str, Any]:
    """이미 끝난 대국(시간패·중단·다른 경로 종료)을 알리는 game_over."""
    payload: dict[str, Any] = {
        "type": "game_over",
        "result": game.result or "",
        "winner": game.winner or "",
    }
    if game.status == "abandoned":
        payload["reason"] = "abandoned"
    elif (game.result or "").endswith("+T"):
        payload["reason"] = "timeout"
    return payload


async def notify_game_ended(game: Game) -> None:
    """시간 초과 정리 루프가 끝낸 대국을 접속해 있는 화면에 알린다."""
    ws = _connections.get(game.id)
    if ws is None:
        return
    try:
        await ws.send_json(_ended_payload(game))
    except Exception:  # noqa: S110 (이미 끊긴 소켓 — 다시 접속하면 결과를 받는다)
        pass


async def _authenticate_ws(token: str | None, db: AsyncSession) -> Session | None:
    if not token:
        return None
    res = await db.execute(select(Session).where(Session.token == token))
    sess = res.scalar_one_or_none()
    if sess is None:
        return None
    # last_seen_at은 디바운스 캐시(app.last_seen_cache)에 stamp만. DB 무접촉.
    last_seen_cache.stamp(sess.id)
    return sess


async def _send_initial_winrate(
    websocket: WebSocket, game: Game, state: GameState
) -> None:
    try:
        from app.core.rules.board import BLACK as _BLACK
        from app.engine_pool import get_adapter
        from app.services.game_service import ensure_slot_owner

        await ensure_slot_owner(game, state)
        adapter = await get_adapter(game.id)
        await adapter.start()
        analysis = await adapter.analyze(side=state.to_move, max_visits=32)
        wr = float(analysis.winrate)
        sl = float(analysis.score_lead)
        winrate_black_init = wr if state.to_move == _BLACK else 1.0 - wr
        score_lead_black_init = sl if state.to_move == _BLACK else -sl
        await websocket.send_json(
            {
                "type": "winrate",
                "winrate_black": winrate_black_init,
                "score_lead_black": score_lead_black_init,
            }
        )
    except Exception:  # noqa: S110 (initial winrate is decorative; suppress engine errors)
        pass


@router.websocket("/api/ws/games/{game_id}")
async def ws_game(
    websocket: WebSocket,
    game_id: int,
    db: DbSession,
    baduk_session: Annotated[str | None, Cookie(alias=COOKIE_SESSION)] = None,
    token: str | None = None,
) -> None:
    # 쿠키(웹) 우선, 쿼리 파라미터(앱 셸 WebView)는 폴백. 토큰이 URL에 남는
    # 노출면은 자체 서버 wss 한정이라 수용한다.
    sess = await _authenticate_ws(baduk_session or token, db)
    if sess is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    res = await db.execute(select(Game).where(Game.id == game_id))
    game = res.scalar_one_or_none()
    if game is None or not owns(game, sess):
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    async with _get_connection_lock(game_id):
        existing = _connections.get(game_id)
        if existing is not None:
            try:
                await existing.send_json({"type": "error", "code": "SESSION_REPLACED"})
                await existing.close()
            except Exception:  # noqa: S110 (best-effort eviction; old WS may already be dead)
                pass

        await websocket.accept()
        _connections[game_id] = websocket

    hb_task = asyncio.create_task(_heartbeat(websocket, game_id, sess))

    try:
        from app.engine_pool import get_cached_state
        from app.services.game_service import _replay_state

        async with game_lock(game.id):
            await db.refresh(game)
            await expire_if_overdue(db, game, utcnow_naive())
        state = get_cached_state(game.id)
        if state is None:
            state = await _replay_state(db, game)

        await websocket.send_json(
            await _state_payload(
                state,
                game.move_count,
                undo_count=game.undo_count,
                clock=clock_payload(game),
            )
        )
        if game.status != "active":
            # 자리를 비운 사이 시간패 등으로 끝난 대국 — 진행 중처럼 보이지 않게 알린다.
            await websocket.send_json(_ended_payload(game))
        else:
            await _send_initial_winrate(websocket, game, state)

        while True:
            msg = await websocket.receive_json()
            mtype = msg.get("type")
            try:
                if mtype in ("move", "pass"):
                    # Cap moves+passes at 60/min per session. KataGo replies
                    # cost ~0.2–2s of GPU/CPU each, so a flooding client could
                    # starve other sessions on the shared engine pool.
                    if not await rate_limiter.check(
                        f"ws_move:{sess.id}", max_hits=60, window_sec=60
                    ):
                        await websocket.send_json(
                            {"type": "error", "code": "rate_limited"}
                        )
                        continue
                    coord = msg.get("coord", "") if mtype == "move" else "pass"

                    async def _flush_user_state(
                        user_state: GameState, _user_captures: int
                    ) -> None:
                        await websocket.send_json(
                            await _state_payload(
                                user_state,
                                game.move_count,
                                undo_count=game.undo_count,
                                clock=clock_payload(game),
                            )
                        )

                    async def _flush_user_winrate(
                        wr_black: float, sl_black: float | None
                    ) -> None:
                        # Send the post-user-move winrate immediately so the
                        # bar reacts before the AI's reply lands.
                        payload: dict[str, Any] = {
                            "type": "winrate",
                            "winrate_black": wr_black,
                        }
                        if sl_black is not None:
                            payload["score_lead_black"] = sl_black
                        await websocket.send_json(payload)

                    result = await place_move(
                        db,
                        game=game,
                        session=sess,
                        coord=coord,
                        on_user_applied=_flush_user_state,
                        on_user_winrate=_flush_user_winrate,
                    )
                    await websocket.send_json(
                        await _state_payload(
                            result.game_state,
                            game.move_count,
                            result.winrate_black,
                            undo_count=game.undo_count,
                            score_lead_black=result.score_lead_black,
                            endgame_phase=result.endgame_phase,
                            clock=clock_payload(game),
                        )
                    )
                    if result.ai_move is not None:
                        await websocket.send_json({
                            "type": "ai_move",
                            "coord": result.ai_move,
                            "captures": result.captured_by_ai,
                        })
                    # If the AI's pass triggered an automatic scoring, ship
                    # the breakdown before the game_over event so the client
                    # can open the scoring modal and know how the game ended.
                    if result.ai_passed_scored is not None:
                        d = result.ai_passed_scored
                        await websocket.send_json({
                            "type": "score_result",
                            "black_territory": d.black_territory,
                            "white_territory": d.white_territory,
                            "black_captures": d.black_captures,
                            "white_captures": d.white_captures,
                            "komi": d.komi,
                            "black_score": d.black_score,
                            "white_score": d.white_score,
                            "winner": d.winner,
                            "margin": d.margin,
                            "result": d.result_str,
                            "reason": "ai_passed",
                            "black_points": _serialize_points(d.black_points),
                            "white_points": _serialize_points(d.white_points),
                            "dame_points": _serialize_points(d.dame_points),
                            "dead_stones": _serialize_points(d.dead_stones),
                            "ownership": list(d.ownership),
                        })
                    if result.game_over:
                        # Annotate how the game ended so the client can pick
                        # the right message. "ai_resigned" triggers a special
                        # modal; "ai_passed" uses the scoring breakdown;
                        # other cases fall through to the generic result.
                        reason = None
                        if game.status == "resigned" and game.winner == "user":
                            reason = "ai_resigned"
                        elif result.ai_passed_scored is not None:
                            reason = "ai_passed"
                        payload: dict[str, Any] = {
                            "type": "game_over",
                            "result": result.result_str or "",
                            "winner": game.winner or "",
                        }
                        if reason is not None:
                            payload["reason"] = reason
                        await websocket.send_json(payload)
                elif mtype == "score_request":
                    detail = await score_by_request(db, game=game, session=sess)
                    await websocket.send_json({
                        "type": "score_result",
                        "black_territory": detail.black_territory,
                        "white_territory": detail.white_territory,
                        "black_captures": detail.black_captures,
                        "white_captures": detail.white_captures,
                        "komi": detail.komi,
                        "black_score": detail.black_score,
                        "white_score": detail.white_score,
                        "winner": detail.winner,
                        "margin": detail.margin,
                        "result": detail.result_str,
                        "black_points": _serialize_points(detail.black_points),
                        "white_points": _serialize_points(detail.white_points),
                        "dame_points": _serialize_points(detail.dame_points),
                        "dead_stones": _serialize_points(detail.dead_stones),
                        "ownership": list(detail.ownership),
                    })
                    await websocket.send_json({
                        "type": "game_over",
                        "result": detail.result_str,
                        "winner": game.winner or "",
                    })
                elif mtype == "estimate_request":
                    # OGS-style mid-game score estimate. Cheap rate limit so a
                    # tap-spam can't flood the engine; per-session, not
                    # per-game, so opening many tabs doesn't multiply load.
                    if not await rate_limiter.check(
                        f"ws_estimate:{sess.id}", max_hits=12, window_sec=60
                    ):
                        await websocket.send_json(
                            {"type": "error", "code": "rate_limited"}
                        )
                        continue
                    # 예상 형세도 AI 찬스처럼 대국당 무료 횟수 + 계정 사용권(어드민 무제한).
                    # 남은 횟수가 없으면 엔진 계산 전에 막고, 차감은 계산이 성공한 뒤에 한다.
                    async with game_lock(game.id):
                        await db.refresh(game, [used_column("estimate")])
                        chance = await ai_chance_status(db, sess, game, "estimate")
                        if chance.remaining == 0:
                            await websocket.send_json({
                                "type": "error",
                                "code": "estimate_limit_reached",
                                "estimate_chance": chance_info(chance).model_dump(),
                            })
                            continue
                        estimate = await estimate_score(db, game=game, session=sess)
                        try:
                            await consume_ai_chance(db, sess, game, "estimate")
                        except AiChanceLimitReached:
                            # 다른 대국이 같은 계정의 마지막 사용권을 먼저 쓴 드문 경우.
                            await db.rollback()
                            await websocket.send_json(
                                {"type": "error", "code": "estimate_limit_reached"}
                            )
                            continue
                        await db.commit()
                        chance = await ai_chance_status(db, sess, game, "estimate")
                    await websocket.send_json({
                        "type": "estimate_result",
                        "winrate_black": estimate.winrate_black,
                        "score_lead_black": estimate.score_lead_black,
                        "ownership": list(estimate.ownership),
                        "estimate_chance": chance_info(chance).model_dump(),
                    })
                elif mtype == "undo":
                    if not await rate_limiter.check(
                        f"ws_undo:{sess.id}", max_hits=20, window_sec=60
                    ):
                        await websocket.send_json(
                            {"type": "error", "code": "rate_limited"}
                        )
                        continue
                    steps = int(msg.get("steps", 2))
                    new_state = await undo_move(db, game=game, session=sess, steps=steps)
                    await websocket.send_json(
                        await _state_payload(
                            new_state,
                            game.move_count,
                            undo_count=game.undo_count,
                            clock=clock_payload(game),
                        )
                    )
                elif mtype == "clock_check":
                    # 화면 시계가 0이 됐을 때 정리 루프를 기다리지 않고 바로 판정한다.
                    # 판정은 서버 시각으로만 하므로 일찍 보내도 결과가 달라지지 않는다.
                    if not await rate_limiter.check(
                        f"ws_clock:{sess.id}", max_hits=60, window_sec=60
                    ):
                        continue
                    async with game_lock(game.id):
                        await db.refresh(game)
                        await expire_if_overdue(db, game, utcnow_naive())
                    await websocket.send_json(
                        {"type": "clock", "clock": clock_payload(game)}
                        if game.status == "active"
                        else _ended_payload(game)
                    )
                else:
                    await websocket.send_json({"type": "error", "code": "UNKNOWN_MESSAGE"})
            except GameError as e:
                if e.code == "TIME_EXPIRED":
                    await websocket.send_json(_ended_payload(game))
                    continue
                await websocket.send_json({
                    "type": "error",
                    "code": e.code,
                    "detail": e.detail,
                    "clock": clock_payload(game),
                })
    except WebSocketDisconnect:
        pass
    except RuntimeError as e:
        # A concurrent close (heartbeat expiry, eviction by a newer
        # connection, or the client dropping mid-`place_move`) can flip the
        # socket to DISCONNECTED between operations. Starlette then raises one
        # of two RuntimeErrors instead of WebSocketDisconnect:
        #   - send_json after close: 'Cannot call "send" once a close message
        #     has been sent.' (#39 send path, line 241)
        #   - receive_json after close: 'WebSocket is not connected. Need to
        #     call "accept" first.' (#39 receive-side variant, line 186)
        # The peer is already gone in both cases, so exit quietly instead of
        # leaking a full traceback to baduk-api.err. Re-raise anything else.
        msg = str(e)
        if 'close message has been sent' not in msg and 'not connected' not in msg:
            raise
    finally:
        hb_task.cancel()
        try:
            await hb_task
        except (asyncio.CancelledError, Exception):  # noqa: S110, BLE001
            pass
        if _connections.get(game_id) is websocket:
            _connections.pop(game_id, None)
