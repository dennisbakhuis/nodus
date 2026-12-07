"""Add strategic priorities, their project links and the expected next decision date.

Revision ID: 0008_strategic_priorities
Revises: 0007_help_page
Create Date: 2026-12-07 18:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from app.migrations.helpers import (
    column_exists,
    create_index_if_missing,
    drop_table_if_exists,
    index_exists,
    table_exists,
)

revision: str = "0008_strategic_priorities"
down_revision: str | Sequence[str] | None = "0007_help_page"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create ``strategic_priority`` and ``project_strategic_priority``; add the date column."""
    if not table_exists("strategic_priority"):
        op.create_table(
            "strategic_priority",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("key", sa.String(), nullable=False),
            sa.Column("name", sa.String(), nullable=False),
            sa.Column("description", sa.Text(), nullable=False),
            sa.Column("sort_order", sa.Integer(), nullable=False),
            sa.Column("archived_at", sa.DateTime(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("name"),
        )
        op.create_index(
            op.f("ix_strategic_priority_key"), "strategic_priority", ["key"], unique=True
        )

    if not table_exists("project_strategic_priority"):
        op.create_table(
            "project_strategic_priority",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("project_id", sa.Uuid(), nullable=False),
            sa.Column("priority_id", sa.Uuid(), nullable=False),
            sa.Column("contribution", sa.String(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(["project_id"], ["project.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["priority_id"], ["strategic_priority.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("project_id", "priority_id", name="uq_project_strategic_priority"),
        )
        op.create_index(
            op.f("ix_project_strategic_priority_project_id"),
            "project_strategic_priority",
            ["project_id"],
        )
        op.create_index(
            op.f("ix_project_strategic_priority_priority_id"),
            "project_strategic_priority",
            ["priority_id"],
        )

    if not column_exists("project", "next_decision_date"):
        with op.batch_alter_table("project") as batch:
            batch.add_column(sa.Column("next_decision_date", sa.Date(), nullable=True))
    create_index_if_missing("ix_project_next_decision_date", "project", ["next_decision_date"])


def downgrade() -> None:
    """Drop both tables and the date column."""
    drop_table_if_exists("project_strategic_priority")
    drop_table_if_exists("strategic_priority")
    if index_exists("project", "ix_project_next_decision_date"):
        op.drop_index("ix_project_next_decision_date", table_name="project")
    if column_exists("project", "next_decision_date"):
        with op.batch_alter_table("project") as batch:
            batch.drop_column("next_decision_date")
