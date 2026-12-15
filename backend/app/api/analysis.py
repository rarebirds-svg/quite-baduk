from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.katago.strength import rank_to_config
from app.core.rules.board import BLACK
from app.core.rules.handicap import HANDICAP_TABLES
from app.deps import CurrentSession, DbSession, is_admin
from app.engine_pool import drop_slot_owner, get_adapter
from app.models import AnalysisCache, Game, Session
from app.ownership import owns
from app.rate_limit import rate_limiter
from app.schemas.game import AnalysisResponse, HintMove

router = APIRouter(prefix="/api/games", tags=["analysis"])


async def _fetch_owned(db: AsyncSession, game_id: int, sess: Session) -> Game:
    res = await db.execute(select(Game).where(Game.id == game_id))
    g = res.scalar_one_or_none()
    if g is None:
        raise HTTPException(status_code=404, detail="game_not_found")
    if not owns(g, sess):
        raise HTTPException(status_code=403, detail="forbidden")
    return g


@router.post("/{game_id}/analyze", response_model=AnalysisResponse)
async def analyze_game(
    game_id: int,
    db: DbSession,
    sess: CurrentSession,
    moveNum: int = Query(..., ge=0, le=2000),
) -> AnalysisResponse:
    # Cap at 60/min per session (analyze is cached per move, but a malicious
    # client could flood with random moveNum values to bypass the cache).
    if not await rate_limiter.check(
        f"analyze:{sess.id}", max_hits=60, window_sec=60
    ):
        raise HTTPException(status_code=429, detail="rate_limited")
    game = await _fetch_owned(db, game_id, sess)
    # 진행 중인 대국의 현재 국면 분석은 곧 AI 찬스(추천 수)와 같다. 한도를 이 경로로
    # 우회하지 못하도록, 어드민이 아니면 지난 수까지만 분석해 준다.
    if (
        game.status == "active"
        and moveNum >= game.move_count
        and not await is_admin(db, sess)
    ):
        raise HTTPException(status_code=403, detail="analysis_locked_during_game")

    res = await db.execute(
        select(AnalysisCache)
        .where(AnalysisCache.game_id == game.id, AnalysisCache.move_number == moveNum)
    )
    cached = res.scalar_one_or_none()
    if cached is not None:
        data = json.loads(cached.payload)
        return AnalysisResponse(
            winrate=data["winrate"],
            top_moves=[HintMove(**hm) for hm in data["top_moves"]],
            ownership=data.get("ownership", []),
        )

    # Replay the rules state up to the requested move so the analysis
    # reflects the board *at moveNum*, not whatever the shared adapter
    # happens to be holding. The adapter is process-wide and may be
    # mid-way through another game, an undo, or the latest move of this
    # one — without reseeding, every "review at move N" call would
    # surface the same late-game position.
    from app.services.game_service import _replay_state_to

    state = await _replay_state_to(db, game, moveNum)
    adapter = await get_adapter(game.id)
    await adapter.start()
    # The replay below leaves the adapter on a historical position, not the
    # latest one, so the slot must have no owner afterwards — the next
    # place_move then fully reseeds instead of taking the fast path. Drop it
    # before the first mutation so a mid-replay failure can't leave a stale
    # owner behind either (#108).
    drop_slot_owner(game.id)
    await adapter.clear_board()
    await adapter.set_boardsize(game.board_size)
    await adapter.set_komi(game.komi)
    cfg = rank_to_config(
        game.ai_rank,
        getattr(game, "ai_style", "balanced"),
        getattr(game, "ai_player", None),
    )
    await adapter.set_profile(cfg)
    if game.handicap > 0:
        for hcoord in HANDICAP_TABLES[game.board_size][game.handicap]:
            await adapter.play(BLACK, hcoord)
    for mv in state.move_history:
        if mv.coord is None:
            continue  # resign — no board change
        await adapter.play(mv.color, mv.coord)
    result = await adapter.analyze(side=state.to_move, max_visits=100)

    response = AnalysisResponse(
        winrate=result.winrate,
        top_moves=[
            HintMove(move=m.move, winrate=m.winrate, visits=m.visits)
            for m in result.top_moves
        ],
        ownership=result.ownership,
    )

    cache = AnalysisCache(
        game_id=game.id,
        move_number=moveNum,
        payload=json.dumps(response.model_dump()),
    )
    db.add(cache)
    try:
        await db.commit()
    except IntegrityError:
        # A concurrent request for the same move stored its row first (#150).
        # Our result is equally valid — keep theirs cached and return ours.
        await db.rollback()
    return response
