"""Admin monitoring endpoints. Gated by ``require_admin`` — only the fixed
admin nickname (see ``deps.ADMIN_NICKNAME_KEYS``) can call these."""
from __future__ import annotations

from datetime import date, datetime, timedelta
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import case, func, select
from sqlalchemy import delete as _sa_delete
from sqlalchemy import update as _sa_update

from app.api.ws import _connections as _ws_connections
from app.config import settings
from app.deps import AdminSession, CurrentSession, DbSession, is_admin
from app.engine_pool import get_adapter
from app.models import Game, Session, SessionHistory
from app.schemas.datetime_utc import UtcDatetime

# Captured at module import so the admin console can show "backend uptime"
# (the FastAPI app itself doesn't expose a boot timestamp).
_BACKEND_STARTED_AT: datetime = datetime.utcnow()

router = APIRouter(prefix="/api/admin", tags=["admin"])


class AdminSessionRow(BaseModel):
    id: int
    nickname: str
    country: str | None = None
    created_at: UtcDatetime
    last_seen_at: UtcDatetime
    game_count: int
    active_game_count: int
    is_connected_ws: bool  # currently holding an open WS for at least one game


class AdminGameRow(BaseModel):
    id: int
    session_id: int | None
    nickname: str | None
    status: str
    result: str | None
    winner: str | None  # "user" | "ai" | None — needed so the admin can see
                        # who actually won without decoding the result string
    board_size: int
    handicap: int
    ai_rank: str
    ai_style: str
    ai_player: str | None
    user_rank: str | None
    user_country: str | None = None
    move_count: int
    undo_count: int
    hint_count: int
    is_live_ws: bool  # true when this specific game currently has an open WS
    started_at: UtcDatetime
    finished_at: UtcDatetime | None


class AdminIdentity(BaseModel):
    is_admin: bool


class AdminSummary(BaseModel):
    total_games: int
    active_games: int
    finished_games: int
    resigned_games: int
    # AI auto-resign tally — resigns where the user won.
    ai_resigned_games: int
    # Among finished (incl. resigned) games, user win count and rate.
    decisive_games: int
    user_wins: int
    user_win_rate: float
    total_moves: int
    total_undos: int
    total_hints: int
    avg_moves_per_game: float
    live_sessions: int
    live_ws_games: int


class AdminLoginRow(BaseModel):
    id: int
    session_id: int | None
    nickname: str
    created_at: UtcDatetime
    ended_at: UtcDatetime | None
    end_reason: str | None
    is_active: bool  # currently-open (ended_at IS NULL)


class AdminSessionDetail(BaseModel):
    session: AdminSessionRow | None
    nickname: str
    total_games: int
    active_games: int
    wins: int
    losses: int
    total_moves: int
    total_undos: int
    total_hints: int
    games: list[AdminGameRow]
    history: list[AdminLoginRow]  # all login events for this nickname_key


class AdminGamesPage(BaseModel):
    rows: list[AdminGameRow]
    total: int
    offset: int
    limit: int


class AdminEngineHealth(BaseModel):
    mode: str  # "mock" | "real"
    is_alive: bool
    bin_path: str | None
    model_path: str | None
    model_name: str | None
    human_model_path: str | None
    human_model_name: str | None
    config_path: str | None
    backend_started_at: UtcDatetime


class DailyBucket(BaseModel):
    date: str  # ISO YYYY-MM-DD
    count: int


class DailyGameBucket(BaseModel):
    date: str
    started: int
    finished: int


class HourlyBucket(BaseModel):
    hour: int  # 0..23
    count: int


class LabeledCount(BaseModel):
    label: str
    count: int


class NicknameSummary(BaseModel):
    nickname: str
    games: int
    wins: int  # Game.winner == "user"
    losses: int  # Game.winner == "ai"
    decisive: int  # wins + losses (excludes in-progress)
    win_rate: float  # over decisive games, 0..1 (0.0 when decisive == 0)


class AdminStats(BaseModel):
    daily_logins: list[DailyBucket]
    daily_games: list[DailyGameBucket]
    hourly_activity: list[HourlyBucket]  # 24 entries, 0..23
    rank_distribution: list[LabeledCount]
    ai_player_picks: list[LabeledCount]
    ai_style_picks: list[LabeledCount]
    board_size_picks: list[LabeledCount]
    handicap_picks: list[LabeledCount]
    nickname_summary: list[NicknameSummary]
    window_days_daily: int
    window_days_hourly: int
    # Totals for the window of the same length right before the daily
    # window — lets the dashboard show period-over-period change.
    prev_logins: int = 0
    prev_games_started: int = 0
    prev_games_finished: int = 0
    # Offset (minutes east of UTC) the daily/hourly buckets were shifted by.
    tz_offset_min: int = 0


@router.get("/me", response_model=AdminIdentity)
async def whoami(sess: CurrentSession, db: DbSession) -> AdminIdentity:
    return AdminIdentity(is_admin=await is_admin(db, sess))


@router.get("/summary", response_model=AdminSummary)
async def summary(
    _: AdminSession,
    db: DbSession,
) -> AdminSummary:
    # Global tallies + status-bucket counts in one grouped query.
    row = (
        await db.execute(
            select(
                func.count(Game.id),
                func.coalesce(
                    func.sum(case((Game.status == "active", 1), else_=0)), 0
                ),
                func.coalesce(
                    func.sum(case((Game.status == "finished", 1), else_=0)), 0
                ),
                func.coalesce(
                    func.sum(case((Game.status == "resigned", 1), else_=0)), 0
                ),
                # AI auto-resign: resigned + user won.
                func.coalesce(
                    func.sum(
                        case(
                            (
                                (Game.status == "resigned")
                                & (Game.winner == "user"),
                                1,
                            ),
                            else_=0,
                        )
                    ),
                    0,
                ),
                func.coalesce(func.sum(Game.move_count), 0),
                func.coalesce(func.sum(Game.undo_count), 0),
                func.coalesce(func.sum(Game.hint_count), 0),
            )
        )
    ).one()
    total = int(row[0])
    active = int(row[1])
    finished = int(row[2])
    resigned = int(row[3])
    ai_resigned = int(row[4])
    total_moves = int(row[5])
    total_undos = int(row[6])
    total_hints = int(row[7])

    decisive_row = (
        await db.execute(
            select(
                func.count(Game.id),
                func.coalesce(
                    func.sum(case((Game.winner == "user", 1), else_=0)), 0
                ),
            ).where(Game.status.in_(["finished", "resigned"]))
        )
    ).one()
    decisive = int(decisive_row[0])
    user_wins = int(decisive_row[1])

    live_sessions = len(
        {
            sid for (sid,) in (
                await db.execute(
                    select(Game.session_id).where(
                        Game.id.in_(_ws_connections.keys())
                    )
                )
            ).all()
            if sid is not None
        }
    ) if _ws_connections else 0

    return AdminSummary(
        total_games=total,
        active_games=active,
        finished_games=finished,
        resigned_games=resigned,
        ai_resigned_games=ai_resigned,
        decisive_games=decisive,
        user_wins=user_wins,
        user_win_rate=(user_wins / decisive) if decisive else 0.0,
        total_moves=total_moves,
        total_undos=total_undos,
        total_hints=total_hints,
        avg_moves_per_game=(total_moves / total) if total else 0.0,
        live_sessions=live_sessions,
        live_ws_games=len(_ws_connections),
    )


@router.get("/engine", response_model=AdminEngineHealth)
async def engine(_: AdminSession) -> AdminEngineHealth:
    if settings.katago_mock:
        return AdminEngineHealth(
            mode="mock",
            is_alive=True,
            bin_path=None,
            model_path=None,
            model_name=None,
            human_model_path=None,
            human_model_name=None,
            config_path=None,
            backend_started_at=_BACKEND_STARTED_AT,
        )
    try:
        adapter = await get_adapter(None)
        alive = bool(getattr(adapter, "is_alive", False))
    except Exception:
        alive = False
    def _basename(p: str | None) -> str | None:
        return Path(p).name if p else None
    return AdminEngineHealth(
        mode="real",
        is_alive=alive,
        bin_path=settings.katago_bin_path,
        model_path=settings.katago_model_path,
        model_name=_basename(settings.katago_model_path),
        human_model_path=settings.katago_human_model_path or None,
        human_model_name=_basename(settings.katago_human_model_path),
        config_path=settings.katago_config_path,
        backend_started_at=_BACKEND_STARTED_AT,
    )


@router.get("/sessions", response_model=list[AdminSessionRow])
async def list_sessions(
    _: AdminSession,
    db: DbSession,
) -> list[AdminSessionRow]:
    # Count games per session with a single grouped query.
    total_q = (
        select(Game.session_id, func.count(Game.id))
        .group_by(Game.session_id)
    )
    active_q = (
        select(Game.session_id, func.count(Game.id))
        .where(Game.status == "active")
        .group_by(Game.session_id)
    )
    total_rows = {sid: n for sid, n in (await db.execute(total_q)).all()}
    active_rows = {sid: n for sid, n in (await db.execute(active_q)).all()}

    res = await db.execute(
        select(Session).order_by(Session.last_seen_at.desc())
    )
    sessions = res.scalars().all()

    # A session is "connected via WS" if any of its active games has an open
    # websocket. Convert the WS registry (keyed by game_id) into a set of
    # session_ids.
    connected_sids: set[int] = set()
    if _ws_connections:
        live_game_ids = set(_ws_connections.keys())
        if live_game_ids:
            r = await db.execute(
                select(Game.session_id).where(Game.id.in_(live_game_ids))
            )
            connected_sids = {sid for (sid,) in r.all() if sid is not None}

    return [
        AdminSessionRow(
            id=s.id,
            nickname=s.nickname,
            country=s.country,
            created_at=s.created_at,
            last_seen_at=s.last_seen_at,
            game_count=int(total_rows.get(s.id, 0)),
            active_game_count=int(active_rows.get(s.id, 0)),
            is_connected_ws=s.id in connected_sids,
        )
        for s in sessions
    ]


@router.get("/games", response_model=AdminGamesPage)
async def list_games(
    _: AdminSession,
    db: DbSession,
    status_: str | None = None,
    nickname: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> AdminGamesPage:
    """Paginated recent-games list. `limit` is clamped to [1, 500] and
    `offset` to non-negative — clients page by incrementing offset by
    limit. Total reflects every filter (so the indicator stays correct).

    Filters:
    - status_: "active" / "finished" / "resigned"
    - nickname: substring match against user_nickname (case-insensitive)
    - from_date / to_date: ISO YYYY-MM-DD inclusive range on started_at.
      Invalid dates are silently ignored.
    """
    effective_limit = max(1, min(limit, 500))
    effective_offset = max(0, offset)

    base = select(Game)
    if status_:
        base = base.where(Game.status == status_)
    if nickname:
        base = base.where(Game.user_nickname.ilike(f"%{nickname}%"))
    if from_date:
        try:
            d = date.fromisoformat(from_date)
            base = base.where(
                Game.started_at >= datetime.combine(d, datetime.min.time())
            )
        except ValueError:
            pass
    if to_date:
        try:
            d = date.fromisoformat(to_date)
            # End of day → use the next day at 00:00 as exclusive upper bound.
            next_day = d + timedelta(days=1)
            base = base.where(
                Game.started_at < datetime.combine(next_day, datetime.min.time())
            )
        except ValueError:
            pass

    total_q = select(func.count()).select_from(base.subquery())
    total = int((await db.execute(total_q)).scalar() or 0)

    q = (
        base.order_by(Game.started_at.desc())
        .limit(effective_limit)
        .offset(effective_offset)
    )
    games = (await db.execute(q)).scalars().all()

    sids = {g.session_id for g in games if g.session_id is not None}
    nick_by_sid: dict[int, str] = {}
    if sids:
        sr = await db.execute(select(Session.id, Session.nickname).where(Session.id.in_(sids)))
        nick_by_sid = {sid: nick for sid, nick in sr.all()}

    rows = [
        AdminGameRow(
            id=g.id,
            session_id=g.session_id,
            # Prefer the snapshot stored at game creation — it survives
            # session deletion, which is the whole point of migration 0008.
            # Fall back to a live session lookup only if the snapshot is
            # missing (legacy rows from before 0007).
            nickname=g.user_nickname
            or (nick_by_sid.get(g.session_id) if g.session_id else None),
            status=g.status,
            result=g.result,
            winner=g.winner,
            board_size=g.board_size,
            handicap=g.handicap,
            ai_rank=g.ai_rank,
            ai_style=g.ai_style,
            ai_player=g.ai_player,
            user_rank=g.user_rank,
            user_country=g.user_country,
            move_count=g.move_count,
            undo_count=g.undo_count,
            hint_count=g.hint_count,
            is_live_ws=g.id in _ws_connections,
            started_at=g.started_at,
            finished_at=g.finished_at,
        )
        for g in games
    ]
    return AdminGamesPage(
        rows=rows,
        total=total,
        offset=effective_offset,
        limit=effective_limit,
    )


@router.get("/login-history", response_model=list[AdminLoginRow])
async def login_history(
    _: AdminSession,
    db: DbSession,
    limit: int = 200,
) -> list[AdminLoginRow]:
    """Historical login events, newest first. Includes already-ended
    sessions so the admin can see the full connection timeline beyond
    the currently-live `sessions` table."""
    q = (
        select(SessionHistory)
        .order_by(SessionHistory.created_at.desc())
        .limit(max(1, min(limit, 1000)))
    )
    rows = (await db.execute(q)).scalars().all()
    return [
        AdminLoginRow(
            id=r.id,
            session_id=r.session_id,
            nickname=r.nickname,
            created_at=r.created_at,
            ended_at=r.ended_at,
            end_reason=r.end_reason,
            is_active=r.ended_at is None,
        )
        for r in rows
    ]


@router.get("/sessions/{session_id}", response_model=AdminSessionDetail)
async def session_detail(
    session_id: int,
    _: AdminSession,
    db: DbSession,
) -> AdminSessionDetail:
    """Details for a single session row (if still live) plus every game ever
    played by the same nickname_key — joined across all historical
    sessions so switching logins under the same nickname gives a
    continuous view."""
    live = (
        await db.execute(select(Session).where(Session.id == session_id))
    ).scalar_one_or_none()

    # Resolve the nickname_key to use for games/history lookup. Prefer the
    # live row; fall back to a history row with this session_id so we can
    # still build a detail page after the session is gone.
    nickname: str | None = None
    nickname_key: str | None = None
    if live is not None:
        nickname = live.nickname
        nickname_key = live.nickname_key
    else:
        h = (
            await db.execute(
                select(SessionHistory)
                .where(SessionHistory.session_id == session_id)
                .order_by(SessionHistory.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if h is not None:
            nickname = h.nickname
            nickname_key = h.nickname_key

    if nickname_key is None:
        # Fallback: no live session + no history row — can't show anything.
        return AdminSessionDetail(
            session=None,
            nickname="",
            total_games=0,
            active_games=0,
            wins=0,
            losses=0,
            total_moves=0,
            total_undos=0,
            total_hints=0,
            games=[],
            history=[],
        )

    live_row: AdminSessionRow | None = None
    if live is not None:
        total_games = (
            (await db.execute(
                select(func.count(Game.id)).where(Game.session_id == live.id)
            )).scalar_one() or 0
        )
        active_games = (
            (await db.execute(
                select(func.count(Game.id)).where(
                    Game.session_id == live.id, Game.status == "active"
                )
            )).scalar_one() or 0
        )
        connected_ws = False
        if _ws_connections:
            r = await db.execute(
                select(Game.id).where(Game.id.in_(_ws_connections.keys()),
                                      Game.session_id == live.id)
            )
            connected_ws = r.first() is not None
        live_row = AdminSessionRow(
            id=live.id,
            nickname=live.nickname,
            country=live.country,
            created_at=live.created_at,
            last_seen_at=live.last_seen_at,
            game_count=int(total_games),
            active_game_count=int(active_games),
            is_connected_ws=connected_ws,
        )

    # Games — key off nickname_key via user_nickname snapshot (for detached
    # games) OR via live session_id. This catches both detached history and
    # currently-live activity under the same nickname.
    game_q = (
        select(Game)
        .where(Game.user_nickname == nickname)
        .order_by(Game.started_at.desc())
        .limit(200)
    )
    games = (await db.execute(game_q)).scalars().all()
    game_rows = [
        AdminGameRow(
            id=g.id,
            session_id=g.session_id,
            nickname=g.user_nickname or nickname,
            status=g.status,
            result=g.result,
            winner=g.winner,
            board_size=g.board_size,
            handicap=g.handicap,
            ai_rank=g.ai_rank,
            ai_style=g.ai_style,
            ai_player=g.ai_player,
            user_rank=g.user_rank,
            user_country=g.user_country,
            move_count=g.move_count,
            undo_count=g.undo_count,
            hint_count=g.hint_count,
            is_live_ws=g.id in _ws_connections,
            started_at=g.started_at,
            finished_at=g.finished_at,
        )
        for g in games
    ]

    agg_row = (
        await db.execute(
            select(
                func.count(Game.id),
                func.coalesce(func.sum(case((Game.status == "active", 1), else_=0)), 0),
                func.coalesce(func.sum(case((Game.winner == "user", 1), else_=0)), 0),
                func.coalesce(func.sum(case((Game.winner == "ai", 1), else_=0)), 0),
                func.coalesce(func.sum(Game.move_count), 0),
                func.coalesce(func.sum(Game.undo_count), 0),
                func.coalesce(func.sum(Game.hint_count), 0),
            ).where(Game.user_nickname == nickname)
        )
    ).one()

    history_rows = (
        await db.execute(
            select(SessionHistory)
            .where(SessionHistory.nickname_key == nickname_key)
            .order_by(SessionHistory.created_at.desc())
            .limit(50)
        )
    ).scalars().all()

    return AdminSessionDetail(
        session=live_row,
        nickname=nickname or "",
        total_games=int(agg_row[0]),
        active_games=int(agg_row[1]),
        wins=int(agg_row[2]),
        losses=int(agg_row[3]),
        total_moves=int(agg_row[4]),
        total_undos=int(agg_row[5]),
        total_hints=int(agg_row[6]),
        games=game_rows,
        history=[
            AdminLoginRow(
                id=r.id,
                session_id=r.session_id,
                nickname=r.nickname,
                created_at=r.created_at,
                ended_at=r.ended_at,
                end_reason=r.end_reason,
                is_active=r.ended_at is None,
            )
            for r in history_rows
        ],
    )


@router.delete("/sessions/{session_id}", status_code=204)
async def disconnect_session(
    session_id: int,
    _: AdminSession,
    db: DbSession,
) -> None:
    """Admin-forced session termination. Closes any open WS for this
    session's games, marks the audit row(s) as ended, removes the live
    Session row, and releases the nickname so the user can re-claim it.

    Mirrors the user-driven `/api/session/end` flow but is keyed by
    session_id rather than the caller's cookie. Idempotent — repeated
    calls on an already-ended session return 204."""
    sess = (
        await db.execute(select(Session).where(Session.id == session_id))
    ).scalar_one_or_none()
    if sess is None:
        # Already gone — ensure any orphan history row is closed too, then
        # return 204 so the admin UI's optimistic refresh is a no-op.
        await db.execute(
            _sa_update(SessionHistory)
            .where(
                SessionHistory.session_id == session_id,
                SessionHistory.ended_at.is_(None),
            )
            .values(
                ended_at=datetime.utcnow(),
                end_reason="admin_disconnect",
            )
        )
        await db.commit()
        return

    await db.execute(
        _sa_update(SessionHistory)
        .where(
            SessionHistory.session_id == sess.id,
            SessionHistory.ended_at.is_(None),
        )
        .values(
            ended_at=datetime.utcnow(),
            end_reason="admin_disconnect",
        )
    )
    await db.execute(_sa_delete(Session).where(Session.id == sess.id))
    await db.commit()

    # Proactively close any open WS so the client sees the disconnect
    # immediately instead of waiting up to HEARTBEAT_SECONDS for the
    # next session-existence check.
    game_ids = (
        await db.execute(select(Game.id).where(Game.session_id == sess.id))
    ).scalars().all()
    for gid in game_ids:
        ws = _ws_connections.get(gid)
        if ws is None:
            continue
        try:
            await ws.send_json(
                {"type": "error", "code": "SESSION_EXPIRED"}
            )
        except Exception:  # noqa: S110 (best-effort; client may already be gone)
            pass
        try:
            await ws.close()
        except Exception:  # noqa: S110
            pass
        _ws_connections.pop(gid, None)


@router.get("/stats", response_model=AdminStats)
async def stats(
    _: AdminSession,
    db: DbSession,
    days: int = 30,
    hourly_days: int = 7,
    top: int = 10,
    tz_offset_min: int = 0,
) -> AdminStats:
    """Activity stats — daily/weekly trends and pick distributions for the
    admin dashboard. All windows are inclusive of today so the rightmost
    bucket is "so far today".

    Timestamps are stored in UTC. ``tz_offset_min`` (minutes east of UTC,
    e.g. 540 for KST) shifts day boundaries and hour-of-day buckets into the
    viewer's local time; 0 keeps the historical UTC behaviour."""
    days = max(1, min(days, 90))
    hourly_days = max(1, min(hourly_days, 30))
    top = max(1, min(top, 50))
    tz_offset_min = max(-720, min(tz_offset_min, 840))
    offset = timedelta(minutes=tz_offset_min)
    # SQLite datetime modifier, e.g. "+540 minutes".
    shift = f"{tz_offset_min:+d} minutes"

    now_utc = datetime.utcnow()
    today = (now_utc + offset).date()
    daily_start = today - timedelta(days=days - 1)
    prev_start = daily_start - timedelta(days=days)
    # Local midnight of the window start, expressed back in UTC for the
    # WHERE clauses (columns are UTC).
    daily_cutoff = datetime.combine(daily_start, datetime.min.time()) - offset
    prev_cutoff = datetime.combine(prev_start, datetime.min.time()) - offset
    hourly_cutoff = now_utc - timedelta(days=hourly_days)

    # ── Daily logins (from SessionHistory) ────────────────────────────────
    login_rows = (
        await db.execute(
            select(
                func.date(SessionHistory.created_at, shift).label("d"),
                func.count(SessionHistory.id),
            )
            .where(SessionHistory.created_at >= daily_cutoff)
            .group_by("d")
        )
    ).all()
    login_by_day = {str(r[0]): int(r[1]) for r in login_rows}

    # ── Daily games (started + finished) ──────────────────────────────────
    started_rows = (
        await db.execute(
            select(func.date(Game.started_at, shift).label("d"), func.count(Game.id))
            .where(Game.started_at >= daily_cutoff)
            .group_by("d")
        )
    ).all()
    finished_rows = (
        await db.execute(
            select(func.date(Game.finished_at, shift).label("d"), func.count(Game.id))
            .where(
                Game.finished_at.is_not(None),
                Game.finished_at >= daily_cutoff,
            )
            .group_by("d")
        )
    ).all()
    started_by_day = {str(r[0]): int(r[1]) for r in started_rows}
    finished_by_day = {str(r[0]): int(r[1]) for r in finished_rows}

    # ── Previous window totals (same length, immediately before) ─────────
    prev_logins = (
        await db.execute(
            select(func.count(SessionHistory.id)).where(
                SessionHistory.created_at >= prev_cutoff,
                SessionHistory.created_at < daily_cutoff,
            )
        )
    ).scalar_one()
    prev_started = (
        await db.execute(
            select(func.count(Game.id)).where(
                Game.started_at >= prev_cutoff,
                Game.started_at < daily_cutoff,
            )
        )
    ).scalar_one()
    prev_finished = (
        await db.execute(
            select(func.count(Game.id)).where(
                Game.finished_at.is_not(None),
                Game.finished_at >= prev_cutoff,
                Game.finished_at < daily_cutoff,
            )
        )
    ).scalar_one()

    daily_logins: list[DailyBucket] = []
    daily_games: list[DailyGameBucket] = []
    for i in range(days):
        d = daily_start + timedelta(days=i)
        key = d.isoformat()
        daily_logins.append(DailyBucket(date=key, count=login_by_day.get(key, 0)))
        daily_games.append(
            DailyGameBucket(
                date=key,
                started=started_by_day.get(key, 0),
                finished=finished_by_day.get(key, 0),
            )
        )

    # ── Hourly activity (by hour-of-day across recent N days, login events) ─
    hourly_rows = (
        await db.execute(
            select(
                func.strftime("%H", SessionHistory.created_at, shift).label("h"),
                func.count(SessionHistory.id),
            )
            .where(SessionHistory.created_at >= hourly_cutoff)
            .group_by("h")
        )
    ).all()
    hourly_by_h = {int(r[0]): int(r[1]) for r in hourly_rows}
    hourly_activity = [
        HourlyBucket(hour=h, count=hourly_by_h.get(h, 0)) for h in range(24)
    ]

    # ── Rank / AI / board / handicap pick distributions ───────────────────
    def _bucket(rows: list[tuple[str | None, int]]) -> list[LabeledCount]:
        return [
            LabeledCount(label=str(r[0]) if r[0] is not None else "—", count=int(r[1]))
            for r in rows[:top]
        ]

    rank_rows = (
        await db.execute(
            select(Game.user_rank, func.count(Game.id))
            .where(Game.user_rank.is_not(None))
            .group_by(Game.user_rank)
            .order_by(func.count(Game.id).desc())
        )
    ).all()
    ai_player_rows = (
        await db.execute(
            select(Game.ai_player, func.count(Game.id))
            .where(Game.ai_player.is_not(None))
            .group_by(Game.ai_player)
            .order_by(func.count(Game.id).desc())
        )
    ).all()
    ai_style_rows = (
        await db.execute(
            select(Game.ai_style, func.count(Game.id))
            .group_by(Game.ai_style)
            .order_by(func.count(Game.id).desc())
        )
    ).all()
    board_rows = (
        await db.execute(
            select(Game.board_size, func.count(Game.id))
            .group_by(Game.board_size)
            .order_by(func.count(Game.id).desc())
        )
    ).all()
    handicap_rows = (
        await db.execute(
            select(Game.handicap, func.count(Game.id))
            .group_by(Game.handicap)
            .order_by(Game.handicap)
        )
    ).all()

    # ── Per-nickname games + W/L (lifetime, not windowed) ────────────────
    nickname_rows = (
        await db.execute(
            select(
                Game.user_nickname,
                func.count(Game.id),
                func.coalesce(func.sum(case((Game.winner == "user", 1), else_=0)), 0),
                func.coalesce(func.sum(case((Game.winner == "ai", 1), else_=0)), 0),
            )
            .where(Game.user_nickname.is_not(None))
            .group_by(Game.user_nickname)
            .order_by(func.count(Game.id).desc())
            .limit(top)
        )
    ).all()
    nickname_summary: list[NicknameSummary] = []
    for nick, total_games, wins, losses in nickname_rows:
        wins_i = int(wins)
        losses_i = int(losses)
        decisive_i = wins_i + losses_i
        nickname_summary.append(
            NicknameSummary(
                nickname=str(nick),
                games=int(total_games),
                wins=wins_i,
                losses=losses_i,
                decisive=decisive_i,
                win_rate=(wins_i / decisive_i) if decisive_i else 0.0,
            )
        )

    return AdminStats(
        daily_logins=daily_logins,
        daily_games=daily_games,
        hourly_activity=hourly_activity,
        rank_distribution=_bucket(rank_rows),  # type: ignore[arg-type]
        ai_player_picks=_bucket(ai_player_rows),  # type: ignore[arg-type]
        ai_style_picks=_bucket(ai_style_rows),  # type: ignore[arg-type]
        board_size_picks=_bucket([(str(r[0]), int(r[1])) for r in board_rows]),
        handicap_picks=_bucket([(str(r[0]), int(r[1])) for r in handicap_rows]),
        nickname_summary=nickname_summary,
        window_days_daily=days,
        window_days_hourly=hourly_days,
        prev_logins=int(prev_logins),
        prev_games_started=int(prev_started),
        prev_games_finished=int(prev_finished),
        tz_offset_min=tz_offset_min,
    )
