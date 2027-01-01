"""Game lifecycle: create, move, undo, resign, finalize, replay."""
from __future__ import annotations

import datetime as dt
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any

import structlog
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import clock
from app.core.katago.strength import SUPPORTED_AI_RANKS, rank_to_config
from app.core.rules.board import BLACK, EMPTY, WHITE, Board
from app.core.rules.engine import (
    GameState,
    IllegalMoveError,
    Move,
    build_sgf,
    is_game_over,
    pass_move,
    play,
)
from app.core.rules.engine import (
    score as score_engine,
)
from app.core.rules.handicap import HANDICAP_TABLES, apply_handicap
from app.deps import is_admin
from app.engine_pool import (
    adapter_owner,
    cache_state,
    drop_adapter_owner,
    drop_slot_owner,
    game_lock,
    get_adapter,
    get_cached_state,
    release_game,
    set_adapter_owner,
)
from app.models import Account, Game, Session
from app.models import Move as MoveRow
from app.ownership import owns

log = structlog.get_logger()


class GameError(Exception):
    def __init__(self, code: str, detail: str = "") -> None:
        self.code = code
        self.detail = detail
        super().__init__(f"{code}: {detail}")


@dataclass
class MoveResult:
    game_state: GameState
    ai_move: str | None  # coord/"pass"/"resign"/None
    captured_by_user: int
    captured_by_ai: int
    game_over: bool
    result_str: str | None  # "B+R", "W+12.5", etc.
    winrate_black: float | None = None  # side-to-move normalised to Black's winrate
    score_lead_black: float | None = None  # positive = black ahead, negative = white ahead
    endgame_phase: bool = False  # true when dame-fill phase detected (score-by-request eligible)
    # Populated when the AI unilaterally passes in a settled position — the
    # service has already run the scoring logic and finalized the game.
    ai_passed_scored: ScoringDetail | None = None


@dataclass
class ScoringDetail:
    """Per-side breakdown returned by the "계가 신청" (request scoring) flow."""
    black_territory: int
    white_territory: int
    black_captures: int
    white_captures: int
    komi: float
    black_score: float
    white_score: float
    winner: str  # 'B' or 'W'
    margin: float
    result_str: str  # "B+3.5"
    black_points: frozenset[tuple[int, int]] = frozenset()
    white_points: frozenset[tuple[int, int]] = frozenset()
    dame_points: frozenset[tuple[int, int]] = frozenset()
    dead_stones: frozenset[tuple[int, int]] = frozenset()
    # Row-major ownership read (length board_size**2, values in [-1, 1]).
    # Surfaced so the score-result sheet can render an optional heatmap
    # — same data the dead-stone inference already consumed.
    ownership: tuple[float, ...] = ()


@dataclass
class EstimateResult:
    """Mid-game OGS-style score estimate. Distinct from ScoringDetail in
    that the game is not finalized — caller can keep playing afterward."""
    winrate_black: float
    score_lead_black: float
    ownership: tuple[float, ...]  # row-major, length board_size**2, [-1, 1]


def utcnow_naive() -> dt.datetime:
    # DB 시각은 naive UTC로 저장된다.
    return dt.datetime.now(dt.UTC).replace(tzinfo=None)


def _has_clock(game: Game) -> bool:
    return game.clock_main_ms is not None and game.clock_periods is not None


def _start_clock(game: Game) -> None:
    """사용자 차례 시작 — 지금부터 시계가 흐른다. 시계 없는 대국은 그대로 둔다."""
    if _has_clock(game):
        game.clock_started_at = utcnow_naive()


def _stop_clock(game: Game, now: dt.datetime) -> None:
    """사용자가 둔 시각까지 쓴 시간을 빼고 멈춘다."""
    if game.clock_started_at is None or not _has_clock(game):
        return
    assert game.clock_main_ms is not None and game.clock_periods is not None
    used = clock.elapsed_ms(game.clock_started_at, now)
    game.clock_main_ms, game.clock_periods = clock.after_move(
        game.clock_main_ms, game.clock_periods, used
    )
    game.clock_started_at = None


def clock_overdue(game: Game, now: dt.datetime) -> bool:
    if (
        game.status != "active"
        or game.clock_started_at is None
        or game.clock_main_ms is None
        or game.clock_periods is None
    ):
        return False
    return clock.is_overdue(
        game.clock_main_ms,
        game.clock_periods,
        clock.elapsed_ms(game.clock_started_at, now),
    )


def clock_payload(game: Game) -> dict[str, Any] | None:
    """화면에 보낼 시계 상태(지금 기준 잔여). 시계 도입 전 대국이면 None."""
    if game.time_control == clock.UNLIMITED:
        return {"unlimited": True}
    if game.clock_main_ms is None or game.clock_periods is None:
        return None
    running = game.status == "active" and game.clock_started_at is not None
    used = (
        clock.elapsed_ms(game.clock_started_at, utcnow_naive())
        if running and game.clock_started_at is not None
        else 0
    )
    r = clock.read_clock(game.clock_main_ms, game.clock_periods, used)
    return {
        "unlimited": False,
        "running": running,
        "main_ms": r.main_ms,
        "period_ms": r.period_ms,
        "periods": r.periods,
        "byoyomi_ms": clock.BYOYOMI_MS,
    }


async def expire_if_overdue(db: AsyncSession, game: Game, now: dt.datetime) -> bool:
    """시간을 넘긴 대국이면 끝내고 True. 대국 락을 잡고 행을 새로 읽은 뒤 부른다.

    사용자가 한 수라도 뒀으면 시간패(W+T/B+T, 일반 패배처럼 통계에 포함),
    한 수도 두지 않았으면 승패 없이 중단(abandoned)으로 끝낸다.
    """
    if not clock_overdue(game, now):
        return False
    user_side = BLACK if game.user_color == "black" else WHITE
    # 무르기로 수를 모두 되돌린 대국도 '둔 적이 있는' 대국이다.
    played = game.undo_count > 0 or (
        await db.execute(
            select(MoveRow.id)
            .where(
                MoveRow.game_id == game.id,
                MoveRow.color == user_side,
                MoveRow.is_undone.is_(False),
            )
            .limit(1)
        )
    ).scalar_one_or_none() is not None
    if played:
        state = get_cached_state(game.id) or await _replay_state(db, game)
        game.status = "finished"
        game.winner = "ai"
        game.result = f"{_ai_side(game)}+T"
        game.sgf_cache = build_sgf(state, result=game.result)
    else:
        game.status = "abandoned"
    game.clock_main_ms = 0
    game.clock_periods = 0
    game.clock_started_at = None
    game.finished_at = now
    await db.commit()
    await release_game(game.id)
    return True


@asynccontextmanager
async def _clock_guard(db: AsyncSession, game: Game) -> AsyncIterator[None]:
    """사용자 수를 받은 뒤 엔진 오류 등으로 라운드가 실패하면, 서버가 쓴 시간을
    사용자에게 물리지 않도록 둔 시점의 잔여에서 시계를 다시 시작한다."""
    try:
        yield
    except Exception:
        if (
            game.status == "active"
            and _has_clock(game)
            and game.clock_started_at is None
        ):
            main_ms, periods = game.clock_main_ms, game.clock_periods
            try:
                # 이번 라운드의 미저장 변경(move_count 등)은 버리고 시계만 저장한다.
                await db.refresh(game)
                if game.status == "active":
                    game.clock_main_ms, game.clock_periods = main_ms, periods
                    _start_clock(game)
                    await db.commit()
            except Exception:
                log.exception("clock_restore_failed", game_id=game.id)
        raise


async def _user_side(game: Game) -> str:
    return BLACK if game.user_color == "black" else WHITE


def _ai_side(game: Game) -> str:
    return WHITE if game.user_color == "black" else BLACK


async def create_game(
    db: AsyncSession,
    *,
    session: Session,
    ai_rank: str,
    handicap: int,
    user_color: str,
    board_size: int,
    ai_style: str = "balanced",
    ai_player: str | None = None,
    user_rank: str | None = None,
    time_control: clock.TimeControl = "normal",
) -> Game:
    if board_size not in HANDICAP_TABLES:
        raise GameError("INVALID_BOARD_SIZE", str(board_size))
    valid_handicaps = (0,) + tuple(HANDICAP_TABLES[board_size].keys())
    if handicap not in valid_handicaps:
        raise GameError("INVALID_HANDICAP", str(handicap))
    if user_color not in ("black", "white"):
        raise GameError("INVALID_COLOR", user_color)
    if ai_rank not in SUPPORTED_AI_RANKS:
        raise GameError("INVALID_AI_RANK", ai_rank)
    komi = 0.5 if handicap > 0 else 6.5
    if handicap > 0:
        user_color = "black"

    # If a specific player is chosen, derive the style from the player so
    # the two fields stay consistent and summaries/reseeds don't disagree.
    from app.core.katago.players import get_player

    resolved_player = get_player(ai_player)
    resolved_style = resolved_player.style if resolved_player else ai_style

    # 퍼널 측정 — 이 대국을 시작 세션의 감사 행(session_history)과 잇는다.
    from app.models import SessionHistory

    history_id = (
        await db.execute(
            select(SessionHistory.id)
            .where(SessionHistory.session_id == session.id)
            .order_by(SessionHistory.id.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    # 어드민은 시간 제한이 없다. 요청 값이 아니라 서버 판정으로만 정한다.
    unlimited = await is_admin(db, session)

    game = Game(
        session_id=session.id,
        session_history_id=history_id,
        account_id=session.account_id,
        user_nickname=session.nickname,
        user_rank=user_rank,
        user_country=session.country,
        ai_rank=ai_rank,
        ai_style=resolved_style,
        ai_player=ai_player if resolved_player else None,
        handicap=handicap,
        board_size=board_size,
        komi=komi,
        user_color=user_color,
        status="active",
        time_control=clock.UNLIMITED if unlimited else time_control,
        clock_main_ms=None if unlimited else clock.main_time_ms(board_size, time_control),
        clock_periods=None if unlimited else clock.BYOYOMI_PERIODS,
    )
    db.add(game)
    if session.account_id is not None:
        # 계정 사용자는 고른 급수를 기억해 다른 기기·재접속 때 기본값으로 쓴다.
        # 대국 행과 같은 커밋에 실어 SQLite 쓰기를 한 번으로 유지한다.
        await db.execute(
            update(Account)
            .where(Account.id == session.account_id)
            .values(preferred_ai_rank=ai_rank)
        )
    await db.commit()
    await db.refresh(game)

    adapter = await get_adapter(game.id)
    await adapter.start()
    # Always wipe the subprocess board first. set_boardsize (= GTP `boardsize`)
    # is documented to clear, but some KataGo builds leave the previous
    # position untouched when the size matches — which surfaces as
    # "illegal move" when placing handicap stones below if the slot's
    # previous game left a stone on a star point (#97).
    drop_slot_owner(game.id)  # 보드를 지우기 전에 옛 소유자를 폐기 (#108)
    await adapter.clear_board()
    await adapter.set_boardsize(board_size)
    await adapter.set_komi(komi)
    cfg = rank_to_config(ai_rank, resolved_style, game.ai_player)
    await adapter.set_profile(cfg)

    state = GameState(board=Board(board_size), komi=komi)
    if handicap > 0:
        state.board = apply_handicap(state.board, handicap)
        for coord in HANDICAP_TABLES[board_size][handicap]:
            await adapter.play(BLACK, coord)
        state.to_move = WHITE

    # If the AI is on move at game-start, run its opener inline. Two
    # cases hit this:
    #   * user_color="white" + handicap=0 — even game, AI (Black) opens.
    #   * handicap > 0 — user is forced Black (above), Black's handicap
    #     stones are pre-placed, and the very next move is White (AI).
    # Without this the WS handshake would just ship `to_move = ai_side`
    # and the user would stare at the board waiting on a move that never
    # comes.
    ai_side = WHITE if user_color == "black" else BLACK
    if state.to_move == ai_side:
        try:
            ai_first = await adapter.genmove(ai_side)
        except Exception as e:
            raise GameError("AI_OPENING_FAILED", str(e)) from e
        coord = ai_first.lower()
        if coord not in ("pass", "resign"):
            try:
                state = play(state, Move(color=ai_side, coord=ai_first))
            except IllegalMoveError as e:
                raise GameError("AI_ILLEGAL_MOVE", f"{ai_first}: {e}") from e
            await _record_move(
                db, game_id=game.id, move_number=1, color=ai_side,
                coord=ai_first, captures=0,
            )
            game.move_count = 1
            await db.commit()
        # If the model improbably opens with pass/resign on an empty board,
        # leave move_count=0 — the user can still play and the game flows
        # through the normal place_move path.

    cache_state(game.id, state)
    set_adapter_owner(game.id)
    _start_clock(game)
    await db.commit()
    return game


async def _record_move(
    db: AsyncSession,
    *,
    game_id: int,
    move_number: int,
    color: str,
    coord: str | None,
    captures: int,
) -> None:
    stored_coord = coord if coord != "resign" else None
    db.add(MoveRow(
        game_id=game_id,
        move_number=move_number,
        color=color,
        coord=stored_coord,
        captures=captures,
    ))


@dataclass
class _AdapterRound:
    """Round marker — ``touched`` flips once the adapter has been mutated."""
    touched: bool = False


@asynccontextmanager
async def _adapter_round(game_id: int) -> AsyncIterator[_AdapterRound]:
    """Drop this game's adapter ownership if the round raises after the
    adapter was touched.

    ``_sync_adapter`` plays the user's stone into the adapter before the AI
    reply, the WS flush and the DB batch run. If any of those raise (client
    dropped mid-round — the ``ws.py`` RuntimeError path swallows it quietly —
    genmove timeout, AI_ILLEGAL_MOVE, DB lock), the stone stays in the
    adapter's replay history but never reaches the rules state or the DB.
    The next round would then take the fast path on a board KataGo thinks is
    one stone ahead and get ``illegal move`` back (#105). Forgetting
    ownership makes that round reseed from the real history instead.

    Failures before the adapter is touched (user's own illegal move,
    inactive game) keep ownership — nothing drifted, no reseed needed.
    """
    marker = _AdapterRound()
    try:
        yield marker
    except BaseException:
        if marker.touched:
            drop_adapter_owner(game_id)
        raise


async def place_move(
    db: AsyncSession,
    *,
    game: Game,
    session: Session,
    coord: str,
    on_user_applied: Callable[[GameState, int], Awaitable[None]] | None = None,
    on_user_winrate: Callable[[float, float | None], Awaitable[None]] | None = None,
) -> MoveResult:
    # 락을 기다리거나 엔진을 쓰는 시간은 빼고, 수가 도착한 시각으로 시간을 잰다.
    received_at = utcnow_naive()
    if not owns(game, session):
        raise GameError("FORBIDDEN", "not owner (session/account)")
    if game.status != "active":
        raise GameError("GAME_NOT_ACTIVE", game.status)

    adapter = await get_adapter(game.id)
    user_side = BLACK if game.user_color == "black" else WHITE
    ai_side = WHITE if user_side == BLACK else BLACK

    # Lock per game
    async with (
        game_lock(game.id),
        _clock_guard(db, game),
        _adapter_round(game.id) as adapter_round,
    ):
        # Re-read game + cached state INSIDE the lock. A concurrent place_move
        # from a replaced WS connection may commit moves while this one waits
        # on the lock; that connection's `game` row (loaded at WS accept, in a
        # different DB session) is then stale, and computing move_number from
        # its move_count inserts a duplicate (game_id, move_number) —
        # IntegrityError, unhandled 5xx (#81). refresh() is a plain SELECT:
        # nothing is dirty yet, so no autoflush, and no SQLite write lock.
        await db.refresh(game)
        if game.status != "active":
            raise GameError("GAME_NOT_ACTIVE", game.status)
        if await expire_if_overdue(db, game, received_at):
            raise GameError("TIME_EXPIRED")
        state = get_cached_state(game.id)
        if state is None:
            state = await _replay_state(db, game)
            cache_state(game.id, state)

        # Validate + apply the user move in memory. All DB writes for this
        # round are deferred to a single batch AFTER the KataGo genmove/analyze
        # below, so the SQLite write lock is never held across the multi-second
        # engine call — holding it there starved concurrent games and surfaced
        # "database is locked" mid-game (frozen UI).
        try:
            new_state = play(state, Move(color=user_side, coord=coord))
        except IllegalMoveError as e:
            raise GameError(e.code, e.detail) from e

        # Figure out captures by user
        user_captures = new_state.captures.get(user_side, 0) - state.captures.get(user_side, 0)

        user_move_no = game.move_count + 1
        # In-memory only — no DB query runs before the batch below, so this
        # stays unflushed and does not acquire the write lock early via
        # autoflush. on_user_applied reads game.move_count, so set it here.
        game.move_count = user_move_no
        _stop_clock(game, received_at)

        # Sync the shared KataGo adapter with the rules state (including the
        # user's latest move). The adapter is process-wide, so its internal
        # board can drift whenever the user switches between games or the
        # subprocess restarts; without this step KataGo may return a coord
        # that the rules engine rejects as AI_ILLEGAL_MOVE.
        adapter_round.touched = True
        await _sync_adapter(game, state, new_state, coord)

        # Flush the user's move to the client before the AI starts thinking.
        # Captures take effect in `new_state` above; without this hook the
        # user would wait on `genmove` before seeing their own stones disappear.
        if on_user_applied is not None:
            await on_user_applied(new_state, user_captures)

        # Real-time winrate: run a quick analyze on the post-user-move
        # position and ship the result before genmove blocks the round
        # for ~1–3s. The same 32-visit cost as the post-AI analyze below;
        # callers that don't want it (review/replay paths) just leave
        # ``on_user_winrate`` unset.
        if (
            on_user_winrate is not None
            and not is_game_over(new_state)
        ):
            try:
                _u_an = await adapter.analyze(
                    side=new_state.to_move, max_visits=32
                )
                _u_wr = float(_u_an.winrate)
                _u_sl = float(_u_an.score_lead)
                # analyze() reports winrate from the side-to-move's
                # perspective. Normalise to Black's perspective for the UI.
                _u_wr_black = (
                    _u_wr if new_state.to_move == BLACK else 1.0 - _u_wr
                )
                _u_sl_black = (
                    _u_sl if new_state.to_move == BLACK else -_u_sl
                )
                await on_user_winrate(_u_wr_black, _u_sl_black)
            except Exception:  # noqa: S110 (live winrate is decorative)
                pass

        ai_move: str | None = None
        ai_captures = 0
        game_over = False
        result_str: str | None = None
        ai_move_no: int | None = None

        if is_game_over(new_state):
            # two passes -> finalize (KataGo ownership + score; mutates the
            # game object in memory, does no DB write of its own)
            await _finalize_game(db, game, new_state)
            game_over = True
            result_str = game.result
        else:
            # AI responds — genmove runs with NO write lock held.
            ai_move = await adapter.genmove(ai_side)
            prev_captures_ai = new_state.captures.get(ai_side, 0)
            try:
                if ai_move.lower() == "resign":
                    game.status = "resigned"
                    game.winner = "user"
                    game.result = f"{user_side}+R"
                    result_str = game.result
                    game_over = True
                    game.sgf_cache = build_sgf(new_state, result=game.result)
                    import datetime as _dt
                    game.finished_at = _dt.datetime.now(_dt.UTC)
                elif ai_move.lower() == "pass":
                    new_state = pass_move(new_state, ai_side)
                else:
                    new_state = play(new_state, Move(color=ai_side, coord=ai_move))
            except IllegalMoveError as e:
                raise GameError("AI_ILLEGAL_MOVE", f"{ai_move}: {e}") from e

            ai_captures = new_state.captures.get(ai_side, 0) - prev_captures_ai
            if not game_over:
                ai_move_no = user_move_no + 1
                game.move_count = ai_move_no
                if is_game_over(new_state):
                    await _finalize_game(db, game, new_state)
                    game_over = True
                    result_str = game.result

        # ---- Single DB write batch: the ONLY point the write lock is held
        # this round. Purge stale is_undone rows FIRST (before the move INSERTs
        # flush) so they don't collide on UNIQUE(game_id, move_number), then
        # persist the user move, the AI move (if any), plus any in-memory
        # finalize/resign mutations, and commit.
        await db.execute(
            delete(MoveRow).where(
                MoveRow.game_id == game.id, MoveRow.is_undone.is_(True)
            )
        )
        await _record_move(
            db,
            game_id=game.id,
            move_number=user_move_no,
            color=user_side,
            coord=coord,
            captures=user_captures,
        )
        if ai_move_no is not None:
            await _record_move(
                db,
                game_id=game.id,
                move_number=ai_move_no,
                color=ai_side,
                coord=(
                    None
                    if ai_move is not None and ai_move.lower() == "resign"
                    else ai_move
                ),
                captures=ai_captures,
            )
        if not game_over:
            _start_clock(game)
        await db.commit()
        cache_state(game.id, new_state)

        # Compute a cheap position evaluation so the UI can show the live
        # winrate + score lead + endgame phase after each move. Swallow
        # failures — eval is optional. Also reused to decide whether the AI
        # should resign on its next read.
        winrate_black: float | None = None
        score_lead_black: float | None = None
        endgame_phase = False
        if not game_over:
            try:
                analysis = await adapter.analyze(side=new_state.to_move, max_visits=32)
                wr = float(analysis.winrate)
                sl = float(analysis.score_lead)
                # analyze() reports both from the side-to-move's perspective.
                winrate_black = wr if new_state.to_move == BLACK else 1.0 - wr
                score_lead_black = sl if new_state.to_move == BLACK else -sl
                endgame_phase = _endgame_phase_from_ownership(
                    new_state, analysis.ownership
                )

                # AI auto-resign — four guards to prevent premature
                # resigns from noisy 32-visit winrate reads (especially
                # on 9x9 where a single capture can swing 20%+):
                #
                #   1. Min-move gate: ≥ 2×board_size ply played. 9x9 = 20,
                #      19x19 = 40. Below this, winrate reads are too
                #      unstable to trust.
                #   2. Two-stage eval: the 32-visit shallow read serves as
                #      a *trigger* (< 0.3%), not a decision. A deeper
                #      200-visit re-analysis must agree (< 0.1%).
                #   3. Score-margin gate: even at sub-0.1% winrate, the
                #      deep read's score lead against the AI must be
                #      >= RESIGN_MIN_MARGIN points. A 2-point endgame loss
                #      really is sub-0.1%, but humans play those out — the
                #      user can still misplay the endgame. This confines
                #      the resign to positions that are actually hopeless,
                #      which is what guard 4 below already assumed.
                #   4. Loss-streak: the deep-confirmed sub-0.1% condition
                #      must hold for seven consecutive AI turns. The bar is
                #      deliberately high — the UX preference is "play to
                #      the end" rather than concede on a noisy read. The
                #      gate exists only as a guardrail against truly
                #      hopeless positions (>40 points down, no swing
                #      potential). Persisted in games.loss_streak so it
                #      survives reconnects.
                # Handicap games are inherently lopsided at game-start (the
                # whole point) — the AI is *supposed* to play from behind
                # for many ply. Tighten every gate so a 9-stone game doesn't
                # get bailed on at move 30 with a "well, I'm 100 points down"
                # shrug. Each handicap stone widens the min-move window by
                # ~15 ply and halves both confidence thresholds; the streak
                # required to actually resign rises from 7 to 12.
                is_handicap = (game.handicap or 0) > 0
                ai_winrate_shallow = 1.0 - wr
                resign_min_moves = max(
                    20,
                    new_state.board.size * 2 + (game.handicap or 0) * 15,
                )
                shallow_resign_threshold = 0.0015 if is_handicap else 0.003
                deep_resign_threshold = 0.0005 if is_handicap else 0.001
                # Minimum deficit, in points, before a lost position counts
                # toward the streak. Flat across handicaps — "don't resign a
                # close game" holds regardless of how the game started.
                RESIGN_MIN_MARGIN = 10.0
                is_normal_ai_move = (
                    ai_move is not None
                    and ai_move.lower() not in ("pass", "resign")
                )
                deep_confirms_loss = False
                if (
                    is_normal_ai_move
                    and len(new_state.move_history) >= resign_min_moves
                    and ai_winrate_shallow < shallow_resign_threshold
                ):
                    try:
                        deep = await adapter.analyze(
                            side=new_state.to_move, max_visits=200
                        )
                        deep_ai_wr = 1.0 - float(deep.winrate)
                        # analyze() reports from new_state.to_move's
                        # perspective — the user, since the AI just moved.
                        # A positive lead is the user's, i.e. the AI's
                        # deficit. Free piggyback: deep was already run.
                        ai_losing_margin = float(deep.score_lead)
                    except Exception:
                        deep_ai_wr = 1.0
                        ai_losing_margin = 0.0
                    deep_confirms_loss = (
                        deep_ai_wr < deep_resign_threshold
                        and ai_losing_margin >= RESIGN_MIN_MARGIN
                    )

                if deep_confirms_loss:
                    game.loss_streak = (game.loss_streak or 0) + 1
                    # Persist immediately: the round's batch commit already
                    # ran, and the next round's in-lock refresh (#81) discards
                    # pending changes — an uncommitted increment would reset
                    # the streak to its DB value every round and the resign
                    # threshold would never be reached. No engine call runs
                    # after this point in the round, so the write is brief.
                    await db.commit()
                elif is_normal_ai_move:
                    # Reset streak on any AI turn that isn't confirming a
                    # crushing loss. Streak only reflects consecutive
                    # deep-confirmed losing ply.
                    if game.loss_streak:
                        game.loss_streak = 0
                        await db.commit()

                RESIGN_STREAK_THRESHOLD = 12 if is_handicap else 7
                if game.loss_streak >= RESIGN_STREAK_THRESHOLD:
                    game.status = "resigned"
                    game.winner = "user"
                    game.result = f"{user_side}+R"
                    result_str = game.result
                    game_over = True
                    game.sgf_cache = build_sgf(new_state, result=game.result)
                    import datetime as _dt
                    game.finished_at = _dt.datetime.now(_dt.UTC)
                    await db.commit()
            except Exception:
                winrate_black = None
                score_lead_black = None
                endgame_phase = False

        # AI unilateral pass in a settled position: the AI is effectively
        # saying "the game is over, let's score". Run the same scoring
        # pipeline as a manual /score_request and finalize the game.
        ai_passed_scored: ScoringDetail | None = None
        if (
            not game_over
            and ai_move is not None
            and ai_move.lower() == "pass"
            and endgame_phase
        ):
            try:
                # Re-use the analysis we already ran for ownership.
                dead_stones = _dead_stones_from_ownership(new_state, analysis.ownership)
                result_obj = score_engine(new_state, dead_stones=dead_stones)
                margin = result_obj.margin
                prefix = "B+" if result_obj.winner == BLACK else "W+"
                result_str_local = f"{prefix}{margin:g}"

                game.status = "finished"
                game.winner = "user" if (
                    (result_obj.winner == BLACK and game.user_color == "black")
                    or (result_obj.winner == WHITE and game.user_color == "white")
                ) else "ai"
                game.result = result_str_local
                game.sgf_cache = build_sgf(new_state, result=result_str_local)
                import datetime as _dt
                game.finished_at = _dt.datetime.now(_dt.UTC)
                await db.commit()

                game_over = True
                result_str = result_str_local
                ai_passed_scored = ScoringDetail(
                    black_territory=result_obj.black_territory,
                    white_territory=result_obj.white_territory,
                    black_captures=result_obj.black_captures,
                    white_captures=result_obj.white_captures,
                    komi=result_obj.komi,
                    black_score=result_obj.black_score,
                    white_score=result_obj.white_score,
                    winner=result_obj.winner,
                    margin=result_obj.margin,
                    result_str=result_str_local,
                    black_points=result_obj.black_points,
                    white_points=result_obj.white_points,
                    dame_points=result_obj.dame_points,
                    dead_stones=frozenset(dead_stones),
                    ownership=tuple(analysis.ownership),
                )
            except Exception:
                # If anything fails we leave the game open; the pass is
                # still recorded and the user can play on or pass too.
                ai_passed_scored = None

        # Free the pool slot once the game is settled — the next game
        # that lands on this adapter won't have to fight for the slot.
        if game_over:
            await release_game(game.id)
        elif _has_clock(game):
            # 사용자는 위 형세 계산까지 끝나야 AI의 수를 본다. 그 시간은 빼고 다시 센다.
            _start_clock(game)
            await db.commit()

        return MoveResult(
            game_state=new_state,
            ai_move=ai_move,
            captured_by_user=user_captures,
            captured_by_ai=ai_captures,
            game_over=game_over,
            result_str=result_str,
            winrate_black=winrate_black,
            score_lead_black=score_lead_black,
            endgame_phase=endgame_phase,
            ai_passed_scored=ai_passed_scored,
        )


UNDO_LIMIT = 3


async def undo_move(db: AsyncSession, *, game: Game, session: Session, steps: int = 2) -> GameState:
    if not owns(game, session):
        raise GameError("FORBIDDEN")
    if game.status != "active":
        raise GameError("GAME_NOT_ACTIVE", game.status)
    received_at = utcnow_naive()
    if steps < 1:
        raise GameError("INVALID_UNDO_STEPS")
    if game.undo_count >= UNDO_LIMIT:
        raise GameError("UNDO_LIMIT_EXCEEDED", f"max {UNDO_LIMIT} undos per game")

    async with game_lock(game.id):
        # Re-read the game row INSIDE the lock (same race as #81): a replaced
        # WS connection holds a stale `game` loaded in its own DB session, so
        # move_count/status/undo_count may be behind what the other
        # connection committed. Decrementing the stale move_count would
        # persist a wrong (even negative) value and re-open the UNIQUE
        # (game_id, move_number) collision on the next place_move (#84).
        # refresh() is a plain SELECT — nothing is dirty yet.
        await db.refresh(game)
        if game.status != "active":
            raise GameError("GAME_NOT_ACTIVE", game.status)
        if await expire_if_overdue(db, game, received_at):
            raise GameError("TIME_EXPIRED")
        if game.undo_count >= UNDO_LIMIT:
            raise GameError("UNDO_LIMIT_EXCEEDED", f"max {UNDO_LIMIT} undos per game")

        # Delete the last N moves outright. Marking is_undone=True is
        # tempting for audit purposes, but the moves table has a
        # UNIQUE(game_id, move_number) constraint — a ghost row would
        # collide with the next place_move's INSERT and brick the game.
        res = await db.execute(
            select(MoveRow)
            .where(MoveRow.game_id == game.id, MoveRow.is_undone.is_(False))
            .order_by(MoveRow.move_number.desc())
        )
        rows = res.scalars().all()
        to_undo = rows[:steps]
        if not to_undo:
            raise GameError("NO_MOVES_TO_UNDO")
        for row in to_undo:
            await db.delete(row)
            game.move_count -= 1
        game.undo_count += 1

        # Force the next place_move to fully reseed the shared adapter — this
        # is cheaper and more reliable than trying to keep adapter.undo() in
        # lockstep with a multi-step undo that straddles captures.
        set_adapter_owner(None)

        state = await _replay_state(db, game)
        cache_state(game.id, state)
        await db.commit()
        return state


async def score_by_request(
    db: AsyncSession, *, game: Game, session: Session
) -> ScoringDetail:
    """Finalize the game "계가 신청" style — auto dead-stone, Korean territory
    scoring, full per-side breakdown. Rejects if the position isn't in the
    yose/dame-fill phase yet, so a user can't short-circuit an unsettled game."""
    received_at = utcnow_naive()
    if not owns(game, session):
        raise GameError("FORBIDDEN")
    if game.status != "active":
        raise GameError("GAME_NOT_ACTIVE", game.status)

    state = get_cached_state(game.id) or await _replay_state(db, game)
    await ensure_slot_owner(game, state)
    adapter = await get_adapter(game.id)
    await adapter.start()

    # Deeper analysis than the mid-game 32-visit read — we need a confident
    # ownership read for both phase gating and dead-stone inference.
    try:
        analysis = await adapter.analyze(side=state.to_move, max_visits=200)
    except Exception as e:
        raise GameError("ANALYSIS_FAILED", str(e)) from e

    if not _endgame_phase_from_ownership(state, analysis.ownership):
        raise GameError(
            "NOT_IN_ENDGAME_PHASE",
            "The position is not settled enough to score yet.",
        )

    async with game_lock(game.id):
        # Re-check status on the fresh row (#84): a stale connection must not
        # overwrite a result another connection already committed.
        await db.refresh(game)
        if game.status != "active":
            raise GameError("GAME_NOT_ACTIVE", game.status)
        if await expire_if_overdue(db, game, received_at):
            raise GameError("TIME_EXPIRED")

        dead_stones = _dead_stones_from_ownership(state, analysis.ownership)
        result = score_engine(state, dead_stones=dead_stones)
        margin = result.margin
        prefix = "B+" if result.winner == BLACK else "W+"
        result_str = f"{prefix}{margin:g}"

        game.status = "finished"
        game.winner = "user" if (
            (result.winner == BLACK and game.user_color == "black")
            or (result.winner == WHITE and game.user_color == "white")
        ) else "ai"
        game.result = result_str
        game.sgf_cache = build_sgf(state, result=result_str)
        import datetime as _dt
        game.finished_at = _dt.datetime.now(_dt.UTC)
        await db.commit()

    await release_game(game.id)
    return ScoringDetail(
        black_territory=result.black_territory,
        white_territory=result.white_territory,
        black_captures=result.black_captures,
        white_captures=result.white_captures,
        komi=result.komi,
        black_score=result.black_score,
        white_score=result.white_score,
        winner=result.winner,
        margin=result.margin,
        result_str=result_str,
        black_points=result.black_points,
        white_points=result.white_points,
        dame_points=result.dame_points,
        dead_stones=frozenset(dead_stones),
        ownership=tuple(analysis.ownership),
    )


async def estimate_score(
    db: AsyncSession, *, game: Game, session: Session
) -> EstimateResult:
    """Mid-game score estimate (OGS-style "Estimate Score").

    Returns winrate, score lead, and the full ownership read without
    finalizing the game. Distinct from score_by_request — no endgame
    gating, no DB mutation. The caller can keep playing afterward.
    """
    if not owns(game, session):
        raise GameError("FORBIDDEN")
    if game.status != "active":
        raise GameError("GAME_NOT_ACTIVE", game.status)

    state = get_cached_state(game.id) or await _replay_state(db, game)
    await ensure_slot_owner(game, state)
    adapter = await get_adapter(game.id)
    await adapter.start()

    try:
        analysis = await adapter.analyze(side=state.to_move, max_visits=64)
    except Exception as e:
        raise GameError("ANALYSIS_FAILED", str(e)) from e

    # adapter.analyze reports winrate / score_lead from the side-to-move's
    # perspective. Normalise to Black so the UI can render a single axis.
    wr = float(analysis.winrate)
    sl = float(analysis.score_lead)
    if state.to_move == BLACK:
        wr_black = wr
        sl_black = sl
    else:
        wr_black = 1.0 - wr
        sl_black = -sl

    return EstimateResult(
        winrate_black=wr_black,
        score_lead_black=sl_black,
        ownership=tuple(analysis.ownership),
    )


async def resign_game(db: AsyncSession, *, game: Game, session: Session) -> Game:
    if not owns(game, session):
        raise GameError("FORBIDDEN")
    if game.status != "active":
        raise GameError("GAME_NOT_ACTIVE", game.status)
    # 이미 시간을 넘긴 대국이면 기권이 아니라 시간패(또는 중단)로 끝난다.
    if await expire_if_overdue(db, game, utcnow_naive()):
        return game
    game.status = "resigned"
    game.winner = "ai"
    game.result = ("W+R" if game.user_color == "black" else "B+R")
    import datetime as _dt
    game.finished_at = _dt.datetime.now(_dt.UTC)
    state = get_cached_state(game.id) or await _replay_state(db, game)
    game.sgf_cache = build_sgf(state, result=game.result)
    await db.commit()
    await release_game(game.id)
    return game


# Ownership threshold: a stone is considered dead when the ownership value at
# that point has the opposite sign of the stone's color with at least this
# magnitude. KataGo ownership is +1 for definitely Black, -1 for definitely
# White; values near 0 are contested. 0.6 is conservative — it won't demote
# live groups, but it may miss some marginal cases (which we then under-count
# rather than hand points to the wrong side).
_DEAD_STONE_OWNERSHIP_THRESHOLD = 0.6


def _endgame_phase_from_ownership(state: GameState, ownership: list[float]) -> bool:
    """True when the position is firmly resolved — stones are clearly alive or
    dead, and few empty points remain contested. Used to gate the "계가 신청"
    button so it can't be pressed while the board is still in flux.

    Thresholds tuned for real games: initial constants were too strict and
    almost never fired on 9x9/13x13 even in obviously-settled positions.
    """
    size = state.board.size
    if len(ownership) != size * size:
        return False
    # Require SOME play before declaring endgame — avoid flagging an empty
    # fuseki board. Scaled linearly with board size; 9x9 ≥ 9 moves,
    # 13x13 ≥ 13, 19x19 ≥ 19.
    if len(state.move_history) < size:
        return False
    empty_contested = 0
    stone_unsettled = 0
    for y in range(size):
        for x in range(size):
            cell = state.board.get(x, y)
            val = ownership[y * size + x]
            if cell == EMPTY:
                # |ownership| < 0.35 ~= still contested. Above that, the
                # point has leaned one side strongly enough to call it
                # resolved even if not yet a stone.
                if abs(val) < 0.35:
                    empty_contested += 1
            else:
                # A stone is "unsettled" only when ownership is genuinely
                # undecided (≈ 0). Stones whose ownership is decisively the
                # *opposite* color are dead — those will be counted for the
                # right side at scoring time, so they must NOT keep the
                # gate closed. This is the bug that blocked 계가 신청 in
                # one-sided positions where many user stones were already
                # confirmed dead by KataGo.
                if abs(val) < 0.3:
                    stone_unsettled += 1
    # Budget for "contested empty" points — roughly a third of each board
    # dimension, with a floor of 6. Realistic games still have several
    # contested dame points when players are ready to score.
    contested_budget = max(6, size // 3 * 2)
    # Allow a moderate number of genuinely-unsettled stones — the previous
    # `size // 6` was too tight (2 on 13×13) and rejected obvious endgames.
    unsettled_budget = max(2, size // 3)
    return empty_contested <= contested_budget and stone_unsettled <= unsettled_budget


def _dead_stones_from_ownership(
    state: GameState, ownership: list[float]
) -> set[tuple[int, int]]:
    """Pure version — takes an already-fetched ownership vector and marks stones
    whose position is owned by the opposite color beyond the confidence
    threshold. Ownership convention: +1 = definitely Black, -1 = definitely
    White. Our Board uses y=0 at top, matching KataGo's row-major ordering."""
    size = state.board.size
    if len(ownership) != size * size:
        return set()
    dead: set[tuple[int, int]] = set()
    for y in range(size):
        for x in range(size):
            cell = state.board.get(x, y)
            if cell not in (BLACK, WHITE):
                continue
            val = ownership[y * size + x]
            if cell == BLACK and val < -_DEAD_STONE_OWNERSHIP_THRESHOLD:
                dead.add((x, y))
            elif cell == WHITE and val > _DEAD_STONE_OWNERSHIP_THRESHOLD:
                dead.add((x, y))
    return dead


async def _infer_dead_stones(game: Game, state: GameState) -> set[tuple[int, int]]:
    """Run a fresh KataGo analysis and return dead stones. Returns empty on
    any analysis failure."""
    try:
        await ensure_slot_owner(game, state)
        adapter = await get_adapter(game.id)
        await adapter.start()
        analysis = await adapter.analyze(side=state.to_move, max_visits=200)
    except Exception:
        return set()
    return _dead_stones_from_ownership(state, analysis.ownership)


async def _finalize_game(db: AsyncSession, game: Game, state: GameState) -> None:
    # Ask KataGo for an ownership read, then convert it to a dead-stone set so
    # scoring can reflect obviously-captured groups that both players passed
    # over without physically removing. We use a strong threshold so live
    # groups are never demoted — any false positive would hand opponent points.
    dead_stones = await _infer_dead_stones(game, state)
    result = score_engine(state, dead_stones=dead_stones)
    margin = result.margin
    prefix = "B+" if result.winner == BLACK else "W+"
    game.status = "finished"
    game.winner = "user" if (
        (result.winner == BLACK and game.user_color == "black") or
        (result.winner == WHITE and game.user_color == "white")
    ) else "ai"
    game.result = f"{prefix}{margin:g}"
    game.sgf_cache = build_sgf(state, result=game.result)
    import datetime as _dt
    game.finished_at = _dt.datetime.now(_dt.UTC)


async def _replay_state(db: AsyncSession, game: Game) -> GameState:
    """Rebuild GameState by replaying non-undone moves."""
    state = GameState(board=Board(game.board_size), komi=game.komi)
    if game.handicap > 0:
        state.board = apply_handicap(state.board, game.handicap)
        state.to_move = WHITE
    res = await db.execute(
        select(MoveRow)
        .where(MoveRow.game_id == game.id, MoveRow.is_undone == False)  # noqa: E712
        .order_by(MoveRow.move_number.asc())
    )
    for m in res.scalars().all():
        coord = m.coord if m.coord else "pass"
        state = play(state, Move(color=m.color, coord=coord))  # type: ignore[arg-type]
    return state


async def _replay_state_to(
    db: AsyncSession, game: Game, target_move: int
) -> GameState:
    """Rebuild GameState by replaying non-undone moves up to (and including)
    ``target_move``. ``target_move=0`` returns the initial state — empty
    board, with handicap stones placed if applicable.

    Used by the review/analyze endpoints so the analysis runs against the
    board state *at* the requested move, not whatever is currently cached.
    """
    state = GameState(board=Board(game.board_size), komi=game.komi)
    if game.handicap > 0:
        state.board = apply_handicap(state.board, game.handicap)
        state.to_move = WHITE
    if target_move <= 0:
        return state
    res = await db.execute(
        select(MoveRow)
        .where(MoveRow.game_id == game.id, MoveRow.is_undone == False)  # noqa: E712
        .order_by(MoveRow.move_number.asc())
    )
    for m in res.scalars().all():
        if m.move_number > target_move:
            break
        coord = m.coord if m.coord else "pass"
        state = play(state, Move(color=m.color, coord=coord))  # type: ignore[arg-type]
    return state


async def _reseed_adapter(game: Game, state: GameState) -> None:
    """Reset the shared KataGo adapter so its internal board matches ``state``.

    The adapter is a single process-wide subprocess, so switching between
    games or recovering from a restart can leave its board out of sync with
    the rules engine. Without this step, KataGo may genmove a coord that
    is out of bounds or otherwise illegal in the current game's rules
    state, and we surface it to the user as ``AI_ILLEGAL_MOVE``.
    """
    adapter = await get_adapter(game.id)
    await adapter.start()
    # Always wipe the subprocess board first. set_boardsize (= GTP `boardsize`)
    # is documented to clear, but some KataGo builds leave the previous
    # position untouched when the size matches — which surfaces as
    # "illegal move" during the replay below since the stones from a prior
    # game are still on the board.
    drop_slot_owner(game.id)  # 보드를 지우기 전에 옛 소유자를 폐기 (#108)
    await adapter.clear_board()
    await adapter.set_boardsize(game.board_size)
    await adapter.set_komi(game.komi)
    cfg = rank_to_config(
        game.ai_rank,
        getattr(game, "ai_style", "balanced"),
        getattr(game, "ai_player", None),
    )
    await adapter.set_profile(cfg)
    # Handicap stones first (they're placed directly on the board and are not
    # in move_history).
    if game.handicap > 0:
        for hcoord in HANDICAP_TABLES[game.board_size][game.handicap]:
            await adapter.play(BLACK, hcoord)
    # Then replay the game's move history.
    for mv in state.move_history:
        if mv.coord is None:
            continue  # resign — no board change
        await adapter.play(mv.color, mv.coord)
    set_adapter_owner(game.id)


async def _sync_adapter(
    game: Game,
    state_before_user: GameState,
    new_state: GameState,
    user_move_coord: str,
) -> None:
    """Bring the shared adapter in sync with ``new_state``.

    Fast path: the adapter already owns this game, so we just play the user's
    latest move on top of what's already loaded.

    Slow path: ownership differs (another game interleaved, or the process
    restarted) — wipe and replay the full history. ``new_state.move_history``
    already contains the user's latest move, so the replay covers it.

    Recovery: if the fast path fails because KataGo rejected what the rules
    engine accepted — the slot board drifted from cached owner state — fall
    through to the slow path automatically. The client otherwise sees the
    same rejection on every retry and the game stalls.
    """
    user_color = BLACK if game.user_color == "black" else WHITE
    if adapter_owner(game.id) == game.id:
        adapter = await get_adapter(game.id)
        await adapter.start()
        try:
            await adapter.play(user_color, user_move_coord)
            return
        except ValueError as e:
            log.warning(
                "katago_fast_path_rejected_falling_back_to_reseed",
                game_id=game.id,
                color=user_color,
                coord=user_move_coord,
                error=str(e),
            )
    await _reseed_adapter(game, new_state)


async def ensure_slot_owner(game: Game, state: GameState) -> None:
    """Reseed the shared slot when ``game`` no longer owns it (#109).

    The adapter's internal board can drift from this game's rules state
    (another game interleaved, the subprocess restarted, or an undo just
    reset ownership). Every path that reads the slot board via
    ``adapter.analyze`` calls this first so the result reflects the actual
    position and not ghost stones from a different game.
    """
    if adapter_owner(game.id) != game.id:
        await _reseed_adapter(game, state)


async def hint(
    game: Game, state: GameState, side: str, max_visits: int = 50
) -> list[Any]:
    await ensure_slot_owner(game, state)
    adapter = await get_adapter(game.id)
    await adapter.start()
    analysis = await adapter.analyze(side=side, max_visits=max_visits)
    return analysis.top_moves[:3]


async def analyze_position(game: Game, side: str, max_visits: int = 100) -> Any:
    adapter = await get_adapter(game.id)
    await adapter.start()
    return await adapter.analyze(side=side, max_visits=max_visits)
