import enum
import uuid
from datetime import UTC, datetime
from typing import ClassVar

from sqlalchemy import Index, Text, UniqueConstraint, text
from sqlmodel import Field, SQLModel


class MethodVersionStatus(enum.StrEnum):
    """Life cycle of a method version: edited as a draft, published once, retired on the next."""

    Draft = "draft"
    Published = "published"
    Retired = "retired"


class Method(SQLModel, table=True):
    """A method projects can run on; its content lives in its versions.

    ``name`` and ``description`` follow the ``meta`` of the published version so
    lists need not parse a definition.
    """

    __tablename__: ClassVar[str] = "method"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    key: str = Field(unique=True, index=True)
    name: str
    description: str | None = Field(default=None)
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    archived_at: datetime | None = Field(default=None)


class MethodVersion(SQLModel, table=True):
    """One numbered version of a method, holding the definition as JSON text.

    A method has at most one draft and at most one published version; the
    partial unique index ``ux_method_version_one_active`` enforces that on
    SQLite and Postgres alike, because NULLs never collide in a unique index.
    """

    __tablename__: ClassVar[str] = "method_version"
    __table_args__ = (
        UniqueConstraint("method_id", "version", name="uq_method_version"),
        Index(
            "ux_method_version_one_active",
            "method_id",
            text("(CASE WHEN status IN ('draft', 'published') THEN status END)"),
            unique=True,
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    method_id: uuid.UUID = Field(foreign_key="method.id", index=True, ondelete="CASCADE")
    version: int
    status: str = Field(index=True)
    label: str | None = Field(default=None)
    change_summary: str | None = Field(default=None)
    definition: str = Field(sa_type=Text)
    schema_version: int
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    created_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    created_by_name: str | None = Field(default=None)
    published_at: datetime | None = Field(default=None)
    published_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    published_by_name: str | None = Field(default=None)


class AuthorityBinding(SQLModel, table=True):
    """Binds a team authority of a method to a team of this deployment."""

    __tablename__: ClassVar[str] = "authority_binding"
    __table_args__ = (UniqueConstraint("method_id", "authority_key", name="uq_authority_binding"),)

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    method_id: uuid.UUID = Field(foreign_key="method.id", index=True, ondelete="CASCADE")
    authority_key: str
    team_id: uuid.UUID = Field(foreign_key="team.id", index=True, ondelete="CASCADE")
