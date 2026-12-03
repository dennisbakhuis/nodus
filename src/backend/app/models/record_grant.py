import enum
import uuid
from datetime import UTC, datetime
from typing import ClassVar

from sqlalchemy import Index, UniqueConstraint
from sqlmodel import Field, SQLModel


class GrantLevel(enum.StrEnum):
    """Edit level a grant gives a user on one record."""

    Owner = "owner"
    Editor = "editor"


class RecordGrant(SQLModel, table=True):
    """Per-record edit right for one user, independent of the user's role.

    Generic on purpose: ``record_type`` names the kind of record (``"project"``,
    later ``"technology"``) and ``record_id`` holds its id as a string.
    ``granted_by_id`` is nullable and paired with a name snapshot because the
    synthetic admin of auth mode ``disabled`` has no user row.
    """

    __tablename__: ClassVar[str] = "record_grant"
    __table_args__ = (
        UniqueConstraint("record_type", "record_id", "user_id", name="uq_record_grant"),
        Index("ix_record_grant_record", "record_type", "record_id"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    record_type: str
    record_id: str = Field(index=True)
    user_id: uuid.UUID = Field(foreign_key="user.id", index=True, ondelete="CASCADE")
    level: str
    granted_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    granted_by_name: str | None = Field(default=None)
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
