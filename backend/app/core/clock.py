"""대국 시계 계산 — 기본시간 + 초읽기(30초 3회).

순수 계산만 담는다(DB·시계 읽기 없음). 시각은 호출자가 넘긴다.
시계는 사용자 차례에만 흐르며, 남은 양은 "사용자 차례가 시작된 시점" 기준으로 저장한다.
"""
from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from typing import Literal

TimeControl = Literal["fast", "normal", "slow"]
# 어드민 대국 표시값. 요청으로는 고를 수 없고 서버가 정한다.
UNLIMITED = "unlimited"

BYOYOMI_MS = 30_000
BYOYOMI_PERIODS = 3
# 통신 지연 여유 — 화면에 0초가 되기 직전에 둔 수가 도착이 늦어 시간패가 되지 않게 한다.
GRACE_MS = 1_000

_MAIN_MS_NORMAL = {9: 5 * 60_000, 13: 10 * 60_000, 19: 20 * 60_000}


def main_time_ms(board_size: int, control: TimeControl) -> int:
    base = _MAIN_MS_NORMAL[board_size]
    if control == "fast":
        return base // 2
    if control == "slow":
        return base * 2
    return base


@dataclass(frozen=True)
class ClockReading:
    main_ms: int  # 남은 기본시간
    period_ms: int  # 지금(또는 다음) 초읽기 한 회에 남은 시간
    periods: int  # 남은 초읽기 횟수(지금 쓰는 회 포함). 0이면 시간 초과

    @property
    def expired(self) -> bool:
        return self.periods <= 0


def elapsed_ms(started_at: dt.datetime, now: dt.datetime) -> int:
    return max(0, int((now - started_at).total_seconds() * 1000))


def read_clock(main_ms: int, periods: int, elapsed: int) -> ClockReading:
    """차례 시작 시점의 잔여(main_ms, periods)에서 elapsed만큼 흐른 뒤의 상태."""
    if elapsed < main_ms:
        return ClockReading(main_ms - elapsed, BYOYOMI_MS, periods)
    over = elapsed - main_ms
    left = periods - over // BYOYOMI_MS
    if left <= 0:
        return ClockReading(0, 0, 0)
    return ClockReading(0, BYOYOMI_MS - over % BYOYOMI_MS, left)


def is_overdue(main_ms: int, periods: int, elapsed: int) -> bool:
    return elapsed >= main_ms + periods * BYOYOMI_MS + GRACE_MS


def after_move(main_ms: int, periods: int, elapsed: int) -> tuple[int, int]:
    """한 수를 둔 뒤의 (기본시간, 초읽기 횟수). 쓰던 초읽기 회는 처음부터 다시 센다."""
    r = read_clock(main_ms, periods, elapsed)
    # 여유 시간 안에 도착한 수는 마지막 초읽기 안에 둔 것으로 본다.
    return r.main_ms, max(1, r.periods)
