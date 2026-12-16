"""AI 찬스 사용권 — 계정에 붙는 추가 횟수(5·10·30·100회) 또는 무제한 사용권.

대국마다 주는 무료 횟수를 다 쓰면 여기서 차감한다. 결제 기능은 아직 없고, 행은
나중에 결제 완료 처리(또는 운영자 지급)가 :func:`app.entitlements.grant_pass`로 만든다.
사용권은 세션이 아니라 계정에 붙는다 — 세션은 7일 유휴 뒤 지워지지만 산 횟수는
남아야 하므로, 사용권을 쓰려면 구글 계정 연동이 필요하다.
"""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class AiChancePass(Base):
    __tablename__ = "ai_chance_passes"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(
        ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # 상품 코드(entitlements.PASS_PRODUCTS의 키). 예: pass_10, pass_unlimited
    product: Mapped[str] = mapped_column(String(32), nullable=False)
    # 어느 기능에 쓰는 사용권인지: hint(AI 찬스) / estimate(예상 형세). 마이그레이션 0024.
    kind: Mapped[str] = mapped_column(
        String(16), nullable=False, default="hint", server_default="hint"
    )
    # 지급 횟수와 남은 횟수. 무제한 사용권은 둘 다 NULL.
    granted: Mapped[int | None] = mapped_column(Integer, nullable=True)
    remaining: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # 만료 시각(UTC). NULL이면 만료 없음.
    expires_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # purchase(결제) / grant(운영자 지급·이벤트)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="purchase")
    # 결제 주문 번호 등 외부 참조. 같은 주문이 두 번 지급되지 않게 유일.
    order_ref: Mapped[str | None] = mapped_column(String(128), nullable=True, unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
