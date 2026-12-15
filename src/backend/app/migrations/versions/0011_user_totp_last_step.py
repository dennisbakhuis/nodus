"""Add ``totp_last_step`` to ``user`` so a TOTP code is accepted only once.

Revision ID: 0011_user_totp_last_step
Revises: 0010_api_key_level_and_suspension
Create Date: 2026-12-15 13:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from app.migrations.helpers import column_exists

revision: str = "0011_user_totp_last_step"
down_revision: str | Sequence[str] | None = "0010_api_key_level_and_suspension"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add the nullable ``user.totp_last_step`` column."""
    if not column_exists("user", "totp_last_step"):
        with op.batch_alter_table("user") as batch:
            batch.add_column(sa.Column("totp_last_step", sa.Integer(), nullable=True))


def downgrade() -> None:
    """Drop ``user.totp_last_step``."""
    if column_exists("user", "totp_last_step"):
        with op.batch_alter_table("user") as batch:
            batch.drop_column("totp_last_step")
