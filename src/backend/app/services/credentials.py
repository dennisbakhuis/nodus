"""End, suspend and restore the credentials of an account when the account changes.

Login sessions are short-lived and are deleted outright. API keys outlive a
session and often run unattended, so a change of access suspends them with a
reason, and the matching event lifts that reason again. A key is revoked only on
an explicit recovery (password reset by an admin, ``create-admin --force``).
"""

import uuid

from sqlalchemy import or_
from sqlmodel import Session, col, select

from app.models.api_key import ApiKey, ApiKeySuspension
from app.models.auth_session import AuthSession
from app.models.mfa_challenge import MfaChallenge
from app.models.user import User, UserRole
from app.time_utils import now_utc


def end_sessions(session: Session, user_id: uuid.UUID, keep_token_hash: str | None = None) -> int:
    """Delete the login sessions and pending MFA challenges of an account.

    Parameters
    ----------
    session : Session
        Database session; the caller commits.
    user_id : uuid.UUID
        Account whose sessions end.
    keep_token_hash : str or None
        Hash of the session that made the change, kept so the caller stays signed in.

    Returns
    -------
    int
        Number of sessions deleted.
    """
    ended = 0
    for row in session.exec(select(AuthSession).where(AuthSession.user_id == user_id)).all():
        if keep_token_hash is not None and row.token_hash == keep_token_hash:
            continue
        session.delete(row)
        ended += 1
    for challenge in session.exec(
        select(MfaChallenge).where(MfaChallenge.user_id == user_id)
    ).all():
        session.delete(challenge)
    return ended


def _active_keys(session: Session, *conditions: object) -> list[ApiKey]:
    statement = select(ApiKey).where(col(ApiKey.revoked_at).is_(None))
    for condition in conditions:
        statement = statement.where(condition)  # type: ignore[arg-type]
    return list(session.exec(statement).all())


def suspend_owned_keys(session: Session, user_id: uuid.UUID, reason: ApiKeySuspension) -> None:
    """Suspend the unrevoked keys that act as ``user_id`` and are not suspended yet."""
    now = now_utc()
    for key in _active_keys(session, ApiKey.user_id == user_id, col(ApiKey.suspended_at).is_(None)):
        key.suspended_at = now
        key.suspended_reason = reason.value
        session.add(key)


def suspend_keys_created_for_others(session: Session, creator_id: uuid.UUID) -> None:
    """Suspend the keys an admin minted for other accounts, when that admin loses access."""
    now = now_utc()
    for key in _active_keys(
        session,
        ApiKey.created_by_user_id == creator_id,
        ApiKey.user_id != creator_id,
        col(ApiKey.suspended_at).is_(None),
    ):
        key.suspended_at = now
        key.suspended_reason = ApiKeySuspension.CreatorLostAdmin.value
        session.add(key)


def lift_suspension(
    session: Session,
    reason: ApiKeySuspension,
    user_id: uuid.UUID | None = None,
    creator_id: uuid.UUID | None = None,
) -> None:
    """Restore the keys suspended for ``reason``, selected by owner or by creator."""
    conditions: list[object] = [ApiKey.suspended_reason == reason.value]
    if user_id is not None:
        conditions.append(ApiKey.user_id == user_id)
    if creator_id is not None:
        conditions.append(ApiKey.created_by_user_id == creator_id)
    for key in _active_keys(session, *conditions):
        key.suspended_at = None
        key.suspended_reason = None
        session.add(key)


def revoke_api_keys(session: Session, user_id: uuid.UUID) -> None:
    """Revoke every key that acts as ``user_id`` or that ``user_id`` created for others."""
    now = now_utc()
    for key in _active_keys(
        session,
        or_(col(ApiKey.user_id) == user_id, col(ApiKey.created_by_user_id) == user_id),
    ):
        key.revoked_at = now
        session.add(key)


def apply_access_change(session: Session, user: User, was_active: bool, previous_role: str) -> None:
    """Bring sessions and keys in line after an admin changed ``is_active`` or the role.

    Deactivation ends the sessions and suspends the account's keys and the keys it
    minted for others; reactivation lifts those suspensions again. Losing the admin
    role suspends the keys minted for others; regaining it lifts that suspension.
    Keys that act as the account need no change on a role change: their role is
    capped by the owner's current role at every request.
    """
    is_admin = user.role == UserRole.Admin.value
    was_admin = previous_role == UserRole.Admin.value
    if was_active and not user.is_active:
        end_sessions(session, user.id)
        suspend_owned_keys(session, user.id, ApiKeySuspension.OwnerInactive)
        suspend_keys_created_for_others(session, user.id)
        return
    if not was_active and user.is_active:
        lift_suspension(session, ApiKeySuspension.OwnerInactive, user_id=user.id)
        if is_admin:
            lift_suspension(session, ApiKeySuspension.CreatorLostAdmin, creator_id=user.id)
        return
    if user.is_active and was_admin and not is_admin:
        suspend_keys_created_for_others(session, user.id)
    elif user.is_active and is_admin and not was_admin:
        lift_suspension(session, ApiKeySuspension.CreatorLostAdmin, creator_id=user.id)
