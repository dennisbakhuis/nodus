"""Add the help page overrides and their revision history.

Revision ID: 0007_help_page
Revises: 0006_project_initiative
Create Date: 2026-12-07 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from app.migrations.helpers import drop_table_if_exists, table_exists

revision: str = "0007_help_page"
down_revision: str | Sequence[str] | None = "0006_project_initiative"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create ``help_page`` and ``help_page_revision``."""
    if not table_exists("help_page"):
        op.create_table(
            "help_page",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("slug", sa.String(), nullable=False),
            sa.Column("markdown", sa.Text(), nullable=False),
            sa.Column("base_hash", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("updated_by_id", sa.Uuid(), nullable=True),
            sa.Column("updated_by_name", sa.String(), nullable=True),
            sa.ForeignKeyConstraint(["updated_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index(op.f("ix_help_page_slug"), "help_page", ["slug"], unique=True)

    if not table_exists("help_page_revision"):
        op.create_table(
            "help_page_revision",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("slug", sa.String(), nullable=False),
            sa.Column("number", sa.Integer(), nullable=False),
            sa.Column("action", sa.String(), nullable=False),
            sa.Column("markdown", sa.Text(), nullable=False),
            sa.Column("base_hash", sa.String(), nullable=True),
            sa.Column("saved_at", sa.DateTime(), nullable=False),
            sa.Column("saved_by_id", sa.Uuid(), nullable=True),
            sa.Column("saved_by_name", sa.String(), nullable=True),
            sa.ForeignKeyConstraint(["saved_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index(
            op.f("ix_help_page_revision_slug"), "help_page_revision", ["slug"], unique=False
        )


def downgrade() -> None:
    """Drop both tables."""
    drop_table_if_exists("help_page_revision")
    drop_table_if_exists("help_page")
