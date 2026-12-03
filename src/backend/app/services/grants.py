"""Per-record edit rights and team membership checks.

A grant gives one user the level ``owner`` or ``editor`` on one record,
identified by ``record_type`` (e.g. ``"project"``) and ``record_id``. Grants sit
on top of roles: an admin may edit every record, anyone else only records they
hold a grant on, and a writer without a grant may not. Grants are re-checked
against an active internal account on every call, so a deactivated or demoted
account loses its rights at once.

The synthetic admin of auth mode ``disabled`` counts as an admin; it has no user
row, so it can neither hold a grant nor be a team member.
"""

import uuid
from collections.abc import Callable

from fastapi import HTTPException, Request, status
from sqlmodel import Session, col, select

from app.auth import INTERNAL_ROLE_VALUES, ReaderDep, is_internal_user, is_synthetic_admin
from app.db import SessionDep
from app.models.record_grant import GrantLevel, RecordGrant
from app.models.team import Team, TeamMember
from app.models.user import User, UserRole
from app.services.teams import find_team

GRANT_LEVELS: tuple[str, ...] = (GrantLevel.Owner.value, GrantLevel.Editor.value)

_LEVEL_ORDER = {GrantLevel.Owner.value: 0, GrantLevel.Editor.value: 1}


def normalise_record_id(record_id: str | uuid.UUID) -> str:
    """Return the stored form of a record id; UUID-shaped ids get their canonical form."""
    if isinstance(record_id, uuid.UUID):
        return str(record_id)
    raw = str(record_id).strip()
    try:
        return str(uuid.UUID(raw))
    except ValueError:
        return raw


def actor_snapshot(user: User | None) -> tuple[uuid.UUID | None, str | None]:
    """Return ``(user_id, name)`` to store for "who did it"; no id for the synthetic admin."""
    if user is None:
        return None, None
    name = f"{user.first_name} {user.last_name}".strip() or user.username
    if is_synthetic_admin(user):
        return None, name
    return user.id, name


def _find_grant(
    session: Session, record_type: str, record_id: str | uuid.UUID, user_id: uuid.UUID
) -> RecordGrant | None:
    return session.exec(
        select(RecordGrant)
        .where(RecordGrant.record_type == record_type)
        .where(RecordGrant.record_id == normalise_record_id(record_id))
        .where(RecordGrant.user_id == user_id)
    ).first()


def grant(
    session: Session,
    record_type: str,
    record_id: str | uuid.UUID,
    user: User,
    level: str,
    by: User | None,
    *,
    commit: bool = True,
) -> RecordGrant:
    """Give ``user`` the ``level`` grant on a record, replacing any level they had.

    Parameters
    ----------
    session : Session
        Database session.
    record_type : str
        Kind of record, e.g. ``"project"``.
    record_id : str | uuid.UUID
        Id of the record.
    user : User
        Account receiving the grant; must be a stored internal account.
    level : str
        ``"owner"`` or ``"editor"``.
    by : User | None
        Who grants it; stored as id plus name snapshot.
    commit : bool
        Commit the session; pass False to stay inside the caller's transaction.

    Returns
    -------
    RecordGrant
        The created or updated grant.

    Raises
    ------
    ValueError
        For an unknown level, the synthetic admin, or a non-internal account.
    """
    if level not in GRANT_LEVELS:
        raise ValueError(f"Unknown grant level '{level}'. Valid: {list(GRANT_LEVELS)}")
    if is_synthetic_admin(user):
        raise ValueError("The local admin of auth mode 'disabled' cannot hold grants")
    if user.role not in INTERNAL_ROLE_VALUES:
        raise ValueError("Only reader, writer or admin accounts can hold grants")

    by_id, by_name = actor_snapshot(by)
    row = _find_grant(session, record_type, record_id, user.id)
    if row is None:
        row = RecordGrant(
            record_type=record_type,
            record_id=normalise_record_id(record_id),
            user_id=user.id,
            level=level,
            granted_by_id=by_id,
            granted_by_name=by_name,
        )
    else:
        row.level = level
        row.granted_by_id = by_id
        row.granted_by_name = by_name
    session.add(row)
    if commit:
        session.commit()
        session.refresh(row)
    else:
        session.flush()
    return row


def revoke(
    session: Session,
    record_type: str,
    record_id: str | uuid.UUID,
    user: User,
    *,
    commit: bool = True,
) -> bool:
    """Remove ``user``'s grant on a record; returns whether a grant existed."""
    row = _find_grant(session, record_type, record_id, user.id)
    if row is None:
        return False
    session.delete(row)
    if commit:
        session.commit()
    else:
        session.flush()
    return True


def list_grants(
    session: Session, record_type: str, record_id: str | uuid.UUID
) -> list[RecordGrant]:
    """Return every grant on a record, owners first, then by creation time."""
    rows = session.exec(
        select(RecordGrant)
        .where(RecordGrant.record_type == record_type)
        .where(RecordGrant.record_id == normalise_record_id(record_id))
    ).all()
    return sorted(rows, key=lambda g: (_LEVEL_ORDER.get(g.level, 99), g.created_at))


def user_level(
    session: Session, record_type: str, record_id: str | uuid.UUID, user: User | None
) -> str | None:
    """Return the grant level ``user`` holds on a record, or None.

    None for anonymous callers, public readers, inactive accounts and the
    synthetic admin, whatever rows exist.
    """
    if user is None or not is_internal_user(user) or is_synthetic_admin(user):
        return None
    row = _find_grant(session, record_type, record_id, user.id)
    return row.level if row is not None else None


def can_edit_record(
    session: Session, record_type: str, record_id: str | uuid.UUID, user: User | None
) -> bool:
    """Whether ``user`` may edit a record: admins always, others only with a grant."""
    if user is None or not is_internal_user(user):
        return False
    if user.role == UserRole.Admin.value:
        return True
    return user_level(session, record_type, record_id, user) is not None


def is_team_member(session: Session, team_key_or_id: str | uuid.UUID, user: User | None) -> bool:
    """Whether ``user`` is an active internal member of the team with this key or id."""
    if user is None or not is_internal_user(user) or is_synthetic_admin(user):
        return False
    team = find_team(session, team_key_or_id)
    if team is None:
        return False
    return (
        session.exec(
            select(TeamMember)
            .where(TeamMember.team_id == team.id)
            .where(TeamMember.user_id == user.id)
        ).first()
        is not None
    )


def teams_of(session: Session, user: User | None) -> list[Team]:
    """Return the teams ``user`` belongs to, by name; empty for non-internal callers."""
    if user is None or not is_internal_user(user) or is_synthetic_admin(user):
        return []
    teams = session.exec(
        select(Team)
        .join(TeamMember, col(TeamMember.team_id) == col(Team.id))
        .where(TeamMember.user_id == user.id)
    ).all()
    return sorted(teams, key=lambda t: t.name.lower())


def require_record_editor(record_type: str, id_param: str = "record_id") -> Callable[..., User]:
    """Build a dependency that allows only callers who may edit the record in the path.

    Parameters
    ----------
    record_type : str
        Kind of record the route edits, e.g. ``"project"``.
    id_param : str
        Name of the path parameter holding the record id.

    Returns
    -------
    Callable[..., User]
        A FastAPI dependency: 401 anonymous, 403 public readers and internal
        users without an owner/editor grant, the user otherwise.
    """

    def dependency(request: Request, session: SessionDep, user: ReaderDep) -> User:
        raw = request.path_params.get(id_param)
        if raw is None:
            raise RuntimeError(f"Route has no path parameter '{id_param}'")
        if not can_edit_record(session, record_type, str(raw), user):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have edit rights on this record",
            )
        return user

    return dependency
