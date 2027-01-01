from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.core.clock import TimeControl
from app.schemas.datetime_utc import UtcDatetime

Rank = Literal[
    "9k", "8k", "7k", "6k", "5k", "4k", "3k", "2k", "1k",
    "1d", "2d", "3d", "4d", "5d", "6d", "7d", "8d", "9d",
]
AiStyle = Literal[
    "balanced",
    "territorial",
    "influence",
    "combative",
    "speed",
    "classical",
    "rustic",
]


class CreateGameRequest(BaseModel):
    ai_rank: Rank
    ai_style: AiStyle = "balanced"
    ai_player: str | None = None
    handicap: int = Field(ge=0, le=9)
    user_color: Literal["black", "white"] = "black"
    board_size: Literal[9, 13, 19] = 19
    user_rank: Rank | None = None
    # 기본시간 배속(빠르게 절반·보통·느긋하게 2배). 어드민 대국은 서버가 무제한으로 바꾼다.
    time_control: TimeControl = "normal"


class GameSummary(BaseModel):
    id: int
    ai_rank: str
    ai_style: str = "balanced"
    ai_player: str | None = None
    handicap: int
    board_size: int
    komi: float
    user_color: str
    status: str
    result: str | None
    winner: str | None
    move_count: int
    undo_count: int = 0
    hint_count: int = 0
    estimate_count: int = 0
    user_nickname: str | None = None
    user_rank: str | None = None
    user_country: str | None = None
    started_at: UtcDatetime
    finished_at: UtcDatetime | None


class MoveEntry(BaseModel):
    move_number: int
    color: str
    coord: str | None
    captures: int
    is_undone: bool


class AiChanceInfo(BaseModel):
    unlimited: bool
    free_per_game: int
    free_remaining: int
    pass_remaining: int
    # 이 대국에서 지금 더 쓸 수 있는 횟수(무료 + 사용권). None = 무제한.
    remaining: int | None


class GameDetail(GameSummary):
    moves: list[MoveEntry]
    # 요청한 세션 기준 AI 찬스(힌트) 상태. 대국 당사자가 아니면 None.
    ai_chance: AiChanceInfo | None = None
    # 같은 기준의 예상 형세 상태(무료 횟수는 따로, 사용권은 AI 찬스와 공유).
    estimate_chance: AiChanceInfo | None = None


class HintMove(BaseModel):
    move: str
    winrate: float
    visits: int


class HintResponse(BaseModel):
    hints: list[HintMove]
    # 이번 사용을 반영한 AI 찬스 상태.
    ai_chance: AiChanceInfo | None = None


class AnalysisResponse(BaseModel):
    winrate: float
    top_moves: list[HintMove]
    ownership: list[float]
