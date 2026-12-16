# 예상 형세 횟수 제한 — AI 찬스처럼 대국당 무료 3회, 넘으면 형세 판단 사용권에서 차감.
# - games.estimate_count: 대국마다 예상 형세를 쓴 횟수(기존 대국은 0).
# - ai_chance_passes.kind: 사용권이 어느 기능용인지(hint|estimate). 기존 행은 hint.
# - 이미 있는 계정에 형세 판단 50회권(estimate_welcome_50)을 한 장씩 넣는다
#   (주문 번호 estimate_welcome:<id>, 0022의 welcome_50 보충과 같은 방식).
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0024"
down_revision: str | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("games") as batch:
        batch.add_column(
            sa.Column("estimate_count", sa.Integer(), nullable=False, server_default="0")
        )
    with op.batch_alter_table("ai_chance_passes") as batch:
        batch.add_column(
            sa.Column("kind", sa.String(16), nullable=False, server_default="hint")
        )
    op.execute(
        """
        INSERT INTO ai_chance_passes
            (account_id, product, kind, granted, remaining, source, order_ref, created_at)
        SELECT id, 'estimate_welcome_50', 'estimate', 50, 50, 'grant',
               'estimate_welcome:' || id, CURRENT_TIMESTAMP
        FROM accounts
        WHERE NOT EXISTS (
            SELECT 1 FROM ai_chance_passes p
            WHERE p.order_ref = 'estimate_welcome:' || accounts.id
        )
        """
    )


def downgrade() -> None:
    op.execute("DELETE FROM ai_chance_passes WHERE kind = 'estimate'")
    with op.batch_alter_table("ai_chance_passes") as batch:
        batch.drop_column("kind")
    with op.batch_alter_table("games") as batch:
        batch.drop_column("estimate_count")
