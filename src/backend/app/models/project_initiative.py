"""Link between an innovation project and an initiative on a technology."""

import uuid
from datetime import UTC, datetime
from typing import ClassVar

from sqlalchemy import UniqueConstraint
from sqlmodel import Field, SQLModel


def _now() -> datetime:
    return datetime.now(UTC)


class ProjectInitiative(SQLModel, table=True):
    """A project that continues, or was started from, an initiative.

    The initiative row itself is never changed by the link.
    """

    __tablename__: ClassVar[str] = "project_initiative"
    __table_args__ = (
        UniqueConstraint("project_id", "initiative_id", name="uq_project_initiative"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    project_id: uuid.UUID = Field(foreign_key="project.id", index=True, ondelete="CASCADE")
    initiative_id: uuid.UUID = Field(foreign_key="initiative.id", index=True, ondelete="CASCADE")
    created_at: datetime = Field(default_factory=_now)
    created_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    created_by_name: str | None = Field(default=None)
