# 어드민 회원 현황 API — 권한, 이메일 가림, 집계, 세션 만료 뒤 표시를 검증한다.
from __future__ import annotations

import datetime as dt

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.admin_members import mask_email
from app.config import settings
from app.entitlements import now_utc_naive
from app.models import Account, AiChancePass, Game, Session

URL = "/api/admin/members"


def _account(sub: str, email: str | None, joined: dt.datetime) -> Account:
    return Account(
        provider="google", provider_sub=sub, email=email, display_name="실명",
        created_at=joined, last_login_at=joined,
    )


def _game(account_id: int, started: dt.datetime, winner: str | None = None) -> Game:
    return Game(
        account_id=account_id, ai_rank="5k", board_size=19, user_color="black",
        user_nickname="옛닉", winner=winner, started_at=started,
        status="finished" if winner else "active",
    )


async def _seed(db: AsyncSession) -> None:
    now = now_utc_naive()
    old = now - dt.timedelta(days=30)
    alice = _account("a", "alice@x.io", old)
    bob = _account("b", "bob@x.io", now - dt.timedelta(days=1))
    alice.preferred_ai_rank = "3k"
    db.add_all([alice, bob])
    await db.flush()
    db.add_all([
        _game(alice.id, old, "user"),
        _game(alice.id, now - dt.timedelta(days=20), "ai"),
        _game(alice.id, now - dt.timedelta(days=10)),
        AiChancePass(account_id=alice.id, product="welcome_50", granted=50, remaining=42),
        # 만료된 사용권은 잔여·지급에서 빠지고 사용 합계에는 남는다.
        AiChancePass(
            account_id=alice.id, product="pass_10", granted=10, remaining=7, expires_at=old
        ),
        AiChancePass(account_id=bob.id, product="pass_unlimited"),
        Session(
            token="t1", nickname="예전", nickname_key="예전", account_id=bob.id,  # noqa: S106
            last_seen_at=now - dt.timedelta(hours=9),
        ),
        Session(
            token="t2", nickname="밥", nickname_key="밥", account_id=bob.id,  # noqa: S106
            last_seen_at=now - dt.timedelta(hours=1),
        ),
    ])
    await db.commit()


@pytest.mark.asyncio
async def test_requires_admin(client: AsyncClient) -> None:
    assert (await client.get(URL)).status_code == 401
    await client.post("/api/session", json={"nickname": "someone"})
    assert (await client.get(URL)).status_code == 403


@pytest.mark.asyncio
async def test_empty(client: AsyncClient) -> None:
    await client.post("/api/session", json={"nickname": "대공"})
    body = (await client.get(URL)).json()
    assert body["rows"] == []
    assert body["summary"]["total"] == 0
    assert body["summary"]["passes_used"] == 0


@pytest.mark.asyncio
async def test_rows_and_summary(client: AsyncClient, db_session: AsyncSession) -> None:
    await _seed(db_session)
    await client.post("/api/session", json={"nickname": "대공"})
    body = (await client.get(URL)).json()
    bob, alice = body["rows"]  # 최근 연동 순

    assert bob["nickname"] == "밥"  # 가장 최근 세션
    assert bob["session_id"] is not None
    assert bob["last_seen_at"] > bob["joined_at"]  # 로그인보다 늦은 세션 활동
    assert bob["pass_unlimited"] is True
    assert (bob["games"], bob["last_game_at"]) == (0, None)

    # 세션이 모두 지워진 회원은 대국에 남은 닉네임과 대국 시각으로 보인다.
    assert (alice["nickname"], alice["session_id"]) == ("옛닉", None)
    assert alice["last_seen_at"] == alice["last_game_at"]
    assert (alice["games"], alice["wins"], alice["losses"]) == (3, 1, 1)
    assert (alice["pass_remaining"], alice["pass_granted"]) == (42, 50)
    assert alice["pass_unlimited"] is False
    assert alice["preferred_ai_rank"] == "3k"

    assert body["summary"] == {
        "total": 2, "new_recent": 1, "active_recent": 1, "with_games": 1,
        "passes_used": 11, "recent_days": 7,
    }


@pytest.mark.asyncio
async def test_nickname_admin_gets_masked_email_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    await client.post("/api/session", json={"nickname": "대공"})
    r = await client.get(URL)
    assert r.json()["emails_masked"] is True
    assert [m["email"] for m in r.json()["rows"]] == ["bo***@x.io", "al***@x.io"]
    assert "alice@x.io" not in r.text
    assert "실명" not in r.text
    assert r.headers["cache-control"] == "no-store"


@pytest.mark.asyncio
@pytest.mark.parametrize("nickname", ["실명", "Carol"])
async def test_masked_view_hides_nickname_derived_from_google(
    client: AsyncClient, db_session: AsyncSession, nickname: str
) -> None:
    carol = _account("c", "carol@x.io", now_utc_naive())
    db_session.add(carol)
    await db_session.flush()
    db_session.add(
        Session(
            token="t3", nickname=nickname, nickname_key=nickname.lower(),  # noqa: S106
            account_id=carol.id,
        )
    )
    await db_session.commit()
    await client.post("/api/session", json={"nickname": "대공"})
    r = await client.get(URL)
    assert r.json()["rows"][0]["nickname"] is None
    assert nickname not in r.text


@pytest.mark.asyncio
async def test_email_admin_sees_full_email(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "admin_emails", "bob@x.io")
    await _seed(db_session)
    await client.post("/api/session", json={"nickname": "someone"})
    bob_id = await db_session.scalar(select(Account.id).where(Account.provider_sub == "b"))
    sess = await db_session.scalar(select(Session).where(Session.nickname == "someone"))
    assert sess is not None
    sess.account_id = bob_id
    await db_session.commit()
    body = (await client.get(URL)).json()
    assert body["emails_masked"] is False
    assert [m["email"] for m in body["rows"]] == ["bob@x.io", "alice@x.io"]


def test_mask_email_hides_short_local_part() -> None:
    assert mask_email("ab@x.io") == "***@x.io"
    assert mask_email("abc@x.io") == "ab***@x.io"
