"""예상 형세 횟수 제한 — 대국당 무료 3회, 넘으면 형세 판단 사용권 차감(AI 찬스와 별개)."""
from __future__ import annotations

import asyncio
from typing import Any

import pytest
from sqlalchemy import select, update
from starlette.testclient import TestClient

from app.config import settings
from tests.api.test_ws_flow import _wire_test_app


def _new_game(tc: TestClient, nickname: str) -> tuple[str, int]:
    r = tc.post("/api/session", json={"nickname": nickname})
    assert r.status_code == 201
    cookie = r.cookies.get("baduk_session")
    assert cookie is not None
    r = tc.post(
        "/api/games",
        json={"board_size": 9, "handicap": 0, "ai_rank": "5k", "user_color": "black"},
        cookies={"baduk_session": cookie},
    )
    assert r.status_code == 201, r.text
    return cookie, int(r.json()["id"])


def _estimate(ws: Any) -> dict[str, Any]:
    ws.send_json({"type": "estimate_request"})
    for _ in range(6):
        m: dict[str, Any] = ws.receive_json()
        if m["type"] in ("estimate_result", "error"):
            return m
    raise AssertionError("no estimate reply")


def _link_and_grant(cookie: str, *products: str) -> int:
    from app import db as db_module
    from app.entitlements import grant_pass
    from app.models import Account, Session

    async def run() -> int:
        async with db_module.AsyncSessionLocal() as db:
            acc = Account(provider="google", provider_sub=f"sub-{cookie}", email=None)
            db.add(acc)
            await db.flush()
            await db.execute(
                update(Session).where(Session.token == cookie).values(account_id=acc.id)
            )
            for p in products:
                await grant_pass(db, acc.id, p)
            await db.commit()
            return acc.id

    return asyncio.run(run())


def _pass_remaining() -> dict[str, int]:
    from app import db as db_module
    from app.models import AiChancePass

    async def run() -> dict[str, int]:
        async with db_module.AsyncSessionLocal() as db:
            rows = (await db.execute(select(AiChancePass))).scalars().all()
        return {r.product: r.remaining or 0 for r in rows}

    return asyncio.run(run())


def test_guest_estimate_free_per_game_then_blocked(monkeypatch: pytest.MonkeyPatch) -> None:
    tc, cleanup = _wire_test_app(monkeypatch)
    try:
        with tc:
            cookie, gid = _new_game(tc, "est_guest")
            free = settings.estimate_free_per_game
            assert free == 3
            detail = tc.get(f"/api/games/{gid}", cookies={"baduk_session": cookie}).json()
            assert detail["estimate_chance"]["remaining"] == free
            with tc.websocket_connect(
                f"/api/ws/games/{gid}", cookies={"baduk_session": cookie}
            ) as ws:
                ws.receive_json()  # initial state
                for i in range(free):
                    m = _estimate(ws)
                    assert m["type"] == "estimate_result", m
                    assert m["estimate_chance"]["remaining"] == free - i - 1
                m = _estimate(ws)
                assert m == {
                    "type": "error",
                    "code": "estimate_limit_reached",
                    "estimate_chance": m["estimate_chance"],
                }
                assert m["estimate_chance"]["remaining"] == 0
            detail = tc.get(f"/api/games/{gid}", cookies={"baduk_session": cookie}).json()
            assert detail["estimate_count"] == free
            assert detail["estimate_chance"]["remaining"] == 0
            # AI 찬스 무료 횟수는 그대로다.
            assert detail["ai_chance"]["remaining"] == settings.ai_chance_free_per_game
    finally:
        cleanup()


def test_estimate_uses_estimate_pass_not_ai_chance_pass(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tc, cleanup = _wire_test_app(monkeypatch)
    try:
        with tc:
            cookie, gid = _new_game(tc, "est_linked")
            _link_and_grant(cookie, "welcome_50", "estimate_pass_5")
            free = settings.estimate_free_per_game
            with tc.websocket_connect(
                f"/api/ws/games/{gid}", cookies={"baduk_session": cookie}
            ) as ws:
                ws.receive_json()
                for _ in range(free):
                    assert _estimate(ws)["type"] == "estimate_result"
                m = _estimate(ws)
                assert m["type"] == "estimate_result"
                assert m["estimate_chance"]["free_remaining"] == 0
                assert m["estimate_chance"]["pass_remaining"] == 4
                assert _pass_remaining() == {"welcome_50": 50, "estimate_pass_5": 4}
                for _ in range(4):
                    assert _estimate(ws)["type"] == "estimate_result"
                assert _estimate(ws)["code"] == "estimate_limit_reached"
            # AI 찬스 사용권은 한 번도 줄지 않았다.
            assert _pass_remaining() == {"welcome_50": 50, "estimate_pass_5": 0}
    finally:
        cleanup()


def test_admin_estimate_unlimited(monkeypatch: pytest.MonkeyPatch) -> None:
    tc, cleanup = _wire_test_app(monkeypatch)
    try:
        with tc:
            cookie, gid = _new_game(tc, "레어버드")
            with tc.websocket_connect(
                f"/api/ws/games/{gid}", cookies={"baduk_session": cookie}
            ) as ws:
                ws.receive_json()
                for _ in range(settings.estimate_free_per_game + 2):
                    m = _estimate(ws)
                    assert m["type"] == "estimate_result"
                    assert m["estimate_chance"]["unlimited"] is True
    finally:
        cleanup()
