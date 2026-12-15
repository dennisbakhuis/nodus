import uuid
from datetime import datetime

from pydantic import BaseModel

from app.models.api_key import ApiKeyLevel


class ApiKeyRead(BaseModel):
    """Admin-surface API key record. Never includes the token hash or plaintext."""

    id: uuid.UUID
    name: str
    description: str | None
    token_prefix: str
    user_id: uuid.UUID
    owner_username: str
    level: str
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime | None
    revoked_at: datetime | None
    suspended_at: datetime | None = None
    suspended_reason: str | None = None

    model_config = {"from_attributes": True}


class ApiKeyCreate(BaseModel):
    """Request body to mint a new API key.

    ``level`` defaults to reader. Without ``expires_at`` the key gets the
    longest allowed lifetime.
    """

    name: str
    description: str | None = None
    user_id: uuid.UUID | None = None
    level: ApiKeyLevel = ApiKeyLevel.Reader
    expires_at: datetime | None = None


class ApiKeyCreateResponse(BaseModel):
    """Response from POST /api/manage/api-keys.

    ``token`` is the plaintext bearer credential. It is shown to the admin
    here and **never** retrievable again — there is no endpoint that returns
    it after this point.
    """

    api_key: ApiKeyRead
    token: str
