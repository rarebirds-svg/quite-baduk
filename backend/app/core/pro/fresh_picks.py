# 홈 "새로 들어온 기보" 추천 — 최근 적재분에서 홈에 내놓을 만한 프로 기보를 고른다.
"""새로 들어온 기보 고르기.

주간 수집(CWI)은 한 번에 200건씩 넣는데 대부분이 옛 대국이고, 적재 최신순 맨 위에는
페어바둑 일부 기록(수십 수)이나 대국일 없는 기록이 온다. 그래서 그대로 보여 주지 않고
아래 기준으로 거른다.

1. 범위: 가장 최근 적재 시각에서 FRESH_WINDOW_DAYS일 이내에 들어온 기보.
   (오늘이 아니라 마지막 적재 기준 — 수집이 한두 주 쉬어도 목록이 비지 않는다.)
2. 제외: 대국일 없음, MIN_MOVES수 미만, 19줄이 아닌 판, 페어바둑(이름에 "&").
3. 순서: 운영자가 직접 입력한 기보(source_note 'manual:') → 최근 대국(RECENT_DAYS 이내,
   대국일 최신순) → 그 밖의 옛 대국(타이틀전·결승 먼저, 대국일 최신순).
4. 같은 기전은 1건만(회차 서수는 떼고 비교 — 50기·51기 신인왕전은 같은 기전).
"""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer

from app.models import ProGame

FRESH_WINDOW_DAYS = 14
RECENT_DAYS = 730
MIN_MOVES = 100
# 한 번에 훑는 후보 상한 — 주간 200건 × 2주 + 수동 입력 여유.
_CANDIDATE_CAP = 600

_ORDINAL_RE = re.compile(r"^\d+(?:st|nd|rd|th)\s+", re.IGNORECASE)
_STAGE_RE = re.compile(r"\s+(?:final|title)\b.*$", re.IGNORECASE)
_BIG_GAME_RE = re.compile(r"\b(?:final|title)\b", re.IGNORECASE)


def event_key(event: str | None) -> str | None:
    """같은 기전인지 비교할 키. 회차 서수와 Final/Title 꼬리를 떼고 소문자로."""
    if not event or not event.strip():
        return None
    base = _ORDINAL_RE.sub("", event.strip())
    base = _STAGE_RE.sub("", base)
    return base.strip().lower() or None


def is_pair_game(game: ProGame) -> bool:
    return "&" in game.black_player or "&" in game.white_player


def is_manual(game: ProGame) -> bool:
    return bool(game.source_note and game.source_note.startswith("manual:"))


def _is_big_game(game: ProGame) -> bool:
    return bool(
        _BIG_GAME_RE.search(game.event or "") or _BIG_GAME_RE.search(game.round or "")
    )


def rank_candidates(games: list[ProGame], *, today: date) -> list[ProGame]:
    """후보를 보여 줄 순서로 정렬한다(순수 함수 — DB 접근 없음)."""
    recent_cutoff = today - timedelta(days=RECENT_DAYS)

    def sort_key(g: ProGame) -> tuple[int, int, int, int]:
        # game_date는 호출 전에 걸러져 항상 있다.
        day = g.game_date.toordinal() if g.game_date else 0
        if is_manual(g):
            tier, big = 0, 0
        elif g.game_date is not None and g.game_date >= recent_cutoff:
            tier, big = 1, 0
        else:
            tier, big = 2, 0 if _is_big_game(g) else 1
        return (tier, big, -day, -g.id)

    return sorted(games, key=sort_key)


def dedupe_by_event(games: list[ProGame], *, limit: int) -> list[ProGame]:
    """같은 기전은 먼저 나온 1건만 남기고 limit건까지 고른다.

    기전명이 없는 기보는 서로 중복으로 보지 않는다.
    """
    seen: set[str] = set()
    out: list[ProGame] = []
    for g in games:
        key = event_key(g.event)
        if key is not None:
            if key in seen:
                continue
            seen.add(key)
        out.append(g)
        if len(out) >= limit:
            break
    return out


async def latest_ingested_at(db: AsyncSession) -> datetime | None:
    return (await db.execute(select(func.max(ProGame.created_at)))).scalar_one_or_none()


async def pick_fresh(
    db: AsyncSession, *, limit: int = 3, today: date | None = None
) -> tuple[list[ProGame], datetime | None]:
    """홈에 보여 줄 새 기보와 마지막 적재 시각을 돌려준다. 기보가 없으면 ([], None)."""
    latest = await latest_ingested_at(db)
    if latest is None:
        return [], None
    since = latest - timedelta(days=FRESH_WINDOW_DAYS)
    stmt = (
        select(ProGame)
        # 목록에는 수순이 필요 없다 — 큰 SGF 본문은 읽지 않는다.
        .options(defer(ProGame.sgf))
        .where(
            ProGame.created_at >= since,
            ProGame.game_date.is_not(None),
            ProGame.move_count >= MIN_MOVES,
            ProGame.board_size == 19,
        )
        .order_by(ProGame.game_date.desc(), ProGame.id.desc())
        .limit(_CANDIDATE_CAP)
    )
    games = [g for g in (await db.execute(stmt)).scalars().all() if not is_pair_game(g)]
    ranked = rank_candidates(games, today=today or date.today())
    return dedupe_by_event(ranked, limit=limit), latest
