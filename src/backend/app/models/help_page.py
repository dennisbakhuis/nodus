"""Admin overrides of the help pages bundled with the frontend, and their history.

The bundled markdown is the default and the backend never sees it; a row in
``help_page`` replaces it until an admin resets the page, which deletes the row.
"""

import enum
import uuid
from datetime import UTC, datetime
from typing import ClassVar

from sqlalchemy import Text
from sqlmodel import Field, SQLModel


def _now() -> datetime:
    return datetime.now(UTC)


class HelpPageAction(enum.StrEnum):
    """What a revision records: a save of the override or a reset to the default."""

    Saved = "saved"
    Reset = "reset"


class HelpPage(SQLModel, table=True):
    """The current override of one help page, keyed by the page slug.

    ``base_hash`` is the hash the client computed of the bundled default the
    admin edited from, so a later change of the default can be detected.
    """

    __tablename__: ClassVar[str] = "help_page"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    slug: str = Field(unique=True, index=True)
    markdown: str = Field(sa_type=Text)
    base_hash: str | None = Field(default=None)
    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime = Field(default_factory=_now)
    updated_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    updated_by_name: str | None = Field(default=None)


class HelpPageRevision(SQLModel, table=True):
    """One save or reset of a help page; the newest few per slug are kept.

    A reset keeps the text it removed, so restoring it undoes the reset.
    ``number`` counts up per slug and orders revisions saved in the same instant.
    """

    __tablename__: ClassVar[str] = "help_page_revision"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    slug: str = Field(index=True)
    number: int
    action: str
    markdown: str = Field(sa_type=Text)
    base_hash: str | None = Field(default=None)
    saved_at: datetime = Field(default_factory=_now)
    saved_by_id: uuid.UUID | None = Field(default=None, foreign_key="user.id", ondelete="SET NULL")
    saved_by_name: str | None = Field(default=None)
