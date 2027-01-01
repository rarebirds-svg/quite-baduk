# 대국 시간 제한 — 기본시간 + 초읽기. 사용자 차례가 시작된 시각과 그때의 잔여를 저장한다.
# 기존 대국은 전부 NULL(시계 없음)로 남아 1시간 무착수 규칙(app/stale_games.py)만 적용된다.
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0025"
down_revision: str | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("games") as batch:
        batch.add_column(sa.Column("time_control", sa.String(16), nullable=True))
        batch.add_column(sa.Column("clock_main_ms", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("clock_periods", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("clock_started_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("games") as batch:
        batch.drop_column("clock_started_at")
        batch.drop_column("clock_periods")
        batch.drop_column("clock_main_ms")
        batch.drop_column("time_control")
