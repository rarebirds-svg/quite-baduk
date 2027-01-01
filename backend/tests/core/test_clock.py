"""대국 시계 계산(app.core.clock) 테스트."""
from __future__ import annotations

import pytest

from app.core import clock


@pytest.mark.parametrize(
    ("size", "control", "minutes"),
    [(9, "normal", 5), (13, "normal", 10), (19, "normal", 20),
     (9, "fast", 2.5), (19, "fast", 10), (13, "slow", 20), (19, "slow", 40)],
)
def test_main_time(size: int, control: clock.TimeControl, minutes: float) -> None:
    assert clock.main_time_ms(size, control) == minutes * 60_000


def test_read_clock_through_main_and_byoyomi() -> None:
    r = clock.read_clock(60_000, 3, 20_000)
    assert (r.main_ms, r.period_ms, r.periods, r.expired) == (40_000, 30_000, 3, False)
    r = clock.read_clock(60_000, 3, 70_000)
    assert (r.main_ms, r.period_ms, r.periods) == (0, 20_000, 3)
    r = clock.read_clock(60_000, 3, 60_000 + 30_000)
    assert (r.main_ms, r.period_ms, r.periods) == (0, 30_000, 2)
    assert clock.read_clock(60_000, 3, 150_000).expired


def test_after_move_resets_the_current_period() -> None:
    assert clock.after_move(60_000, 3, 15_000) == (45_000, 3)
    # 초읽기 한 회 안에 두면 횟수가 줄지 않고, 넘기면 넘긴 만큼 줄어든다.
    assert clock.after_move(0, 3, 29_000) == (0, 3)
    assert clock.after_move(0, 3, 31_000) == (0, 2)
    # 여유 시간 안에 도착한 마지막 수는 살려 준다.
    assert clock.after_move(0, 1, 30_500) == (0, 1)


def test_overdue_includes_grace() -> None:
    assert not clock.is_overdue(0, 1, 30_999)
    assert clock.is_overdue(0, 1, 31_000)
