# 홈 "새로 들어온 기보" 고르기 규칙(app.core.pro.fresh_picks)의 순수 함수 테스트
from __future__ import annotations

from datetime import date

from app.core.pro.fresh_picks import (
    dedupe_by_event,
    event_key,
    is_manual,
    is_pair_game,
    rank_candidates,
)
from app.models import ProGame


def _g(
    id_: int,
    *,
    event: str | None = "Cup",
    game_date: date | None = date(2026, 11, 1),
    black: str = "A",
    white: str = "B",
    round_: str | None = None,
    source_note: str | None = None,
) -> ProGame:
    return ProGame(
        id=id_,
        collection="masterpiece",
        black_player=black,
        white_player=white,
        event=event,
        round=round_,
        game_date=game_date,
        board_size=19,
        move_count=200,
        sgf="",
        source_note=source_note,
        content_hash=str(id_),
    )


def test_event_key_strips_ordinal_and_stage() -> None:
    assert event_key("51st Tengen Title") == event_key("50th Tengen Title") == "tengen"
    assert event_key("5th Teikei Shunei Cup Final") == "teikei shunei cup"
    assert event_key("LG Cup") == "lg cup"
    assert event_key(None) is None
    assert event_key("   ") is None


def test_pair_and_manual_detection() -> None:
    assert is_pair_game(_g(1, black="Izawa Akino, 3p & Kobayashi Koichi, 9p"))
    assert not is_pair_game(_g(2))
    assert is_manual(_g(3, source_note="manual:inkbaduk"))
    assert not is_manual(_g(4, source_note="https://homepages.cwi.nl/~aeb/go/games/x.sgf"))
    assert not is_manual(_g(5))


def test_rank_puts_manual_first_then_recent_then_big_old_games() -> None:
    today = date(2026, 12, 15)
    old_plain = _g(1, event="League", game_date=date(2005, 1, 1))
    old_final = _g(2, event="2nd Zhonghuan Cup", round_="Final", game_date=date(2003, 1, 1))
    recent_older = _g(3, event="Shinjin-O", game_date=date(2025, 9, 17))
    recent_newer = _g(4, event="Aluminum Cup", game_date=date(2026, 11, 29))
    manual = _g(5, event="LG Cup", game_date=date(2020, 2, 2), source_note="manual:inkbaduk")
    ranked = rank_candidates(
        [old_plain, old_final, recent_older, recent_newer, manual], today=today
    )
    assert [g.id for g in ranked] == [5, 4, 3, 2, 1]


def test_rank_breaks_same_day_ties_by_newest_id() -> None:
    a = _g(10, game_date=date(2026, 8, 14))
    b = _g(11, game_date=date(2026, 8, 14))
    assert [g.id for g in rank_candidates([a, b], today=date(2026, 12, 15))] == [11, 10]


def test_dedupe_keeps_first_per_event_and_respects_limit() -> None:
    games = [
        _g(1, event="51st Tengen Title"),
        _g(2, event="50th Tengen Title"),
        _g(3, event=None),
        _g(4, event=None),
        _g(5, event="Aizu Cup"),
    ]
    assert [g.id for g in dedupe_by_event(games, limit=6)] == [1, 3, 4, 5]
    assert [g.id for g in dedupe_by_event(games, limit=2)] == [1, 3]
