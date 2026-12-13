# 관리자 관전 형세판단 — 대국자에게 흔적이 남지 않는 읽기 전용 분석
"""관리자 전용: 관전 중인 대국의 한 국면 형세판단.

대국자가 알 수 없어야 하므로(2026-12-13 운영 결정):

* 대국용 KataGo 슬롯·대국 락·국면 캐시를 쓰지 않고 :mod:`app.admin_analysis`의
  전용 엔진만 쓴다 — 대국자 AI 응수 순서·속도에 끼어들지 않는다.
* DB에 아무것도 쓰지 않는다(``AnalysisCache``·대국·수순 모두 그대로).
* 관전자 하트비트와도 무관하다 — 관리자는 원래 관전자 목록에서 빠진다.
* WS로 대국자에게 아무 메시지도 보내지 않는다.

관전 공개 범위와 같은 대국만 허용한다(관전 화면에서 보이는 대국만).
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select

from app import admin_analysis
from app.api.spectate import _spectatable_clause
from app.core.katago.strength import rank_to_config
from app.core.rules.board import WHITE, Board
from app.core.rules.engine import GameState, IllegalMoveError, Move, play
from app.core.rules.handicap import HANDICAP_TABLES, apply_handicap
from app.deps import AdminSession, DbSession
from app.models import Game
from app.models import Move as MoveRow
from app.rate_limit import rate_limiter

router = APIRouter(prefix="/api/admin/spectate", tags=["admin"])


class EstimateIn(BaseModel):
    # 관전 화면의 수순 인덱스와 같은 뜻: 수순 목록(무르기 표시 포함)의 앞 ``upto``개를 둔 국면.
    upto: int = Field(ge=0, le=2000)


class EstimateOut(BaseModel):
    upto: int
    winrate_black: float
    score_lead_black: float
    ownership: list[float]


@router.post("/{game_id}/estimate", response_model=EstimateOut)
async def admin_spectate_estimate(
    game_id: int,
    body: EstimateIn,
    db: DbSession,
    sess: AdminSession,
) -> EstimateOut:
    if not await rate_limiter.check(
        f"admin_spectate_estimate:{sess.id}", max_hits=60, window_sec=60
    ):
        raise HTTPException(status_code=429, detail="rate_limited")

    game = (
        await db.execute(select(Game).where(Game.id == game_id, _spectatable_clause()))
    ).scalar_one_or_none()
    if game is None:
        raise HTTPException(status_code=404, detail="game_not_found")

    rows = (
        await db.execute(
            select(MoveRow)
            .where(MoveRow.game_id == game.id)
            .order_by(MoveRow.move_number.asc())
        )
    ).scalars().all()

    state = GameState(board=Board(game.board_size), komi=game.komi)
    handicap_stones: list[str] = []
    if game.handicap > 0:
        state.board = apply_handicap(state.board, game.handicap)
        state.to_move = WHITE
        handicap_stones = list(HANDICAP_TABLES[game.board_size][game.handicap])

    plays: list[tuple[str, str]] = []
    try:
        for m in rows[: body.upto]:
            if m.is_undone or m.coord == "resign":
                continue
            coord = m.coord or "pass"
            state = play(state, Move(color=m.color, coord=coord))  # type: ignore[arg-type]  # color는 DB에서 'B'|'W'
            plays.append((m.color, coord))
    except IllegalMoveError as e:
        raise HTTPException(status_code=422, detail="replay_failed") from e

    signature = (
        f"{game.board_size}:{game.komi}:{game.handicap}:"
        + ",".join(f"{c}{x}" for c, x in plays)
    )
    try:
        result = await admin_analysis.estimate(
            game_id=game.id,
            signature=signature,
            board_size=game.board_size,
            komi=game.komi,
            handicap_stones=handicap_stones,
            plays=plays,
            state=state,
            profile=rank_to_config(game.ai_rank, game.ai_style, game.ai_player),
        )
    except Exception as e:
        raise HTTPException(status_code=503, detail="analysis_failed") from e

    return EstimateOut(
        upto=body.upto,
        winrate_black=result.winrate_black,
        score_lead_black=result.score_lead_black,
        ownership=list(result.ownership),
    )
