# 관전자 현황 — 관전 화면 하트비트를 메모리에 모아 대국별 관전자 목록을 만든다.
"""관전자 현황(presence) 저장소.

관전 화면은 WebSocket이 아니라 폴링이라 "지금 보고 있는 사람"을 알 길이
하트비트뿐이다. 클라이언트가 ``HEARTBEAT_SEC`` 간격으로 핑을 보내고,
``TTL_SEC`` 동안 핑이 없으면 떠난 것으로 본다.

운영 uvicorn은 ``--workers 1``이라 프로세스 메모리로 충분하다. 재시작하면
목록이 비지만 다음 하트비트(수 초)에 다시 찬다 — DB에 남길 가치가 없다.

관전자 식별: 닉네임 세션이 있으면 ``s:<session_id>``, 없으면 브라우저 탭이
만든 임의 ID ``a:<viewer_id>``. 같은 세션이 탭을 여러 개 열어도 한 명으로 센다.
"""
from __future__ import annotations

import time
from dataclasses import dataclass

HEARTBEAT_SEC = 10
TTL_SEC = 25
# 한 대국에 붙을 수 있는 관전자 항목 상한 — 임의 viewer_id 난사로 메모리가
# 무한히 늘지 않게 막는다. 상한을 넘기면 가장 오래된 항목부터 버린다.
MAX_VIEWERS_PER_GAME = 500


@dataclass
class _Viewer:
    nickname: str | None  # None = 익명(세션 없음)
    country: str | None
    last_seen: float


# game_id → viewer_key → _Viewer
_presence: dict[int, dict[str, _Viewer]] = {}


def _prune(game_id: int, now: float) -> dict[str, _Viewer]:
    viewers = _presence.get(game_id)
    if viewers is None:
        return {}
    cutoff = now - TTL_SEC
    for key in [k for k, v in viewers.items() if v.last_seen < cutoff]:
        del viewers[key]
    if not viewers:
        del _presence[game_id]
        return {}
    return viewers


def touch(
    game_id: int,
    viewer_key: str,
    *,
    nickname: str | None,
    country: str | None,
    now: float | None = None,
) -> None:
    """관전자 하트비트를 기록한다."""
    ts = time.monotonic() if now is None else now
    viewers = _prune(game_id, ts)
    if not viewers:
        viewers = _presence.setdefault(game_id, {})
    viewers[viewer_key] = _Viewer(nickname=nickname, country=country, last_seen=ts)
    if len(viewers) > MAX_VIEWERS_PER_GAME:
        oldest = sorted(viewers.items(), key=lambda kv: kv[1].last_seen)
        for key, _ in oldest[: len(viewers) - MAX_VIEWERS_PER_GAME]:
            del viewers[key]


def leave(game_id: int, viewer_key: str) -> None:
    """관전 화면을 떠날 때 즉시 목록에서 뺀다(TTL을 기다리지 않음)."""
    viewers = _presence.get(game_id)
    if viewers is None:
        return
    viewers.pop(viewer_key, None)
    if not viewers:
        del _presence[game_id]


@dataclass(frozen=True)
class ViewerSnapshot:
    key: str
    nickname: str | None
    country: str | None


def snapshot(game_id: int, *, now: float | None = None) -> list[ViewerSnapshot]:
    """현재 관전자 목록 — 먼저 들어온 순서(딕셔너리 삽입 순서)."""
    ts = time.monotonic() if now is None else now
    viewers = _prune(game_id, ts)
    return [
        ViewerSnapshot(key=k, nickname=v.nickname, country=v.country)
        for k, v in viewers.items()
    ]


def count(game_id: int, *, now: float | None = None) -> int:
    ts = time.monotonic() if now is None else now
    return len(_prune(game_id, ts))


def reset() -> None:
    """테스트용 — 전체 비우기."""
    _presence.clear()
