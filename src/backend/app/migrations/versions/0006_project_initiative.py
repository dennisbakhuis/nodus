"""Add the link table between projects and initiatives.

Revision ID: 0006_project_initiative
Revises: 0005_proposals_and_decisions
Create Date: 2026-12-03 18:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from app.migrations.helpers import drop_table_if_exists, table_exists

revision: str = "0006_project_initiative"
down_revision: str | Sequence[str] | None = "0005_proposals_and_decisions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create ``project_initiative``."""
    if not table_exists("project_initiative"):
        op.create_table(
            "project_initiative",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("project_id", sa.Uuid(), nullable=False),
            sa.Column("initiative_id", sa.Uuid(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("created_by_id", sa.Uuid(), nullable=True),
            sa.Column("created_by_name", sa.String(), nullable=True),
            sa.ForeignKeyConstraint(["project_id"], ["project.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["initiative_id"], ["initiative.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["created_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("project_id", "initiative_id", name="uq_project_initiative"),
        )
        op.create_index(
            op.f("ix_project_initiative_project_id"), "project_initiative", ["project_id"]
        )
        op.create_index(
            op.f("ix_project_initiative_initiative_id"), "project_initiative", ["initiative_id"]
        )


def downgrade() -> None:
    """Drop ``project_initiative``."""
    drop_table_if_exists("project_initiative")
