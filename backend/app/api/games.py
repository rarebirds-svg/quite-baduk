from __future__ import annotations

import io
import json
import zipfile
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, Query, Response
from fastapi.responses import PlainTextResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rules.engine import build_sgf
from app.deps import CurrentSession, DbSession, is_admin
from app.engine_pool import game_lock, get_cached_state
from app.entitlements import (
    AiChanceLimitReached,
    AiChanceStatus,
    ai_chance_status,
    consume_ai_chance,
)
from app.models import Game, Session
from app.models import Move as MoveRow
from app.ownership import owned_games_clause, owns
from app.rate_limit import rate_limiter
from app.schemas.game import (
    AiChanceInfo,
    CreateGameRequest,
    GameDetail,
    GameSummary,
    HintMove,
    HintResponse,
    MoveEntry,
)
from app.services.game_service import (
    create_game,
    resign_game,
)
from app.services.game_service import (
    hint as hint_service,
)

router = APIRouter(prefix="/api/games", tags=["games"])


async def _fetch_owned_game(db: AsyncSession, game_id: int, sess: Session) -> Game:
    """Fetch a game for mutation (resign / hint / delete). Strict session
    ownership — admins must use their own games if they want to play, not
    hijack someone else's."""
    res = await db.execute(select(Game).where(Game.id == game_id))
    game = res.scalar_one_or_none()
    if game is None:
        raise HTTPException(status_code=404, detail="game_not_found")
    if not owns(game, sess):
        raise HTTPException(status_code=403, detail="forbidden")
    return game


async def _fetch_readable_game(db: AsyncSession, game_id: int, sess: Session) -> Game:
    """Read-only fetch. Owner OR admin can view (for kifu review + SGF)."""
    res = await db.execute(select(Game).where(Game.id == game_id))
    game = res.scalar_one_or_none()
    if game is None:
        raise HTTPException(status_code=404, detail="game_not_found")
    if not owns(game, sess) and not await is_admin(db, sess):
        raise HTTPException(status_code=403, detail="forbidden")
    return game


@router.post("", status_code=201, response_model=GameSummary)
async def create(
    body: CreateGameRequest,
    db: DbSession,
    sess: CurrentSession,
) -> GameSummary:
    # GameError → 400 with {code, detail} body is registered globally in
    # app/errors.py, so we let it propagate.
    game = await create_game(
        db,
        session=sess,
        ai_rank=body.ai_rank,
        ai_style=body.ai_style,
        ai_player=body.ai_player,
        handicap=body.handicap,
        user_color=body.user_color,
        board_size=body.board_size,
        user_rank=body.user_rank,
        time_control=body.time_control,
    )
    return GameSummary.model_validate(game, from_attributes=True)


@router.get("", response_model=list[GameSummary])
async def list_games(
    db: DbSession,
    sess: CurrentSession,
    status_: str | None = None,
    page: int = Query(1, ge=1, le=10000),
) -> list[GameSummary]:
    q = select(Game).where(owned_games_clause(sess)).order_by(Game.started_at.desc())
    if status_:
        q = q.where(Game.status == status_)
    q = q.limit(50).offset((page - 1) * 50)
    res = await db.execute(q)
    return [GameSummary.model_validate(g, from_attributes=True) for g in res.scalars().all()]


@router.get("/export")
async def export_games(
    db: DbSession,
    sess: CurrentSession,
) -> Response:
    """세션의 모든 대국을 SGF + 요약 JSON으로 묶은 zip. 닉네임 세션은 7일 뒤
    사라지므로 사용자가 전적·기보를 스스로 보관할 수단이다.
    `/{game_id}` 보다 먼저 선언해야 'export'가 int 경로로 잡히지 않는다."""
    q = (
        select(Game)
        .where(owned_games_clause(sess))
        .order_by(Game.started_at.asc(), Game.id.asc())
    )
    games = (await db.execute(q)).scalars().all()

    buf = io.BytesIO()
    summary: list[dict[str, object]] = []
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for game in games:
            sgf = game.sgf_cache
            if not sgf:
                state = get_cached_state(game.id)
                if state is None:
                    from app.services.game_service import _replay_state as replay
                    state = await replay(db, game)
                sgf = build_sgf(state, result=game.result or "")
            day = game.started_at.strftime("%Y%m%d") if game.started_at else "unknown"
            name = f"{day}_game{game.id}_{game.board_size}x{game.board_size}_{game.ai_rank}.sgf"
            zf.writestr(name, sgf)
            summary.append(
                {**GameSummary.model_validate(game, from_attributes=True).model_dump(), "sgf": name}
            )
        zf.writestr(
            "games.json",
            json.dumps(summary, ensure_ascii=False, indent=2, default=str),
        )

    stamp = datetime.now(UTC).strftime("%Y%m%d")
    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="inkbaduk_games_{stamp}.zip"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/{game_id}", response_model=GameDetail)
async def get_game(
    game_id: int,
    db: DbSession,
    sess: CurrentSession,
) -> GameDetail:
    game = await _fetch_readable_game(db, game_id, sess)
    res = await db.execute(
        select(MoveRow).where(MoveRow.game_id == game.id).order_by(MoveRow.move_number.asc())
    )
    moves = [
        MoveEntry(
            move_number=m.move_number,
            color=m.color,
            coord=m.coord,
            captures=m.captures,
            is_undone=m.is_undone,
        )
        for m in res.scalars().all()
    ]
    base = GameSummary.model_validate(game, from_attributes=True)
    chance = estimate = None
    if owns(game, sess):
        chance = chance_info(await ai_chance_status(db, sess, game))
        estimate = chance_info(await ai_chance_status(db, sess, game, "estimate"))
    return GameDetail(
        **base.model_dump(), moves=moves, ai_chance=chance, estimate_chance=estimate
    )


def chance_info(st: AiChanceStatus) -> AiChanceInfo:
    return AiChanceInfo(
        unlimited=st.unlimited,
        free_per_game=st.free_per_game,
        free_remaining=st.free_remaining,
        pass_remaining=st.pass_remaining,
        remaining=st.remaining,
    )


@router.delete("/{game_id}", status_code=204)
async def delete_game(
    game_id: int,
    db: DbSession,
    sess: CurrentSession,
) -> Response:
    game = await _fetch_owned_game(db, game_id, sess)
    await db.delete(game)
    await db.commit()
    return Response(status_code=204)


@router.post("/{game_id}/resign", response_model=GameSummary)
async def resign(
    game_id: int,
    db: DbSession,
    sess: CurrentSession,
) -> GameSummary:
    game = await _fetch_owned_game(db, game_id, sess)
    # GameError → 400 with {code, detail} body is registered globally.
    await resign_game(db, game=game, session=sess)
    return GameSummary.model_validate(game, from_attributes=True)


@router.get("/{game_id}/sgf", response_class=PlainTextResponse)
async def download_sgf(
    game_id: int,
    db: DbSession,
    sess: CurrentSession,
) -> str:
    game = await _fetch_readable_game(db, game_id, sess)
    if game.sgf_cache:
        return game.sgf_cache
    state = get_cached_state(game.id)
    if state is None:
        from app.services.game_service import _replay_state as replay
        state = await replay(db, game)
    return build_sgf(state, result=game.result or "")


@router.post("/{game_id}/hint", response_model=HintResponse)
async def hint_endpoint(
    game_id: int,
    db: DbSession,
    sess: CurrentSession,
) -> HintResponse:
    # KataGo eval is expensive (~1–5s per call). Cap at 30/min per session.
    if not await rate_limiter.check(
        f"hint:{sess.id}", max_hits=30, window_sec=60
    ):
        raise HTTPException(status_code=429, detail="rate_limited")
    game = await _fetch_owned_game(db, game_id, sess)
    async with game_lock(game.id):
        # 락을 잡기 전에 읽은 값은 동시 요청과 겹칠 수 있으므로 다시 읽는다.
        await db.refresh(game, ["hint_count"])
        # AI 찬스 한도는 손님·로그인 사용자 모두 서버에서 센다(어드민 무제한).
        # 남은 횟수가 없으면 비싼 추천 수 계산 전에 막고, 차감은 계산이 성공한 뒤에 한다.
        if (await ai_chance_status(db, sess, game)).remaining == 0:
            raise HTTPException(status_code=403, detail="ai_chance_limit_reached")
        state = get_cached_state(game.id)
        if state is None:
            from app.services.game_service import _replay_state
            state = await _replay_state(db, game)
        moves = await hint_service(game, state, side=state.to_move)
        try:
            await consume_ai_chance(db, sess, game)
        except AiChanceLimitReached:
            # 다른 대국이 같은 계정의 마지막 사용권을 먼저 쓴 드문 경우.
            raise HTTPException(status_code=403, detail="ai_chance_limit_reached") from None
        await db.commit()
        status = await ai_chance_status(db, sess, game)
    return HintResponse(
        hints=[HintMove(move=m.move, winrate=m.winrate, visits=m.visits) for m in moves],
        ai_chance=chance_info(status),
    )
