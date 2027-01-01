# AI 자동 기권이 수순·집 차이 하한을 지키는지 검증한다.
"""AI auto-resign must respect the score margin, not just winrate.

The winrate guards (shallow 0.3% → deep 0.1% → 7-turn streak) can all fire
in a close endgame: being 2.5 points behind with no aji left really is a
sub-0.1% position. Resigning there is wrong — humans play those out, and
the user can still misplay the endgame.

These tests pin the fourth guard: the deep read's score lead against the
AI must be at least ``_resign_policy().min_margin`` points before a losing ply is
allowed to count toward the resign streak.
"""
from __future__ import annotations

import secrets

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.katago.analysis import AnalysisResult
from app.core.katago.mock import MockKataGoAdapter
from app.engine_pool import set_adapter
from app.models import Game, Session
from app.services.game_service import _resign_policy, create_game, place_move

# 사용자가 두는 좌표. 목 어댑터는 스캔 순서상 위쪽 줄부터 집으므로
# 아래 두 줄만 쓰면 AI 착점과 겹치지 않는다.
_USER_COORDS = ["A1", "B1", "C1", "D1", "E1", "F1", "G1", "H1", "J1", "A2",
                "B2", "C2", "D2", "E2", "F2", "G2", "H2"]


class _LostButCloseAdapter(MockKataGoAdapter):
    """analyze()의 승률·집 차이를 고정해 자동 기권 경로를 결정적으로 만든다."""

    def __init__(self, *, score_lead: float) -> None:
        super().__init__()
        self._forced_score_lead = score_lead

    async def analyze(
        self, *, side: str = "B", max_visits: int = 100
    ) -> AnalysisResult:
        result = await super().analyze(side=side, max_visits=max_visits)
        # analyze()는 side(=수를 둘 차례인 사용자) 관점이다.
        # 승률 1.0 = 사용자 완승 = AI 승률 0%.
        result.winrate = 1.0
        result.score_lead = self._forced_score_lead
        return result


async def _make_session(db: AsyncSession, *, nickname: str) -> Session:
    s = Session(
        token=secrets.token_urlsafe(8),
        nickname=nickname,
        nickname_key=nickname,
    )
    db.add(s)
    await db.commit()
    await db.refresh(s)
    return s


async def _game_past_min_moves(
    db: AsyncSession, *, nickname: str
) -> tuple[Session, object]:
    """최소 수순 게이트(9로반 33수)를 넘긴 대국을 만든다."""
    set_adapter(MockKataGoAdapter())
    s = await _make_session(db, nickname=nickname)
    game = await create_game(
        db,
        session=s,
        ai_rank="5k",
        handicap=0,
        user_color="black",
        board_size=9,
    )
    for coord in _USER_COORDS:
        await place_move(db, game=game, session=s, coord=coord)
    return s, game


@pytest.mark.asyncio
async def test_close_game_does_not_resign_despite_zero_winrate(
    db_session: AsyncSession,
) -> None:
    """2집차 역전 불가 국면이어도 기권하지 않는다 — 끝내기는 두게 둔다."""
    s, game = await _game_past_min_moves(db_session, nickname="closemargin")
    game.loss_streak = 6  # 다음 한 턴이 확정되면 임계(7)에 닿는 상태
    await db_session.commit()

    set_adapter(_LostButCloseAdapter(score_lead=2.0))
    await place_move(db_session, game=game, session=s, coord="A3")

    assert game.status == "active", "2집차에서 기권하면 안 된다"
    # 집 차이 게이트에서 걸렸으므로 연속 카운트도 초기화된다.
    assert (game.loss_streak or 0) == 0


@pytest.mark.asyncio
async def test_loss_streak_accumulates_and_persists_across_rounds(
    db_engine, db_session: AsyncSession
) -> None:
    """연속 열세 턴마다 loss_streak이 1씩 쌓이고 그 라운드에 DB에 남는다.

    회귀 방지(#81 후속): place_move가 락 안에서 game을 refresh하는데,
    streak 증가가 라운드의 배치 커밋 뒤 미커밋 상태로 남으면 다음 라운드의
    refresh가 이를 폐기해 streak이 영원히 1에 고정된다 — 자동 기권 불능.
    DB 확인은 반드시 별도 세션으로 한다 — 같은 세션의 select는 autoflush로
    pending 증가를 흘려보내 회귀를 가린다.
    """
    s, game = await _game_past_min_moves(db_session, nickname="streakacc")

    set_adapter(_LostButCloseAdapter(score_lead=30.0))
    factory = async_sessionmaker(db_engine, expire_on_commit=False, class_=AsyncSession)
    for expected, coord in enumerate(["A3", "B3", "C3"], start=1):
        await place_move(db_session, game=game, session=s, coord=coord)
        assert (game.loss_streak or 0) == expected
        async with factory() as db_check:
            persisted = (
                await db_check.execute(
                    select(Game.loss_streak).where(Game.id == game.id)
                )
            ).scalar_one()
        assert persisted == expected, "streak 증가는 그 라운드에 커밋돼야 한다"


@pytest.mark.asyncio
async def test_hopeless_game_still_resigns(
    db_session: AsyncSession,
) -> None:
    """30집차 완패 국면은 기존대로 기권한다 — 게이트가 정상 경로를 막지 않는다."""
    s, game = await _game_past_min_moves(db_session, nickname="widemargin")
    game.loss_streak = 6
    await db_session.commit()

    set_adapter(_LostButCloseAdapter(score_lead=30.0))
    await place_move(db_session, game=game, session=s, coord="A3")

    assert game.status == "resigned"
    assert game.winner == "user"
    assert game.result == "B+R"


@pytest.mark.asyncio
async def test_early_game_does_not_resign_however_far_behind(
    db_session: AsyncSession,
) -> None:
    """수순이 얕으면 크게 져도 기권하지 않고, 쌓인 연속 카운트도 지운다."""
    set_adapter(MockKataGoAdapter())
    s = await _make_session(db_session, nickname="tooearly")
    game = await create_game(
        db_session,
        session=s,
        ai_rank="5k",
        handicap=0,
        user_color="black",
        board_size=9,
    )
    for coord in _USER_COORDS[:12]:  # 24수 — 예전 기준(20수)은 넘긴 상태
        await place_move(db_session, game=game, session=s, coord=coord)
    game.loss_streak = 6
    await db_session.commit()

    set_adapter(_LostButCloseAdapter(score_lead=30.0))
    await place_move(db_session, game=game, session=s, coord=_USER_COORDS[12])

    assert game.status == "active"
    assert (game.loss_streak or 0) == 0


def test_resign_policy_excludes_reported_games() -> None:
    """19줄에서 105수·34집차, 50수·35집차에 기권한 실제 대국을 막는다."""
    policy = _resign_policy(19, 0)
    assert policy.min_moves == 145
    assert policy.min_margin == 40.0
    assert _resign_policy(9, 0).min_moves == 33
    # 접바둑은 호선보다 일찍 던지지 않는다.
    assert _resign_policy(19, 2).min_moves == 145
    assert _resign_policy(19, 9).min_moves == 173
