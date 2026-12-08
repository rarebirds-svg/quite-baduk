# 퍼널 측정 — session_history에 국가·언어·마지막 활동 시각, games에 session_history_id.
# 세션 행은 7일 유휴 후 삭제되고 games.session_id도 NULL이 되므로, 퍼널(세션→첫 착수→
# 완주→재방문)은 삭제되지 않는 session_history 기준으로 잇는다. FK는 두지 않는다
# (session_history.session_id와 같은 이유 — 감사 행이 다른 행 삭제에 끌려가지 않게).
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("session_history") as batch:
        batch.add_column(sa.Column("country", sa.String(2), nullable=True))
        batch.add_column(sa.Column("locale", sa.String(8), nullable=True))
        batch.add_column(sa.Column("last_active_at", sa.DateTime(), nullable=True))
    with op.batch_alter_table("games") as batch:
        batch.add_column(sa.Column("session_history_id", sa.Integer(), nullable=True))
        batch.create_index("ix_games_session_history_id", ["session_history_id"])

    # 기존 데이터 보정(최선): 아직 살아 있는 세션의 대국·감사 행을 잇고 국가를 채운다.
    # 세션이 이미 지워진 옛 대국은 이을 수 없어 퍼널 집계에서 빠진다(배포 이후 기간부터 정확).
    op.execute(
        """
        UPDATE games SET session_history_id = (
            SELECT MAX(sh.id) FROM session_history sh
            WHERE sh.session_id = games.session_id AND sh.created_at <= games.started_at
        )
        WHERE session_id IS NOT NULL AND session_history_id IS NULL
        """
    )
    op.execute(
        """
        UPDATE session_history SET country = (
            SELECT s.country FROM sessions s WHERE s.id = session_history.session_id
        )
        WHERE ended_at IS NULL AND country IS NULL AND session_id IS NOT NULL
        """
    )


def downgrade() -> None:
    with op.batch_alter_table("games") as batch:
        batch.drop_index("ix_games_session_history_id")
        batch.drop_column("session_history_id")
    with op.batch_alter_table("session_history") as batch:
        batch.drop_column("last_active_at")
        batch.drop_column("locale")
        batch.drop_column("country")
