"""Add ``level``, ``suspended_at`` and ``suspended_reason`` to ``api_key``.

Existing keys keep working: each gets the level of its owner's current role
(``public_reader`` owners get ``reader``, which their role caps anyway), and a
key without an expiry gets one ``NODUS_API_KEY_MAX_DAYS`` after the upgrade.

Revision ID: 0010_api_key_level_and_suspension
Revises: 0009_proposal_edited_at
Create Date: 2026-12-15 12:00:00.000000
"""

from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

import sqlalchemy as sa
from alembic import op

from app import config
from app.migrations.helpers import column_exists

revision: str = "0010_api_key_level_and_suspension"
down_revision: str | Sequence[str] | None = "0009_proposal_edited_at"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_KEY_LEVELS = ("reader", "writer", "admin")


def _backfill() -> None:
    """Give existing keys their owner's level and an expiry when they have none."""
    bind = op.get_bind()
    api_key = sa.table(
        "api_key",
        sa.column("id", sa.Uuid()),
        sa.column("user_id", sa.Uuid()),
        sa.column("level", sa.String()),
        sa.column("expires_at", sa.DateTime()),
    )
    user = sa.table("user", sa.column("id", sa.Uuid()), sa.column("role", sa.String()))
    role_by_user = {row.id: row.role for row in bind.execute(sa.select(user.c.id, user.c.role))}
    for row in bind.execute(sa.select(api_key.c.id, api_key.c.user_id)).all():
        role = role_by_user.get(row.user_id, "reader")
        level = role if role in _KEY_LEVELS else "reader"
        bind.execute(api_key.update().where(api_key.c.id == row.id).values(level=level))
    default_expiry = datetime.now(UTC) + timedelta(days=config.api_key_max_days())
    bind.execute(
        api_key.update().where(api_key.c.expires_at.is_(None)).values(expires_at=default_expiry)
    )


def upgrade() -> None:
    """Add the columns and backfill ``level`` and ``expires_at`` of existing keys."""
    added_level = False
    with op.batch_alter_table("api_key") as batch:
        if not column_exists("api_key", "level"):
            batch.add_column(
                sa.Column("level", sa.String(), nullable=False, server_default="reader")
            )
            added_level = True
        if not column_exists("api_key", "suspended_at"):
            batch.add_column(sa.Column("suspended_at", sa.DateTime(), nullable=True))
        if not column_exists("api_key", "suspended_reason"):
            batch.add_column(sa.Column("suspended_reason", sa.String(), nullable=True))
    if added_level:
        _backfill()


def downgrade() -> None:
    """Drop the added columns."""
    with op.batch_alter_table("api_key") as batch:
        for column in ("suspended_reason", "suspended_at", "level"):
            if column_exists("api_key", column):
                batch.drop_column(column)
