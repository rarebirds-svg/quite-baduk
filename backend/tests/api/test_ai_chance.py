"""AI 찬스(힌트) 한도 — 대국당 무료 횟수, 계정 사용권 차감, 어드민 무제한, 분석 우회 차단."""
from __future__ import annotations

import datetime as dt

import pytest
from httpx import AsyncClient
from sqlalchemy import select, update

from app.config import settings
from app.entitlements import PASS_PRODUCTS, grant_pass
from app.models import Account, AiChancePass, Session


async def _start(client: AsyncClient, nickname: str) -> int:
    r = await client.post("/api/session", json={"nickname": nickname})
    assert r.status_code == 201, r.text
    g = await client.post(
        "/api/games",
        json={"ai_rank": "5k", "handicap": 0, "user_color": "black", "board_size": 9},
    )
    assert g.status_code == 201, g.text
    return int(g.json()["id"])


async def _link_account(client: AsyncClient) -> int:
    """현재 세션을 테스트 계정에 연동하고 계정 id를 돌려준다."""
    from app import db as db_module

    token = client.cookies.get("baduk_session")
    async with db_module.AsyncSessionLocal() as db:
        acc = Account(provider="google", provider_sub=f"sub-{token}", email=None)
        db.add(acc)
        await db.flush()
        await db.execute(
            update(Session).where(Session.token == token).values(account_id=acc.id)
        )
        await db.commit()
        return acc.id


async def _grant(account_id: int, product: str, **kw: object) -> None:
    from app import db as db_module

    async with db_module.AsyncSessionLocal() as db:
        await grant_pass(db, account_id, product, **kw)  # type: ignore[arg-type]  # 테스트 편의
        await db.commit()


async def _remaining(gid: int) -> int:
    from app import db as db_module

    async with db_module.AsyncSessionLocal() as db:
        rows = (await db.execute(select(AiChancePass.remaining))).scalars().all()
    return sum(r or 0 for r in rows)


@pytest.mark.asyncio
async def test_guest_gets_free_chances_per_game_then_blocked(client: AsyncClient) -> None:
    gid = await _start(client, "chance_guest")
    free = settings.ai_chance_free_per_game
    assert free == 3
    detail = (await client.get(f"/api/games/{gid}")).json()
    assert detail["ai_chance"]["remaining"] == free
    for i in range(free):
        r = await client.post(f"/api/games/{gid}/hint")
        assert r.status_code == 200, r.text
        assert r.json()["ai_chance"]["remaining"] == free - i - 1
    r = await client.post(f"/api/games/{gid}/hint")
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "ai_chance_limit_reached"
    detail = (await client.get(f"/api/games/{gid}")).json()
    assert detail["hint_count"] == free
    assert detail["ai_chance"]["remaining"] == 0

    # 새 대국은 다시 무료 횟수를 받는다.
    g2 = await client.post(
        "/api/games",
        json={"ai_rank": "5k", "handicap": 0, "user_color": "black", "board_size": 9},
    )
    assert (await client.post(f"/api/games/{g2.json()['id']}/hint")).status_code == 200


@pytest.mark.asyncio
async def test_admin_is_unlimited(client: AsyncClient) -> None:
    gid = await _start(client, "대공")
    for _ in range(settings.ai_chance_free_per_game + 2):
        r = await client.post(f"/api/games/{gid}/hint")
        assert r.status_code == 200, r.text
    assert r.json()["ai_chance"]["unlimited"] is True
    assert r.json()["ai_chance"]["remaining"] is None


@pytest.mark.asyncio
async def test_count_pass_is_used_after_free_chances(client: AsyncClient) -> None:
    gid = await _start(client, "chance_pass")
    acc = await _link_account(client)
    await _grant(acc, "pass_5")
    free = settings.ai_chance_free_per_game
    assert (await client.get(f"/api/games/{gid}")).json()["ai_chance"]["remaining"] == free + 5
    for _ in range(free):
        assert (await client.post(f"/api/games/{gid}/hint")).status_code == 200
    assert await _remaining(gid) == 5  # 무료 횟수는 사용권을 건드리지 않는다
    for i in range(5):
        r = await client.post(f"/api/games/{gid}/hint")
        assert r.status_code == 200, r.text
        assert r.json()["ai_chance"]["pass_remaining"] == 4 - i
    assert await _remaining(gid) == 0
    assert (await client.post(f"/api/games/{gid}/hint")).status_code == 403


@pytest.mark.asyncio
async def test_unlimited_pass_does_not_deduct(client: AsyncClient) -> None:
    gid = await _start(client, "chance_unlim")
    acc = await _link_account(client)
    await _grant(acc, "pass_unlimited")
    await _grant(acc, "pass_10")
    for _ in range(settings.ai_chance_free_per_game + 3):
        r = await client.post(f"/api/games/{gid}/hint")
        assert r.status_code == 200, r.text
    assert r.json()["ai_chance"]["unlimited"] is True
    assert await _remaining(gid) == 10


@pytest.mark.asyncio
async def test_expired_pass_is_ignored(client: AsyncClient) -> None:
    from app import db as db_module

    gid = await _start(client, "chance_expired")
    acc = await _link_account(client)
    await _grant(acc, "pass_10")
    async with db_module.AsyncSessionLocal() as db:
        past = dt.datetime.now(dt.UTC).replace(tzinfo=None) - dt.timedelta(days=1)
        await db.execute(update(AiChancePass).values(expires_at=past))
        await db.commit()
    info = (await client.get(f"/api/games/{gid}")).json()["ai_chance"]
    assert info["pass_remaining"] == 0


@pytest.mark.asyncio
async def test_grant_pass_rejects_duplicate_order(client: AsyncClient) -> None:
    from sqlalchemy.exc import IntegrityError

    await _start(client, "chance_order")
    acc = await _link_account(client)
    await _grant(acc, "pass_30", order_ref="order-1")
    with pytest.raises(IntegrityError):
        await _grant(acc, "pass_30", order_ref="order-1")


def test_pass_catalog() -> None:
    assert {k: p.count for k, p in PASS_PRODUCTS.items()} == {
        "pass_5": 5,
        "pass_10": 10,
        "pass_30": 30,
        "pass_100": 100,
        "pass_unlimited": None,
        "welcome_50": 50,
        "estimate_pass_5": 5,
        "estimate_pass_10": 10,
        "estimate_pass_30": 30,
        "estimate_pass_100": 100,
        "estimate_pass_unlimited": None,
        "estimate_welcome_50": 50,
    }
    assert PASS_PRODUCTS["welcome_50"].sellable is False
    assert PASS_PRODUCTS["estimate_welcome_50"].sellable is False
    assert {p.kind for k, p in PASS_PRODUCTS.items() if k.startswith("estimate_")} == {
        "estimate"
    }
    assert {p.kind for k, p in PASS_PRODUCTS.items() if not k.startswith("estimate_")} == {
        "hint"
    }


@pytest.mark.asyncio
async def test_analyze_current_position_blocked_during_game(client: AsyncClient) -> None:
    gid = await _start(client, "chance_analyze")
    r = await client.post(f"/api/games/{gid}/analyze?moveNum=0")
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "analysis_locked_during_game"
    assert (await client.post(f"/api/games/{gid}/resign")).status_code == 200
    assert (await client.post(f"/api/games/{gid}/analyze?moveNum=0")).status_code == 200


@pytest.mark.asyncio
async def test_admin_may_analyze_during_game(client: AsyncClient) -> None:
    gid = await _start(client, "레어버드")
    assert (await client.post(f"/api/games/{gid}/analyze?moveNum=0")).status_code == 200


@pytest.mark.asyncio
async def test_pass_bought_after_limit_works_in_same_game(client: AsyncClient) -> None:
    """무료 3회를 다 써서 막힌 뒤 사용권을 사면, 같은 대국에서도 대국당 제한과 무관하게 쓴다."""
    gid = await _start(client, "chance_buy_later")
    acc = await _link_account(client)
    for _ in range(settings.ai_chance_free_per_game):
        assert (await client.post(f"/api/games/{gid}/hint")).status_code == 200
    assert (await client.post(f"/api/games/{gid}/hint")).status_code == 403
    await _grant(acc, "pass_10")
    assert (await client.get(f"/api/games/{gid}")).json()["ai_chance"]["remaining"] == 10
    for i in range(10):
        r = await client.post(f"/api/games/{gid}/hint")
        assert r.status_code == 200, r.text
        assert r.json()["ai_chance"]["remaining"] == 9 - i
    assert (await client.post(f"/api/games/{gid}/hint")).status_code == 403


@pytest.mark.asyncio
async def test_welcome_pass_is_granted_once_per_account(client: AsyncClient) -> None:
    from app import db as db_module
    from app.entitlements import grant_welcome_pass

    await _start(client, "chance_welcome")
    acc = await _link_account(client)
    async with db_module.AsyncSessionLocal() as db:
        assert await grant_welcome_pass(db, acc) is True
        assert await grant_welcome_pass(db, acc) is False
        await db.commit()
    async with db_module.AsyncSessionLocal() as db:
        rows = (await db.execute(select(AiChancePass))).scalars().all()
    assert [(r.product, r.kind, r.remaining, r.order_ref) for r in rows] == [
        ("welcome_50", "hint", 50, f"welcome:{acc}"),
        ("estimate_welcome_50", "estimate", 50, f"estimate_welcome:{acc}"),
    ]


@pytest.mark.asyncio
async def test_wallet_shows_pass_balance(client: AsyncClient) -> None:
    await _start(client, "chance_wallet")
    w = (await client.get("/api/ai-chance")).json()
    assert w["linked"] is False and w["pass_remaining"] == 0 and w["passes"] == []
    assert w["free_per_game"] == settings.ai_chance_free_per_game
    acc = await _link_account(client)
    await _grant(acc, "pass_10")
    await _grant(acc, "pass_unlimited")
    w = (await client.get("/api/ai-chance")).json()
    assert w["linked"] is True and w["unlimited"] is True and w["pass_remaining"] == 10
    assert [p["product"] for p in w["passes"]] == ["pass_10", "pass_unlimited"]
    # 형세 판단 사용권은 따로 센다.
    assert w["estimate_unlimited"] is False and w["estimate_pass_remaining"] == 0
    await _grant(acc, "estimate_pass_5")
    w = (await client.get("/api/ai-chance")).json()
    assert w["pass_remaining"] == 10 and w["estimate_pass_remaining"] == 5
    assert w["estimate_free_per_game"] == settings.estimate_free_per_game


@pytest.mark.asyncio
async def test_wallet_requires_session(client: AsyncClient) -> None:
    assert (await client.get("/api/ai-chance")).status_code == 401
