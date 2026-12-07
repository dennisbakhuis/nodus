"""Strategic priorities kept by admins, and the projects that contribute to them."""

import uuid
from datetime import UTC, datetime
from typing import ClassVar

from sqlalchemy import Text, UniqueConstraint
from sqlmodel import Field, SQLModel


def _now() -> datetime:
    return datetime.now(UTC)


class StrategicPriority(SQLModel, table=True):
    """One entry of the managed list of strategic priorities.

    An archived priority stays linked to its projects but takes no new links.
    """

    __tablename__: ClassVar[str] = "strategic_priority"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    key: str = Field(unique=True, index=True)
    name: str = Field(unique=True)
    description: str = Field(default="", sa_type=Text)
    sort_order: int = Field(default=0)
    archived_at: datetime | None = Field(default=None)
    created_at: datetime = Field(default_factory=_now)


class ProjectStrategicPriority(SQLModel, table=True):
    """A project's link to a strategic priority, with a short line on its contribution."""

    __tablename__: ClassVar[str] = "project_strategic_priority"
    __table_args__ = (
        UniqueConstraint("project_id", "priority_id", name="uq_project_strategic_priority"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    project_id: uuid.UUID = Field(foreign_key="project.id", index=True, ondelete="CASCADE")
    priority_id: uuid.UUID = Field(
        foreign_key="strategic_priority.id", index=True, ondelete="CASCADE"
    )
    contribution: str = Field(default="")
    created_at: datetime = Field(default_factory=_now)
