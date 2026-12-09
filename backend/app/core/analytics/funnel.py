"""입문 퍼널 측정 — 방문 → 세션 시작 → 첫 착수 → 완주 → 재방문.

개인을 식별하는 값은 새로 모으지 않는다. 방문은 기존 visit_hits(일별 솔트 해시),
그 뒤 단계는 세션 시작 때 남기는 session_history 행(국가·언어)과 그 세션이 만든
대국(games.session_history_id)으로 잇는다.

단계 정의
  visitors   기간 내 공개 페이지 방문자 수(일별 고유 해시 합 — 날짜가 다르면 따로 센다)
  sessions   닉네임(또는 구글)으로 시작한 세션 수
  first_move 사용자가 한 수 이상 둔 대국이 있는 세션(대국 수 move_count >= 2:
             흑이면 내 첫 수 + AI 응수, 백·접바둑이면 AI 첫 수 + 내 첫 수)
  finished   종국까지 간 대국(계가 또는 기권)이 있는 세션
  returned   시작한 날 이후 다른 날에 다시 활동한 세션(마지막 활동 시각 기준)
"""
from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from fastapi import Request
from sqlalchemy import case, distinct, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Game, SessionHistory, VisitHit

_LOCALES = ("ko", "en")
FIRST_MOVE_MIN_MOVES = 2
FINISHED_STATUSES = ("finished", "resigned")


def request_locale(request: Request) -> str | None:
    """세션을 시작한 화면의 언어. 웹의 언어 쿠키(/en 방문 시 en)를 먼저 믿고,
    없으면 Accept-Language 첫 언어의 2글자 코드. 둘 다 없으면 None."""
    saved = request.cookies.get("locale")
    if saved in _LOCALES:
        return saved
    header = request.headers.get("accept-language") or ""
    first = header.split(",")[0].split(";")[0].strip().lower()
    code = first.split("-")[0]
    if len(code) == 2 and code.isalpha():
        return code
    return None


def locale_bucket(locale: str | None) -> str:
    """집계용 묶음 — ko / en / 기타."""
    if locale is not None and locale in _LOCALES:
        return locale
    return "other" if locale else "unknown"


def visit_locale(path: str) -> str:
    return "en" if path == "/en" or path.startswith("/en/") else "ko"


@dataclass
class FunnelRow:
    key: str
    visitors: int = 0
    sessions: int = 0
    first_move: int = 0
    finished: int = 0
    returned: int = 0


@dataclass
class Funnel:
    window_days: int
    overall: FunnelRow
    by_locale: list[FunnelRow] = field(default_factory=list)
    by_country: list[FunnelRow] = field(default_factory=list)


_SessionRow = tuple[int, str | None, str | None, datetime, datetime | None, int, int]


async def _session_rows(db: AsyncSession, since: datetime) -> list[_SessionRow]:
    """세션별 (id, country, locale, created_at, last_active_at, first_move, finished)."""
    first_move_q = (
        select(Game.session_history_id)
        .where(Game.session_history_id.is_not(None), Game.move_count >= FIRST_MOVE_MIN_MOVES)
        .distinct()
    )
    finished_q = (
        select(Game.session_history_id)
        .where(Game.session_history_id.is_not(None), Game.status.in_(FINISHED_STATUSES))
        .distinct()
    )
    hist = (
        await db.execute(
            select(
                SessionHistory.id,
                SessionHistory.country,
                SessionHistory.locale,
                SessionHistory.created_at,
                SessionHistory.last_active_at,
            ).where(SessionHistory.created_at >= since)
        )
    ).all()
    ids = [h[0] for h in hist]
    if not ids:
        return []
    moved_ids = set(
        (await db.execute(first_move_q.where(Game.session_history_id.in_(ids)))).scalars()
    )
    finished_ids = set(
        (await db.execute(finished_q.where(Game.session_history_id.in_(ids)))).scalars()
    )
    return [
        (h[0], h[1], h[2], h[3], h[4], int(h[0] in moved_ids), int(h[0] in finished_ids))
        for h in hist
    ]


def _returned(created: datetime, last_active: datetime | None) -> bool:
    return last_active is not None and last_active.date() > created.date()


def _add_sessions(rows: dict[str, FunnelRow], key: str, r: _SessionRow) -> None:
    row = rows.setdefault(key, FunnelRow(key=key))
    row.sessions += 1
    row.first_move += r[5]
    row.finished += r[6]
    row.returned += int(_returned(r[3], r[4]))


async def _visitors(
    db: AsyncSession, since: datetime
) -> Iterable[tuple[str | None, str, int]]:
    """(country, locale, 일별 고유 방문자 수) 묶음."""
    # 방문자 해시는 날마다 솔트가 바뀌므로 (날짜, 해시) 쌍을 센다 — 같은 사람도 날이 다르면 둘.
    day_visitor = func.date(VisitHit.created_at).concat("|").concat(VisitHit.visitor_hash)
    en_flag = case(
        (or_(VisitHit.path == "/en", VisitHit.path.like("/en/%")), 1), else_=0
    ).label("en")
    res = await db.execute(
        select(VisitHit.country, en_flag, func.count(distinct(day_visitor)))
        .where(VisitHit.created_at >= since)
        .group_by(VisitHit.country, en_flag)
    )
    return [
        (country, "en" if flag else "ko", int(n)) for country, flag, n in res.all()
    ]


async def compute_funnel(
    db: AsyncSession, *, days: int, top_countries: int = 10, now: datetime | None = None
) -> Funnel:
    n = (now or datetime.now(UTC)).replace(tzinfo=None)
    since = n - timedelta(days=days)
    overall = FunnelRow(key="all")
    by_locale: dict[str, FunnelRow] = {}
    by_country: dict[str, FunnelRow] = {}

    for country, loc, count in await _visitors(db, since):
        overall.visitors += count
        by_locale.setdefault(loc, FunnelRow(key=loc)).visitors += count
        ck = country or "??"
        by_country.setdefault(ck, FunnelRow(key=ck)).visitors += count

    for r in await _session_rows(db, since):
        overall.sessions += 1
        overall.first_move += r[5]
        overall.finished += r[6]
        overall.returned += int(_returned(r[3], r[4]))
        _add_sessions(by_locale, locale_bucket(r[2]), r)
        _add_sessions(by_country, r[1] or "??", r)

    countries = sorted(
        by_country.values(), key=lambda row: (row.sessions, row.visitors), reverse=True
    )[:top_countries]
    locales = sorted(by_locale.values(), key=lambda row: (row.sessions, row.visitors), reverse=True)
    return Funnel(window_days=days, overall=overall, by_locale=locales, by_country=countries)
