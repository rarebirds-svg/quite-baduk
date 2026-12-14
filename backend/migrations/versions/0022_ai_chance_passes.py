# AI 찬스 사용권 — 계정에 붙는 추가 횟수(5·10·30·100회)·무제한 사용권 테이블을 만들고,
# 이미 있는 계정에 첫 무료 50회 사용권(welcome_50)을 한 장씩 넣는다(주문 번호 welcome:<id>).
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "ai_chance_passes",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "account_id",
            sa.Integer(),
            sa.ForeignKey("accounts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("product", sa.String(32), nullable=False),
        sa.Column("granted", sa.Integer(), nullable=True),
        sa.Column("remaining", sa.Integer(), nullable=True),
        sa.Column("expires_at", sa.DateTime(), nullable=True),
        sa.Column("source", sa.String(16), nullable=False, server_default="purchase"),
        sa.Column("order_ref", sa.String(128), nullable=True, unique=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
    )
    op.create_index("ix_ai_chance_passes_account_id", "ai_chance_passes", ["account_id"])
    op.execute(
        """
        INSERT INTO ai_chance_passes
            (account_id, product, granted, remaining, source, order_ref, created_at)
        SELECT id, 'welcome_50', 50, 50, 'grant', 'welcome:' || id, CURRENT_TIMESTAMP
        FROM accounts
        """
    )


def downgrade() -> None:
    op.drop_index("ix_ai_chance_passes_account_id", table_name="ai_chance_passes")
    op.drop_table("ai_chance_passes")
