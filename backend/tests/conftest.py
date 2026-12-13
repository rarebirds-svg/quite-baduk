from __future__ import annotations

import os

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.models  # noqa: F401  # ensure all ORM tables register before create_all
from app import last_seen_cache
from app.db import Base
from app.engine_pool import reset_pool_state, set_adapter


@pytest.fixture(autouse=True)
def _isolate_engine_pool():
    """매 테스트 전후로 엔진 풀 전역 상태와 WS 연결 레지스트리를 비운다.

    프로세스-글로벌 ``asyncio.Lock``이 테스트마다 새로 만들어지는 이벤트 루프를
    넘나들면, 한 번 잠긴 채 남은 락이 다음 테스트를 영구히 멈춘다(에러도 안 난다).
    game_id는 테스트별 temp DB에서 1부터 다시 시작하므로 상태 캐시도 같은 id로
    오인된다. autouse라 ``client``를 쓰지 않는 테스트에도 적용된다.
    """
    def _wipe() -> None:
        reset_pool_state()
        from app import admin_analysis
        admin_analysis.reset()
        admin_analysis.set_factory(None)
        from app.api import ws as ws_mod
        ws_mod._connections.clear()

    _wipe()
    yield
    _wipe()


@pytest_asyncio.fixture(autouse=True)
async def _reset_last_seen_cache():
    # session_id is a fresh-DB autoincrement PK, so it collides across tests
    # (e.g. id=1) — a leftover cache entry from one test can silently
    # overwrite another test's last_seen_at during flush_all(). Reset around
    # every test regardless of which fixtures it uses.
    await last_seen_cache.stop_flusher()
    last_seen_cache._cache.clear()
    yield
    await last_seen_cache.stop_flusher()
    last_seen_cache._cache.clear()


@pytest_asyncio.fixture
async def db_engine():
    # Use a file-based temp DB so all connections see the same schema
    import os as _os
    import tempfile
    tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    tmp.close()
    db_path = tmp.name
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_path}",
        connect_args={"check_same_thread": False},
    )
    # Keep foreign-key enforcement consistent with runtime so CASCADE works.
    from sqlalchemy import event

    @event.listens_for(engine.sync_engine, "connect")
    def _fk_on(dbapi_conn, _rec):  # type: ignore[no-untyped-def]
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON;")
        cur.close()

    async with engine.begin() as conn:
        await conn.exec_driver_sql("PRAGMA foreign_keys=ON;")
        await conn.run_sync(Base.metadata.create_all)
    yield engine
    await engine.dispose()
    try:
        _os.unlink(db_path)
    except OSError:
        pass


@pytest_asyncio.fixture
async def db_session(db_engine) -> AsyncSession:
    factory = async_sessionmaker(db_engine, expire_on_commit=False, class_=AsyncSession)
    async with factory() as s:
        yield s


@pytest_asyncio.fixture
async def client(db_engine, monkeypatch):
    """Build app with a fresh in-memory DB + mock KataGo."""
    # Override DB
    from app import db as db_module
    db_module.engine = db_engine  # type: ignore[assignment]
    db_module.AsyncSessionLocal = async_sessionmaker(  # type: ignore[assignment]
        db_engine, expire_on_commit=False, class_=AsyncSession
    )

    # Force mock KataGo
    os.environ["KATAGO_MOCK"] = "true"
    from app.core.katago.mock import MockKataGoAdapter
    mock = MockKataGoAdapter()
    set_adapter(mock)
    await mock.start()

    # Build app (defer import so settings pick up env)
    from app.main import create_app
    app = create_app()

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c

    # Cleanup any lingering state
    from app.engine_pool import _states
    _states.clear()

    # Reset rate limiter between tests
    from app.rate_limit import rate_limiter
    rate_limiter._buckets.clear()
