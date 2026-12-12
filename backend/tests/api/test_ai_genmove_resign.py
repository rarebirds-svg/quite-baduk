# KataGo가 genmove로 직접 기권한 대국이 종료 시각과 SGF 캐시를 남기는지 검증한다.
"""#139 — genmove가 ``resign``을 돌려준 경로도 다른 종료 경로처럼
``finished_at``·``sgf_cache``를 기록해야 한다."""
from __future__ import annotations

import secrets

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.katago.mock import MockKataGoAdapter
from app.engine_pool import set_adapter
from app.models import Game, Session
from app.services.game_service import create_game, place_move


class _ResigningAdapter(MockKataGoAdapter):
    """genmove에 항상 기권으로 답한다."""

    async def genmove(self, color: str) -> str:
        return "resign"


@pytest.mark.asyncio
async def test_genmove_resign_records_finished_at_and_sgf_cache(
    db_engine, db_session: AsyncSession
) -> None:
    set_adapter(MockKataGoAdapter())
    s = Session(
        token=secrets.token_urlsafe(8),
        nickname="genmoveresign",
        nickname_key="genmoveresign",
    )
    db_session.add(s)
    await db_session.commit()
    await db_session.refresh(s)
    game = await create_game(
        db_session,
        session=s,
        ai_rank="5k",
        handicap=0,
        user_color="black",
        board_size=9,
    )

    set_adapter(_ResigningAdapter())
    await place_move(db_session, game=game, session=s, coord="E5")

    assert game.status == "resigned"
    assert game.result == "B+R"

    # 별도 세션으로 확인한다 — 커밋된 값만 본다.
    async with async_sessionmaker(db_engine, expire_on_commit=False)() as other:
        row = (await other.execute(select(Game).where(Game.id == game.id))).scalar_one()
        assert row.finished_at is not None
        assert row.sgf_cache is not None
        assert "RE[B+R]" in row.sgf_cache
