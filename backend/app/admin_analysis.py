"""관리자 관전 형세판단 전용 KataGo 엔진.

관리자가 관전 화면에서 형세판단을 해도 대국자는 알 수 없어야 한다(2026-12-13 운영
결정). 그래서 대국용 풀(:mod:`app.engine_pool`)의 슬롯을 전혀 건드리지 않는다.

* 대국자 슬롯을 쓰면 그 슬롯의 GTP 국면을 지우게 되어 다음 착수가 재시드 경로로
  느려지고, 명령 단위 락이라 착수 도중 끼어들면 AI 응수가 틀린 국면에서 나올 수
  있다(이슈 #110). 별도 프로세스 하나를 따로 두고, 분석 한 번(국면 세팅 + 분석)
  전체를 이 모듈의 락으로 묶는다.
* DB에 아무것도 쓰지 않는다 — ``AnalysisCache``는 대국자 복기 분석 캐시라 쓰면
  흔적이 남는다. 결과는 프로세스 메모리 LRU에만 둔다.
* 엔진은 처음 요청 때 띄우고, ``idle_sec`` 동안 안 쓰면 내려서 메모리를 돌려준다.
"""
from __future__ import annotations

import asyncio
import time
from collections import OrderedDict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import cast

import structlog

from app.core.katago.adapter import KataGoAdapter
from app.core.katago.strength import StrengthConfig
from app.core.rules.board import BLACK
from app.core.rules.engine import GameState

log = structlog.get_logger()

# 형세판단 한 번에 쓰는 탐색량 — 대국자 '예상 형세'(64)와 복기 분석(100) 사이.
ANALYZE_VISITS = 80
_CACHE_MAX = 512


@dataclass(frozen=True)
class AdminEstimate:
    winrate_black: float
    score_lead_black: float
    ownership: tuple[float, ...]  # row-major, 흑 기준 [-1, 1]


_adapter: KataGoAdapter | None = None
_lock: asyncio.Lock | None = None
_last_used: float = 0.0
_cache: OrderedDict[tuple[int, str], AdminEstimate] = OrderedDict()
_factory: Callable[[], KataGoAdapter] | None = None


def set_factory(factory: Callable[[], KataGoAdapter] | None) -> None:
    """테스트용: 엔진 생성기를 바꾼다(None이면 설정값 기준 기본)."""
    global _factory
    _factory = factory


def reset() -> None:
    """테스트용: 전역 상태를 비운다. 락은 테스트마다 다른 이벤트 루프라 새로 만든다."""
    global _adapter, _lock, _last_used
    _adapter = None
    _lock = None
    _last_used = 0.0
    _cache.clear()


def _make_adapter() -> KataGoAdapter:
    if _factory is not None:
        return _factory()
    from app.config import settings
    from app.core.katago.mock import MockKataGoAdapter

    factory = cast(
        Callable[[], KataGoAdapter],
        MockKataGoAdapter if settings.katago_mock else KataGoAdapter,
    )
    adapter = factory()
    # stderr 로그 경로의 {slot} 토큰 — 대국 슬롯(0~3) 로그와 섞이지 않게.
    adapter.slot_label = "admin"
    return adapter


def _get_lock() -> asyncio.Lock:
    global _lock
    if _lock is None:
        _lock = asyncio.Lock()
    return _lock


def cache_key(game_id: int, signature: str) -> tuple[int, str]:
    return (game_id, signature)


def cached(game_id: int, signature: str) -> AdminEstimate | None:
    key = cache_key(game_id, signature)
    hit = _cache.get(key)
    if hit is not None:
        _cache.move_to_end(key)
    return hit


async def estimate(
    *,
    game_id: int,
    signature: str,
    board_size: int,
    komi: float,
    handicap_stones: Sequence[str],
    plays: Sequence[tuple[str, str]],
    state: GameState,
    profile: StrengthConfig,
) -> AdminEstimate:
    """전용 엔진에 국면을 세팅하고 형세를 읽는다. 결과는 흑 기준으로 돌려준다."""
    global _adapter, _last_used
    hit = cached(game_id, signature)
    if hit is not None:
        return hit

    async with _get_lock():
        hit = cached(game_id, signature)
        if hit is not None:
            return hit
        if _adapter is None:
            _adapter = _make_adapter()
        adapter = _adapter
        await adapter.start()
        await adapter.clear_board()
        await adapter.set_boardsize(board_size)
        await adapter.set_komi(komi)
        await adapter.set_profile(profile)
        for coord in handicap_stones:
            await adapter.play(BLACK, coord)
        for color, coord in plays:
            await adapter.play(color, coord)
        result = await adapter.analyze(side=state.to_move, max_visits=ANALYZE_VISITS)
        _last_used = time.monotonic()

    # analyze는 둘 차례 기준 승률·집차를 준다 — 흑 기준으로 맞춘다.
    wr = float(result.winrate)
    sl = float(result.score_lead)
    if state.to_move == BLACK:
        wr_black, sl_black = wr, sl
    else:
        wr_black, sl_black = 1.0 - wr, -sl
    out = AdminEstimate(
        winrate_black=wr_black,
        score_lead_black=sl_black,
        ownership=tuple(result.ownership),
    )
    _cache[cache_key(game_id, signature)] = out
    while len(_cache) > _CACHE_MAX:
        _cache.popitem(last=False)
    return out


async def stop_if_idle(idle_sec: float, *, now: float | None = None) -> bool:
    """``idle_sec`` 넘게 안 쓴 엔진을 내린다. 내렸으면 True."""
    global _adapter
    if _adapter is None:
        return False
    t = time.monotonic() if now is None else now
    if t - _last_used < idle_sec:
        return False
    async with _get_lock():
        if _adapter is None:
            return False
        try:
            await _adapter.stop()
        finally:
            _adapter = None
    log.info("admin_analysis.engine_stopped", idle_sec=idle_sec)
    return True


async def run_idle_loop(*, interval_sec: float, idle_sec: float) -> None:
    while True:
        await asyncio.sleep(interval_sec)
        try:
            await stop_if_idle(idle_sec)
        except Exception:  # 루프는 죽지 않게
            log.exception("admin_analysis.idle_stop_failed")


async def stop() -> None:
    """앱 종료 시 엔진을 내린다."""
    global _adapter
    if _adapter is not None:
        try:
            await _adapter.stop()
        finally:
            _adapter = None
