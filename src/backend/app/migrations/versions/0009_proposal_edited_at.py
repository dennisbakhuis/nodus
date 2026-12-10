"""Add ``edited_at`` to ``project_proposal`` for edits made after submission.

Revision ID: 0009_proposal_edited_at
Revises: 0008_strategic_priorities
Create Date: 2026-12-10 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from app.migrations.helpers import column_exists

revision: str = "0009_proposal_edited_at"
down_revision: str | Sequence[str] | None = "0008_strategic_priorities"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add the nullable ``project_proposal.edited_at`` column."""
    if not column_exists("project_proposal", "edited_at"):
        with op.batch_alter_table("project_proposal") as batch:
            batch.add_column(sa.Column("edited_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    """Drop ``project_proposal.edited_at``."""
    if column_exists("project_proposal", "edited_at"):
        with op.batch_alter_table("project_proposal") as batch:
            batch.drop_column("edited_at")
