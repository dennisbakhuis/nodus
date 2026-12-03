"""Add team, team_member and record_grant tables.

Teams are named sets of user accounts; record grants give one user owner or
editor rights on one record of a given type. Every table is guarded, because
``create_all`` may already have built it (see ``app/migrations/README.md``).

Revision ID: 0002_teams_and_record_grants
Revises: 0001_baseline
Create Date: 2026-12-03 15:17:23.858082
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from app.migrations.helpers import drop_table_if_exists, table_exists

revision: str = "0002_teams_and_record_grants"
down_revision: str | Sequence[str] | None = "0001_baseline"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create the three tables and their indexes when they do not exist yet."""
    if not table_exists("team"):
        op.create_table(
            "team",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("key", sa.String(), nullable=False),
            sa.Column("name", sa.String(), nullable=False),
            sa.Column("description", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index(op.f("ix_team_key"), "team", ["key"], unique=True)
        op.create_index(op.f("ix_team_name"), "team", ["name"], unique=True)

    if not table_exists("record_grant"):
        op.create_table(
            "record_grant",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("record_type", sa.String(), nullable=False),
            sa.Column("record_id", sa.String(), nullable=False),
            sa.Column("user_id", sa.Uuid(), nullable=False),
            sa.Column("level", sa.String(), nullable=False),
            sa.Column("granted_by_id", sa.Uuid(), nullable=True),
            sa.Column("granted_by_name", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(["granted_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["user_id"], ["user.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("record_type", "record_id", "user_id", name="uq_record_grant"),
        )
        op.create_index(
            "ix_record_grant_record", "record_grant", ["record_type", "record_id"], unique=False
        )
        op.create_index(
            op.f("ix_record_grant_record_id"), "record_grant", ["record_id"], unique=False
        )
        op.create_index(op.f("ix_record_grant_user_id"), "record_grant", ["user_id"], unique=False)

    if not table_exists("team_member"):
        op.create_table(
            "team_member",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("team_id", sa.Uuid(), nullable=False),
            sa.Column("user_id", sa.Uuid(), nullable=False),
            sa.Column("added_at", sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(["team_id"], ["team.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["user_id"], ["user.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("team_id", "user_id", name="uq_team_member"),
        )
        op.create_index(op.f("ix_team_member_team_id"), "team_member", ["team_id"], unique=False)
        op.create_index(op.f("ix_team_member_user_id"), "team_member", ["user_id"], unique=False)


def downgrade() -> None:
    """Drop the three tables; their indexes go with them."""
    drop_table_if_exists("team_member")
    drop_table_if_exists("record_grant")
    drop_table_if_exists("team")
