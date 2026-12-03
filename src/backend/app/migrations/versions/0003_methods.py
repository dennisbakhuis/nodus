"""Add method, method_version and authority_binding tables.

A method holds numbered versions whose definition is stored as JSON text; at
most one draft and one published version per method, enforced by the partial
unique index ``ux_method_version_one_active``. An authority binding ties a team
authority of a method to a team of this deployment. Every table is guarded,
because ``create_all`` may already have built it (see ``app/migrations/README.md``).

Revision ID: 0003_methods
Revises: 0002_teams_and_record_grants
Create Date: 2026-12-03 15:40:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from app.migrations.helpers import drop_table_if_exists, table_exists

revision: str = "0003_methods"
down_revision: str | Sequence[str] | None = "0002_teams_and_record_grants"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create the three tables and their indexes when they do not exist yet."""
    if not table_exists("method"):
        op.create_table(
            "method",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("key", sa.String(), nullable=False),
            sa.Column("name", sa.String(), nullable=False),
            sa.Column("description", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("archived_at", sa.DateTime(), nullable=True),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index(op.f("ix_method_key"), "method", ["key"], unique=True)

    if not table_exists("method_version"):
        op.create_table(
            "method_version",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("method_id", sa.Uuid(), nullable=False),
            sa.Column("version", sa.Integer(), nullable=False),
            sa.Column("status", sa.String(), nullable=False),
            sa.Column("label", sa.String(), nullable=True),
            sa.Column("change_summary", sa.String(), nullable=True),
            sa.Column("definition", sa.Text(), nullable=False),
            sa.Column("schema_version", sa.Integer(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("created_by_id", sa.Uuid(), nullable=True),
            sa.Column("created_by_name", sa.String(), nullable=True),
            sa.Column("published_at", sa.DateTime(), nullable=True),
            sa.Column("published_by_id", sa.Uuid(), nullable=True),
            sa.Column("published_by_name", sa.String(), nullable=True),
            sa.ForeignKeyConstraint(["created_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["method_id"], ["method.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["published_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("method_id", "version", name="uq_method_version"),
        )
        op.create_index(
            op.f("ix_method_version_method_id"), "method_version", ["method_id"], unique=False
        )
        op.create_index(
            op.f("ix_method_version_status"), "method_version", ["status"], unique=False
        )
        op.create_index(
            "ux_method_version_one_active",
            "method_version",
            [
                "method_id",
                sa.text("(CASE WHEN status IN ('draft', 'published') THEN status END)"),
            ],
            unique=True,
        )

    if not table_exists("authority_binding"):
        op.create_table(
            "authority_binding",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("method_id", sa.Uuid(), nullable=False),
            sa.Column("authority_key", sa.String(), nullable=False),
            sa.Column("team_id", sa.Uuid(), nullable=False),
            sa.ForeignKeyConstraint(["method_id"], ["method.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["team_id"], ["team.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("method_id", "authority_key", name="uq_authority_binding"),
        )
        op.create_index(
            op.f("ix_authority_binding_method_id"),
            "authority_binding",
            ["method_id"],
            unique=False,
        )
        op.create_index(
            op.f("ix_authority_binding_team_id"), "authority_binding", ["team_id"], unique=False
        )


def downgrade() -> None:
    """Drop the three tables; their indexes go with them."""
    drop_table_if_exists("authority_binding")
    drop_table_if_exists("method_version")
    drop_table_if_exists("method")
