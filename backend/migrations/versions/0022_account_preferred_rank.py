# accounts.preferred_ai_rank — 구글 계정 사용자가 새 대국에서 마지막으로 고른 '급수'(AI 상대 기력).
# 다른 기기·재접속 시 새 대국 화면 기본값으로 쓴다. 기존 계정은 계정에 귀속된 가장 최근
# 대국의 ai_rank로 채운다(대국이 없으면 NULL → 화면 기본값 5k 유지).
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("accounts") as batch:
        batch.add_column(sa.Column("preferred_ai_rank", sa.String(8), nullable=True))
    op.execute(
        """
        UPDATE accounts SET preferred_ai_rank = (
            SELECT g.ai_rank FROM games g
            WHERE g.account_id = accounts.id
            ORDER BY g.started_at DESC, g.id DESC
            LIMIT 1
        )
        """
    )


def downgrade() -> None:
    with op.batch_alter_table("accounts") as batch:
        batch.drop_column("preferred_ai_rank")
