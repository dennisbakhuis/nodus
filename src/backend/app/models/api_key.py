import enum
import uuid
from datetime import UTC, datetime
from typing import ClassVar

from sqlmodel import Field, SQLModel


class ApiKeyLevel(enum.StrEnum):
    """Highest role an API key may act with; the owner's current role caps it further."""

    Reader = "reader"
    Writer = "writer"
    Admin = "admin"


class ApiKeySuspension(enum.StrEnum):
    """Why an API key is suspended. Each reason is lifted by its own event."""

    OwnerInactive = "owner_inactive"
    CreatorLostAdmin = "creator_lost_admin"
    EntraAccessLost = "entra_access_lost"
    CreatorEntraAccessLost = "creator_entra_access_lost"


class ApiKey(SQLModel, table=True):
    """Long-lived bearer credential for Agents / external tools.

    Distinct from `AuthSession` (short-lived login tokens). Tokens are stored
    only as SHA-256 hashes; the plaintext is shown to the admin exactly once,
    at creation. `token_prefix` (the first ~12 characters of the plaintext)
    is persisted alongside so the admin UI can identify keys without revealing
    the secret. Each key acts as the user identified by `user_id` with the
    lower of `level` and that user's role at request time. `revoked_at` is a
    soft-delete marker; `suspended_at` blocks the key until every reason in
    `suspended_reason` (comma-separated) is lifted.
    """

    __tablename__: ClassVar[str] = "api_key"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    token_hash: str = Field(unique=True, index=True)
    token_prefix: str
    user_id: uuid.UUID = Field(foreign_key="user.id", index=True)
    name: str
    description: str | None = None
    level: str = Field(
        default=ApiKeyLevel.Reader.value,
        sa_column_kwargs={"server_default": ApiKeyLevel.Reader.value},
    )
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    last_used_at: datetime | None = Field(default=None)
    expires_at: datetime | None = Field(default=None)
    revoked_at: datetime | None = Field(default=None)
    suspended_at: datetime | None = Field(default=None)
    suspended_reason: str | None = Field(default=None)
    created_by_user_id: uuid.UUID = Field(foreign_key="user.id")
