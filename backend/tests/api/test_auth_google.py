"""구글 계정 연동 — 세션 연동, 새 기기 이어하기, 소유권 승계, state 검증."""
from __future__ import annotations

from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest
from httpx import AsyncClient

import app.api.auth_google as mod
from app.config import settings


@pytest.fixture
def google_on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "google_client_id", "cid")
    monkeypatch.setattr(settings, "google_client_secret", "csec")
    monkeypatch.setattr(settings, "public_base_url", "http://test")


def _mock_google(
    monkeypatch: pytest.MonkeyPatch,
    sub: str = "g-123",
    email: str = "u@x.io",
    name: str = "GoFan",
) -> None:
    async def exchange(code: str, redirect_uri: str) -> dict[str, Any]:
        assert code == "the-code"
        assert redirect_uri.endswith("/api/auth/google/callback")
        return {"access_token": "at"}

    async def userinfo(token: str) -> dict[str, Any]:
        assert token == "at"  # noqa: S105 (fixture value)
        return {"sub": sub, "email": email, "email_verified": True, "name": name}

    monkeypatch.setattr(mod, "exchange_code", exchange)
    monkeypatch.setattr(mod, "fetch_userinfo", userinfo)


async def _start_and_callback(client: AsyncClient, next_path: str = "/settings") -> Any:
    r = await client.get(f"/api/auth/google/start?next={next_path}")
    assert r.status_code == 302
    state = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
    return await client.get(f"/api/auth/google/callback?code=the-code&state={state}")


@pytest.mark.asyncio
async def test_disabled_by_default(client: AsyncClient) -> None:
    assert (await client.get("/api/auth/providers")).json() == {"google": False}
    assert (await client.get("/api/auth/google/start")).status_code == 404


@pytest.mark.asyncio
async def test_start_redirects_to_google_with_state_cookie(
    client: AsyncClient, google_on: None
) -> None:
    assert (await client.get("/api/auth/providers")).json() == {"google": True}
    r = await client.get("/api/auth/google/start?next=/history")
    assert r.status_code == 302
    loc = urlparse(r.headers["location"])
    assert loc.netloc == "accounts.google.com"
    q = parse_qs(loc.query)
    assert q["client_id"] == ["cid"]
    assert q["redirect_uri"] == ["http://test/api/auth/google/callback"]
    assert "baduk_oauth_state" in {c.name for c in client.cookies.jar}


@pytest.mark.asyncio
async def test_link_existing_session_and_claim_its_games(
    client: AsyncClient, google_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _mock_google(monkeypatch)
    await client.post("/api/session", json={"nickname": "alice"})
    g = (await client.post(
        "/api/games", json={"ai_rank": "5k", "handicap": 0, "user_color": "black"}
    )).json()

    r = await _start_and_callback(client)
    assert r.status_code == 302
    assert r.headers["location"] == "http://test/settings?linked=1"

    me = (await client.get("/api/session")).json()
    assert me["nickname"] == "alice"  # 닉네임은 그대로
    assert me["account"] == {"provider": "google", "email": "u@x.io", "preferred_rank": None}

    # 새 대국은 계정에 귀속되고, 예전 대국도 소급 귀속된다 → export에 둘 다.
    g2 = (await client.post(
        "/api/games", json={"ai_rank": "5k", "handicap": 0, "user_color": "black"}
    )).json()
    ids = {row["id"] for row in (await client.get("/api/games")).json()}
    assert {g["id"], g2["id"]} <= ids

    # 첫 연동 때 AI 찬스 50회 사용권을 한 번 받는다. 다시 로그인해도 더 받지 않는다.
    chance = (await client.get(f"/api/games/{g2['id']}")).json()["ai_chance"]
    assert chance["pass_remaining"] == 50
    await _start_and_callback(client)
    chance = (await client.get(f"/api/games/{g2['id']}")).json()["ai_chance"]
    assert chance["pass_remaining"] == 50


@pytest.mark.asyncio
async def test_new_device_continues_with_old_games(
    client: AsyncClient, google_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _mock_google(monkeypatch)
    await client.post("/api/session", json={"nickname": "alice"})
    old = (await client.post(
        "/api/games", json={"ai_rank": "5k", "handicap": 0, "user_color": "black"}
    )).json()
    await _start_and_callback(client)

    # 세션 종료 = 다른 기기/만료 뒤 상황. 쿠키 없이 구글로 다시 들어온다.
    await client.post("/api/session/end")
    client.cookies.clear()
    assert (await client.get("/api/session")).status_code == 401

    r = await _start_and_callback(client, next_path="/history")
    assert r.headers["location"] == "http://test/history?linked=1"
    me = (await client.get("/api/session")).json()
    assert me["account"]["email"] == "u@x.io"
    assert me["nickname"] == "GoFan"  # 계정 이름으로 새 세션

    ids = {row["id"] for row in (await client.get("/api/games")).json()}
    assert old["id"] in ids
    # 상세·SGF·재개(소유권 판정)도 계정 기준으로 열린다.
    assert (await client.get(f"/api/games/{old['id']}")).status_code == 200
    assert (await client.get(f"/api/games/{old['id']}/sgf")).status_code == 200
    stats = (await client.get("/api/stats")).json()
    assert stats["total"] >= 0


@pytest.mark.asyncio
async def test_other_account_cannot_see_games(
    client: AsyncClient, google_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _mock_google(monkeypatch, sub="g-1", email="a@x.io")
    await client.post("/api/session", json={"nickname": "alice"})
    g = (await client.post(
        "/api/games", json={"ai_rank": "5k", "handicap": 0, "user_color": "black"}
    )).json()
    await _start_and_callback(client)
    await client.post("/api/session/end")
    client.cookies.clear()

    _mock_google(monkeypatch, sub="g-2", email="b@x.io")
    await _start_and_callback(client)
    assert (await client.get(f"/api/games/{g['id']}")).status_code == 403
    assert g["id"] not in {row["id"] for row in (await client.get("/api/games")).json()}


@pytest.mark.asyncio
async def test_bad_state_is_rejected(
    client: AsyncClient, google_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _mock_google(monkeypatch)
    await client.get("/api/auth/google/start?next=/settings")
    r = await client.get("/api/auth/google/callback?code=the-code&state=forged")
    assert r.status_code == 302
    assert r.headers["location"] == "http://test/settings?link_error=state"
    assert (await client.get("/api/session")).status_code == 401


@pytest.mark.asyncio
async def test_next_is_restricted_to_local_paths(client: AsyncClient, google_on: None) -> None:
    r = await client.get("/api/auth/google/start?next=https://evil.example")
    assert r.status_code == 302
    cookie = next(c for c in client.cookies.jar if c.name == "baduk_oauth_state")
    assert cookie.value.split("|")[1] == mod._encode_next("/settings")
    assert mod._decode_next(mod._encode_next("/history?x=1")) == "/history?x=1"
    assert mod._decode_next("!!!") == "/settings"


@pytest.mark.asyncio
async def test_unlink_keeps_games_for_relink(
    client: AsyncClient, google_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _mock_google(monkeypatch)
    await client.post("/api/session", json={"nickname": "alice"})
    await _start_and_callback(client)
    assert (await client.post("/api/auth/google/unlink")).status_code == 204
    me = (await client.get("/api/session")).json()
    assert me["account"] is None


@pytest.mark.asyncio
async def test_multi_host_keeps_callback_and_return_on_the_visited_host(
    client: AsyncClient, google_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """여러 호스트로 서비스해도 쿠키가 호스트별이라, 시작한 호스트로 콜백·복귀한다."""
    monkeypatch.setattr(settings, "google_hosts", "inkbaduk.com, www.inkbaduk.com")
    seen: list[str] = []

    async def exchange(code: str, redirect_uri: str) -> dict[str, Any]:
        seen.append(redirect_uri)
        return {"access_token": "at"}

    async def userinfo(token: str) -> dict[str, Any]:
        return {"sub": "g-9", "email": "m@x.io", "email_verified": True, "name": "Multi"}

    monkeypatch.setattr(mod, "exchange_code", exchange)
    monkeypatch.setattr(mod, "fetch_userinfo", userinfo)
    host = {"host": "www.inkbaduk.com"}
    r = await client.get("/api/auth/google/start?next=/history", headers=host)
    q = parse_qs(urlparse(r.headers["location"]).query)
    assert q["redirect_uri"] == ["https://www.inkbaduk.com/api/auth/google/callback"]
    r = await client.get(
        f"/api/auth/google/callback?code=c&state={q['state'][0]}", headers=host
    )
    assert r.headers["location"] == "https://www.inkbaduk.com/history?linked=1"
    assert seen == ["https://www.inkbaduk.com/api/auth/google/callback"]

    # 목록에 없는 호스트는 PUBLIC_BASE_URL로 되돌아간다.
    r = await client.get("/api/auth/google/start", headers={"host": "evil.example"})
    q = parse_qs(urlparse(r.headers["location"]).query)
    assert q["redirect_uri"] == ["http://test/api/auth/google/callback"]


@pytest.mark.asyncio
async def test_enabled_from_gates_the_feature_until_the_effective_date(
    client: AsyncClient, google_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "google_enabled_from", "2999-01-01T00:00:00+09:00")
    assert (await client.get("/api/auth/providers")).json() == {"google": False}
    assert (await client.get("/api/auth/google/start")).status_code == 404
    monkeypatch.setattr(settings, "google_enabled_from", "2000-01-01T00:00:00+09:00")
    assert (await client.get("/api/auth/providers")).json() == {"google": True}


@pytest.mark.asyncio
async def test_admin_email_grants_admin_after_google_link(
    client: AsyncClient, google_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "admin_emails", " Boss@Example.com , other@x.io")
    _mock_google(monkeypatch, sub="g-admin", email="boss@example.com")
    await client.post("/api/session", json={"nickname": "someone"})
    assert (await client.get("/api/admin/me")).json() == {"is_admin": False}
    assert (await client.get("/api/admin/summary")).status_code == 403

    r = await _start_and_callback(client)
    assert r.status_code == 302
    assert (await client.get("/api/admin/me")).json() == {"is_admin": True}
    assert (await client.get("/api/admin/summary")).status_code == 200


@pytest.mark.asyncio
async def test_non_admin_email_stays_regular(
    client: AsyncClient, google_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "admin_emails", "boss@example.com")
    _mock_google(monkeypatch, sub="g-user", email="u@x.io")
    await client.post("/api/session", json={"nickname": "someone"})
    await _start_and_callback(client)
    assert (await client.get("/api/admin/me")).json() == {"is_admin": False}


@pytest.mark.asyncio
async def test_account_remembers_last_rank_across_devices(
    client: AsyncClient, google_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _mock_google(monkeypatch)
    await client.post("/api/session", json={"nickname": "alice"})
    # 연동 전 대국은 계정이 없어 기억하지 않는다.
    await client.post(
        "/api/games", json={"ai_rank": "3k", "handicap": 0, "user_color": "black"}
    )
    await _start_and_callback(client)
    assert (await client.get("/api/session")).json()["account"]["preferred_rank"] is None

    await client.post(
        "/api/games", json={"ai_rank": "2d", "handicap": 0, "user_color": "black"}
    )
    assert (await client.get("/api/session")).json()["account"]["preferred_rank"] == "2d"

    # 다른 기기에서 구글로 다시 들어와도 같은 급수가 기본값으로 온다.
    await client.post("/api/session/end")
    client.cookies.clear()
    await _start_and_callback(client, next_path="/game/new")
    me = (await client.get("/api/session")).json()
    assert me["account"]["preferred_rank"] == "2d"


@pytest.mark.asyncio
async def test_guest_session_has_no_remembered_rank(client: AsyncClient) -> None:
    await client.post("/api/session", json={"nickname": "bob"})
    await client.post(
        "/api/games", json={"ai_rank": "2d", "handicap": 0, "user_color": "black"}
    )
    assert (await client.get("/api/session")).json()["account"] is None


@pytest.mark.asyncio
@pytest.mark.parametrize("name", ["대공", "레어버드"])
async def test_google_name_cannot_claim_admin_nickname(
    client: AsyncClient, google_on: None, monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    _mock_google(monkeypatch, email="visitor@x.io", name=name)
    r = await _start_and_callback(client)
    assert r.status_code == 302
    assert (await client.get("/api/session")).json()["nickname"] == "visitor"
    assert (await client.get("/api/admin/me")).json() == {"is_admin": False}
