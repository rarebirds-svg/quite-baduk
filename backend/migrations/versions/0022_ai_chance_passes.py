# AI 찬스 사용권 — 계정에 붙는 추가 횟수(5·10·30·100회)·무제한 사용권. 새 테이블만 만든다.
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


def downgrade() -> None:
    op.drop_index("ix_ai_chance_passes_account_id", table_name="ai_chance_passes")
    op.drop_table("ai_chance_passes")
