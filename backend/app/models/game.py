from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base

if TYPE_CHECKING:
    from app.models.session import Session


class Game(Base):
    __tablename__ = "games"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Nullable so a game row survives after its originating session is
    # deleted. This preserves the admin console's audit trail even when
    # users log out or get idle-purged. The display nickname is
    # independently snapshotted in `user_nickname` below.
    session_id: Mapped[int | None] = mapped_column(
        ForeignKey("sessions.id", ondelete="SET NULL"), nullable=True, index=True
    )
    ai_rank: Mapped[str] = mapped_column(String(8), nullable=False)
    ai_style: Mapped[str] = mapped_column(
        String(16), nullable=False, default="balanced", server_default="balanced"
    )
    ai_player: Mapped[str | None] = mapped_column(String(32), nullable=True)
    handicap: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    board_size: Mapped[int] = mapped_column(Integer, nullable=False)
    komi: Mapped[float] = mapped_column(Float, nullable=False, default=6.5)
    user_color: Mapped[str] = mapped_column(String(8), nullable=False)  # 'black' | 'white'
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="active"
    )  # active|finished|resigned|abandoned|suspended
    result: Mapped[str | None] = mapped_column(String(16), nullable=True)  # 'B+R', 'W+12.5'
    winner: Mapped[str | None] = mapped_column(String(8), nullable=True)  # 'user'|'ai'
    move_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    undo_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    hint_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # 예상 형세 사용 횟수(대국당 무료 한도 계산용, 마이그레이션 0024).
    estimate_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # Consecutive post-AI plies where the deep (200-visit) analysis said
    # AI winrate < 0.1%. Auto-resign only fires when the streak hits 7,
    # protecting against single-read noise and reflecting the UX
    # preference for "play to the end" over early concession.
    loss_streak: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # 시간 제한(마이그레이션 0025). time_control: fast|normal|slow|unlimited(어드민),
    # NULL = 시계 도입 전 대국. clock_*는 사용자 차례가 시작된 시각과 그때의 잔여이며,
    # clock_started_at이 NULL이면 시계가 멈춰 있다(계산은 app/core/clock.py).
    time_control: Mapped[str | None] = mapped_column(String(16), nullable=True)
    clock_main_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    clock_periods: Mapped[int | None] = mapped_column(Integer, nullable=True)
    clock_started_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    user_nickname: Mapped[str | None] = mapped_column(String(32), nullable=True)
    user_rank: Mapped[str | None] = mapped_column(String(8), nullable=True)
    # Snapshot of the session's country at game creation — survives session
    # deletion, mirroring the user_nickname snapshot rationale (migration 0008).
    user_country: Mapped[str | None] = mapped_column(String(2), nullable=True)
    started_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    sgf_cache: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 대국을 만든 세션의 계정(연동돼 있었다면). 세션이 만료·삭제돼도 같은
    # 계정으로 다시 연동한 새 세션이 이 대국을 자기 것으로 본다(app.ownership).
    # 퍼널 측정(migration 0021) — 세션 행이 지워져도 시작 세션(session_history)과 이어지게.
    session_history_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True, index=True
    )

    session: Mapped[Session] = relationship("Session", back_populates="games")
