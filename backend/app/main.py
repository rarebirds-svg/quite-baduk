import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import structlog
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.db import enable_wal
from app.errors import register_handlers
from app.middleware.security_headers import SecurityHeadersMiddleware

log = structlog.get_logger()

structlog.configure(
    processors=[
        structlog.contextvars.merge_contextvars,
        structlog.processors.add_log_level,
        structlog.processors.TimeStamper(fmt="iso"),
        structlog.processors.JSONRenderer(),
    ],
)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    await enable_wal()

    from app import last_seen_cache
    from app.db import AsyncSessionLocal
    last_seen_cache.start_flusher(AsyncSessionLocal)

    # 스키마가 코드보다 뒤처졌으면 기동 로그에 크게 남긴다. 헬스도 degraded로 내려간다.
    from app.schema_status import migration_status
    async with AsyncSessionLocal() as db:
        mig = await migration_status(db)
    if mig["pending"]:
        log.error(
            "schema.migrations_pending — run `alembic upgrade head`",
            current=mig["current"],
            head=mig["head"],
        )

    from app.engine_pool import get_pool
    pool = get_pool()
    await pool.start_all()

    from app.session_purge import run_purge_loop
    from app.stale_games import run_stale_game_loop

    purge_task = asyncio.create_task(
        run_purge_loop(
            interval_sec=settings.session_purge_interval_sec,
            ttl_sec=settings.session_ttl_sec,
        )
    )
    stale_task: asyncio.Task[None] | None = None
    if settings.stale_game_idle_sec > 0:
        stale_task = asyncio.create_task(
            run_stale_game_loop(
                interval_sec=settings.stale_game_check_interval_sec,
                idle_sec=settings.stale_game_idle_sec,
            )
        )
    clock_task: asyncio.Task[None] | None = None
    if settings.clock_check_interval_sec > 0:
        from app.api.ws import notify_game_ended
        from app.clock_sweeper import run_clock_loop

        clock_task = asyncio.create_task(
            run_clock_loop(
                interval_sec=settings.clock_check_interval_sec,
                on_expired=notify_game_ended,
            )
        )
    from app import admin_analysis

    admin_engine_task = asyncio.create_task(
        admin_analysis.run_idle_loop(
            interval_sec=60, idle_sec=settings.admin_analysis_idle_sec
        )
    )
    try:
        yield
    finally:
        # cache 잔여를 DB로 마저 흘려보낸 뒤 flusher task 종료.
        try:
            await last_seen_cache.flush_all(AsyncSessionLocal)
        finally:
            await last_seen_cache.stop_flusher()
        for task in (purge_task, stale_task, clock_task, admin_engine_task):
            if task is None:
                continue
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
        await admin_analysis.stop()
        await pool.stop_all()


def create_app() -> FastAPI:
    app = FastAPI(title="Baduk AI", version="0.1.0", lifespan=lifespan)
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Routers
    from app.api import admin as admin_router
    from app.api import admin_analytics as admin_analytics_router
    from app.api import admin_members as admin_members_router
    from app.api import admin_pro as admin_pro_router
    from app.api import admin_search as admin_search_router
    from app.api import admin_spectate as admin_spectate_router
    from app.api import ai_chance as ai_chance_router
    from app.api import analysis as analysis_router
    from app.api import analytics as analytics_router
    from app.api import auth_google as auth_google_router
    from app.api import daily as daily_router
    from app.api import games as games_router
    from app.api import health as health_router
    from app.api import session as session_router
    from app.api import spectate as spectate_router
    from app.api import spectate_pro as spectate_pro_router
    from app.api import stats as stats_router
    from app.api import ws as ws_router

    app.include_router(session_router.router)
    app.include_router(auth_google_router.router)
    app.include_router(games_router.router)
    app.include_router(ai_chance_router.router)
    app.include_router(analysis_router.router)
    app.include_router(analytics_router.router)
    app.include_router(stats_router.router)
    app.include_router(health_router.router)
    app.include_router(ws_router.router)
    app.include_router(admin_router.router)
    app.include_router(admin_analytics_router.router)
    app.include_router(admin_members_router.router)
    app.include_router(admin_pro_router.router)
    app.include_router(admin_search_router.router)
    app.include_router(admin_spectate_router.router)
    app.include_router(daily_router.router)
    app.include_router(spectate_pro_router.router)
    app.include_router(spectate_router.router)

    register_handlers(app)
    return app


app = create_app()
