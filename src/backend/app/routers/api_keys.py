"""Self-service management of long-lived API keys.

API keys are bearer credentials with the ``ntr_`` prefix that act as the user
identified by ``user_id`` (typically a regular User row). A key carries a
``level`` (reader, writer or admin) and acts with the lower of that level and
the owner's role at request time. The plaintext token is returned exactly once,
in the POST response; afterwards only the SHA-256 ``token_hash`` and a short
``token_prefix`` are persisted. Revocation is a soft delete. Every key expires,
at most ``NODUS_API_KEY_MAX_DAYS`` after it is created.

Writers may manage their own keys. Minting a key for another user is an
admin-only operation, and no key gets a level above the creator's own role.
Creating and revoking keys needs a login session: a key cannot mint keys.
"""

import uuid
from datetime import UTC, timedelta
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, status
from sqlmodel import select

from app import config
from app.auth import (
    ROLE_RANK,
    WriterDep,
    auth_disabled,
    generate_api_key,
    hash_token,
    is_api_key_request,
)
from app.db import SessionDep
from app.models.api_key import ApiKey
from app.models.user import User, UserRole
from app.schemas.api_key import ApiKeyCreate, ApiKeyCreateResponse, ApiKeyRead
from app.time_utils import now_utc

router = APIRouter(prefix="/manage/api-keys", tags=["api-keys"])


def _is_admin(user: User) -> bool:
    """Whether the caller holds the Admin role."""
    return user.role == UserRole.Admin.value


def _require_login_session(authorization: str | None) -> None:
    """Refuse key management through an API key, so one key cannot mint or revoke others."""
    if is_api_key_request(authorization):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="API keys are managed through a login session, not an API key",
        )


def _to_read(api_key: ApiKey, owner_username: str) -> ApiKeyRead:
    """Project an ``ApiKey`` row + its owner's username into the read schema."""
    return ApiKeyRead(
        id=api_key.id,
        name=api_key.name,
        description=api_key.description,
        token_prefix=api_key.token_prefix,
        user_id=api_key.user_id,
        owner_username=owner_username,
        level=api_key.level,
        created_at=api_key.created_at,
        last_used_at=api_key.last_used_at,
        expires_at=api_key.expires_at,
        revoked_at=api_key.revoked_at,
        suspended_at=api_key.suspended_at,
        suspended_reason=api_key.suspended_reason,
    )


@router.get("", response_model=list[ApiKeyRead])
def list_api_keys(session: SessionDep, caller: WriterDep) -> list[ApiKeyRead]:
    """List API keys ordered by creation time desc.

    Admins see every key; writers see only the keys they own.
    """
    statement = select(ApiKey).order_by(ApiKey.created_at.desc())  # type: ignore[attr-defined]
    if not _is_admin(caller):
        statement = statement.where(ApiKey.user_id == caller.id)
    keys = session.exec(statement).all()
    if not keys:
        return []
    user_ids = {k.user_id for k in keys}
    users = session.exec(select(User).where(User.id.in_(user_ids))).all()  # type: ignore[attr-defined]
    username_by_id = {u.id: u.username for u in users}
    return [_to_read(k, username_by_id.get(k.user_id, "(deleted)")) for k in keys]


@router.post(
    "",
    response_model=ApiKeyCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_api_key(
    payload: ApiKeyCreate,
    session: SessionDep,
    caller: WriterDep,
    authorization: Annotated[str | None, Header()] = None,
) -> ApiKeyCreateResponse:
    """Mint a new API key. Returns the plaintext token exactly once.

    Writers may only mint keys for themselves; targeting another user is
    admin-only. The level may not exceed the creator's role or the owner's
    role. Without ``expires_at`` the key expires after the maximum lifetime;
    a later expiry is refused.
    """
    if auth_disabled():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Cannot mint API keys while NODUS_AUTH_DISABLED is set; "
                "the synthetic admin has no user row to anchor the key to."
            ),
        )
    _require_login_session(authorization)
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="Name cannot be empty")

    target_user_id = payload.user_id or caller.id
    if target_user_id != caller.id and not _is_admin(caller):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only admins may mint API keys for another user",
        )
    target_user = session.get(User, target_user_id)
    if target_user is None or not target_user.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Target user not found or inactive",
        )

    level = payload.level.value
    if ROLE_RANK[level] > ROLE_RANK.get(caller.role, 0):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The key level cannot be higher than your own role",
        )
    if ROLE_RANK[level] > ROLE_RANK.get(target_user.role, 0):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The key level cannot be higher than the role of the key's owner",
        )

    now = now_utc()
    latest_expiry = now + timedelta(days=config.api_key_max_days())
    expires_at = payload.expires_at
    if expires_at is None:
        expires_at = latest_expiry
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="expires_at must be in the future",
        )
    if expires_at > latest_expiry:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"expires_at may be at most {config.api_key_max_days()} days from now",
        )

    plaintext, prefix = generate_api_key()
    api_key = ApiKey(
        token_hash=hash_token(plaintext),
        token_prefix=prefix,
        user_id=target_user.id,
        name=payload.name.strip(),
        description=payload.description,
        level=level,
        expires_at=expires_at,
        created_by_user_id=caller.id,
    )
    session.add(api_key)
    session.commit()
    session.refresh(api_key)
    return ApiKeyCreateResponse(
        api_key=_to_read(api_key, target_user.username),
        token=plaintext,
    )


@router.delete("/{key_id}", response_model=ApiKeyRead)
def revoke_api_key(
    key_id: uuid.UUID,
    session: SessionDep,
    caller: WriterDep,
    authorization: Annotated[str | None, Header()] = None,
) -> ApiKeyRead:
    """Soft-revoke an API key. Idempotent — re-revoking is a no-op.

    Writers may revoke only their own keys; admins may revoke any key.
    """
    _require_login_session(authorization)
    api_key = session.get(ApiKey, key_id)
    if api_key is None:
        raise HTTPException(status_code=404, detail="API key not found")
    if api_key.user_id != caller.id and not _is_admin(caller):
        raise HTTPException(status_code=404, detail="API key not found")
    if api_key.revoked_at is None:
        api_key.revoked_at = now_utc()
        session.add(api_key)
        session.commit()
        session.refresh(api_key)
    owner = session.get(User, api_key.user_id)
    return _to_read(api_key, owner.username if owner is not None else "(deleted)")
