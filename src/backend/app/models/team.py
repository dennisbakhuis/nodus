import uuid
from datetime import UTC, datetime
from typing import ClassVar

from sqlalchemy import UniqueConstraint
from sqlmodel import Field, SQLModel


class Team(SQLModel, table=True):
    """Named set of user accounts, managed by admins (e.g. a decision board).

    ``key`` is a slug derived from the name at creation and never changes, so
    configuration elsewhere can refer to the team even after a rename.
    """

    __tablename__: ClassVar[str] = "team"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    key: str = Field(unique=True, index=True)
    name: str = Field(unique=True, index=True)
    description: str | None = Field(default=None)
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class TeamMember(SQLModel, table=True):
    """Membership of one user in one team; a user can belong to several teams."""

    __tablename__: ClassVar[str] = "team_member"
    __table_args__ = (UniqueConstraint("team_id", "user_id", name="uq_team_member"),)

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    team_id: uuid.UUID = Field(foreign_key="team.id", index=True, ondelete="CASCADE")
    user_id: uuid.UUID = Field(foreign_key="user.id", index=True, ondelete="CASCADE")
    added_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
