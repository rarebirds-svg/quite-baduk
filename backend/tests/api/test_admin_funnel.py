# 입문 퍼널 — 세션 시작 시 국가·언어 기록, 대국과 session_history 연결, 단계별 집계.
from __future__ import annotations

from datetime import datetime, timedelta

import pytest
from sqlalchemy import select

from app.models import Game, SessionHistory, VisitHit

ADMIN_NICK = "대공"


async def _db():
    from app.db import AsyncSessionLocal

    return AsyncSessionLocal()


@pytest.mark.asyncio
async def test_session_records_locale_and_game_links_history(client):
    r = await client.post(
        "/api/session",
        json={"nickname": "Alice"},
        headers={"accept-language": "en-US,en;q=0.9"},
    )
    assert r.status_code == 201
    r = await client.post(
        "/api/games", json={"ai_rank": "5k", "handicap": 0, "user_color": "black", "board_size": 9}
    )
    assert r.status_code in (200, 201)
    async with await _db() as db:
        hist = (await db.execute(select(SessionHistory))).scalars().one()
        game = (await db.execute(select(Game))).scalars().one()
    assert hist.locale == "en"
    assert game.session_history_id == hist.id


@pytest.mark.asyncio
async def test_locale_cookie_wins_over_accept_language(client):
    client.cookies.set("locale", "en")
    r = await client.post(
        "/api/session", json={"nickname": "Bob"}, headers={"accept-language": "ko-KR"}
    )
    assert r.status_code == 201
    async with await _db() as db:
        hist = (await db.execute(select(SessionHistory))).scalars().one()
    assert hist.locale == "en"


@pytest.mark.asyncio
async def test_funnel_counts_each_stage(client):
    now = datetime.utcnow()
    async with await _db() as db:
        hit = dict(source="direct", device="desktop")
        db.add_all([
            VisitHit(path="/en", country="US", visitor_hash="a", **hit),
            VisitHit(path="/en/faq", country="US", visitor_hash="a", **hit),
            VisitHit(path="/en", country="GB", visitor_hash="b", **hit),
            VisitHit(path="/", country="KR", visitor_hash="c", **hit),
        ])
        h1 = SessionHistory(nickname="a", nickname_key="a", country="US", locale="en",
                            created_at=now - timedelta(days=3),
                            last_active_at=now - timedelta(days=1))
        # 같은 날 다시 활동 — 재방문 아님. 고정 시간차는 UTC 자정을 넘길 수 있어 0시로 둔다.
        h2 = SessionHistory(nickname="b", nickname_key="b", country="GB", locale="en",
                            created_at=now.replace(hour=0, minute=0, second=0, microsecond=0),
                            last_active_at=now)
        h3 = SessionHistory(nickname="c", nickname_key="c", country="KR", locale="ko",
                            created_at=now - timedelta(days=2))
        old = SessionHistory(nickname="d", nickname_key="d", country="US", locale="en",
                             created_at=now - timedelta(days=60))
        db.add_all([h1, h2, h3, old])
        await db.flush()
        common = dict(ai_rank="5k", board_size=9, user_color="black")
        db.add_all([
            # h1: 착수 후 계가까지 — 첫 착수·완주·재방문
            Game(session_history_id=h1.id, move_count=80, status="finished", **common),
            # h2: 첫 수만 두고 이탈
            Game(session_history_id=h2.id, move_count=2, status="active", **common),
            # h3: 대국만 만들고 착수 없음
            Game(session_history_id=h3.id, move_count=0, status="active", **common),
        ])
        await db.commit()

    r = await client.post("/api/session", json={"nickname": ADMIN_NICK})
    assert r.status_code == 201
    r = await client.get("/api/admin/funnel?days=30")
    assert r.status_code == 200
    data = r.json()
    o = data["overall"]
    # 방문자: (US,a) 하루 1명 + (GB,b) + (KR,c) = 3. 세션: h1·h2·h3 + 방금 만든 어드민 = 4.
    assert o["visitors"] == 3
    assert o["sessions"] == 4
    assert o["first_move"] == 2
    assert o["finished"] == 1
    assert o["returned"] == 1
    locales = {row["key"]: row for row in data["by_locale"]}
    assert locales["en"]["visitors"] == 2
    assert locales["en"]["sessions"] == 2
    assert locales["en"]["first_move"] == 2
    assert locales["ko"]["visitors"] == 1
    countries = {row["key"]: row for row in data["by_country"]}
    assert countries["US"]["finished"] == 1
    assert countries["GB"]["first_move"] == 1


@pytest.mark.asyncio
async def test_funnel_forbidden_for_non_admin(client):
    await client.post("/api/session", json={"nickname": "손님"})
    r = await client.get("/api/admin/funnel")
    assert r.status_code == 403
