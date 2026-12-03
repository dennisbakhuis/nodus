"""Teams: named sets of user accounts, plus the narrow member picker.

Display data for a member is a name and a department only. The name comes from
the linked People profile when there is one, otherwise from the account's first
and last name; e-mail addresses and usernames are never exposed.

Deleting a team asks every registered usage check first. Later features (for
example a checkpoint authority bound to a team) register a check with
:func:`register_team_usage_check` instead of editing the teams router.
"""

import re
import unicodedata
import uuid
from collections.abc import Callable, Iterable
from dataclasses import dataclass

from sqlalchemy import func, or_
from sqlmodel import Session, col, select

from app.auth import INTERNAL_ROLE_VALUES
from app.models.person import Person
from app.models.team import Team, TeamMember
from app.models.user import User
from app.time_utils import now_utc

MEMBER_OPTIONS_LIMIT = 20

TeamUsageCheck = Callable[[Session, Team], str | None]

_usage_checks: list[TeamUsageCheck] = []


class TeamConflictError(ValueError):
    """Raised when a team name or derived key is already taken, or the team is in use."""


class TeamValidationError(ValueError):
    """Raised for a blank name, a name without usable characters, or invalid members."""


class TeamMemberNotFoundError(LookupError):
    """Raised when a member list names a user id that does not exist."""


@dataclass(frozen=True)
class MemberDisplay:
    """What may be shown about a team member: id, name and department."""

    user_id: uuid.UUID
    display_name: str
    department: str | None


def register_team_usage_check(check: TeamUsageCheck) -> TeamUsageCheck:
    """Register a callable that reports why a team cannot be deleted.

    Parameters
    ----------
    check : Callable[[Session, Team], str | None]
        Returns a short human-readable reason when the team is in use, else None.

    Returns
    -------
    Callable[[Session, Team], str | None]
        The same callable, so this can be used as a decorator.
    """
    if check not in _usage_checks:
        _usage_checks.append(check)
    return check


def unregister_team_usage_check(check: TeamUsageCheck) -> None:
    """Remove a previously registered usage check (used by tests)."""
    if check in _usage_checks:
        _usage_checks.remove(check)


def team_usage(session: Session, team: Team) -> list[str]:
    """Return the reasons, from every registered check, why ``team`` is in use."""
    reasons: list[str] = []
    for check in _usage_checks:
        reason = check(session, team)
        if reason:
            reasons.append(reason)
    return reasons


def derive_team_key(name: str) -> str:
    """Return the slug key for a team name: ASCII, lowercase, words joined by hyphens."""
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")


def _looks_like_email(value: str) -> bool:
    return "@" in value


UNNAMED_USER = "Unnamed user"


def user_display_name(user: User, person: Person | None = None) -> str:
    """Return the name shown for an account, never an e-mail address.

    Tries the linked profile's name, then first and last name, then the
    username; a candidate containing "@" is skipped. Falls back to
    ``UNNAMED_USER``.
    """
    candidates = [
        person.full_name if person is not None else "",
        f"{user.first_name or ''} {user.last_name or ''}",
        user.username,
    ]
    for candidate in candidates:
        cleaned = " ".join((candidate or "").split())
        if cleaned and not _looks_like_email(cleaned):
            return cleaned
    return UNNAMED_USER


def member_display(user: User, person: Person | None) -> MemberDisplay:
    """Build the name-and-department view of an account and its linked profile."""
    department = person.department if person is not None else None
    if department is not None and (not department.strip() or _looks_like_email(department)):
        department = None
    return MemberDisplay(
        user_id=user.id, display_name=user_display_name(user, person), department=department
    )


def _persons_by_user(session: Session, user_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, Person]:
    ids = list(user_ids)
    if not ids:
        return {}
    rows = session.exec(select(Person).where(col(Person.user_id).in_(ids))).all()
    return {p.user_id: p for p in rows if p.user_id is not None}


def team_members(session: Session, team: Team) -> list[MemberDisplay]:
    """Return the members of ``team`` as display rows, sorted by name."""
    users = session.exec(
        select(User)
        .join(TeamMember, col(TeamMember.user_id) == col(User.id))
        .where(TeamMember.team_id == team.id)
    ).all()
    persons = _persons_by_user(session, (u.id for u in users))
    rows = [member_display(u, persons.get(u.id)) for u in users]
    return sorted(rows, key=lambda m: m.display_name.lower())


def list_teams(
    session: Session, *, member: uuid.UUID | None = None, query: str | None = None
) -> list[Team]:
    """Return teams ordered by name, case-insensitive.

    Parameters
    ----------
    member
        Only teams this account belongs to.
    query
        Only teams whose name, or the name of one of whose members, contains it.
    """
    stmt = select(Team)
    if member is not None:
        stmt = stmt.where(
            col(Team.id).in_(select(TeamMember.team_id).where(TeamMember.user_id == member))
        )
    cleaned = " ".join((query or "").split())
    if cleaned:
        pattern = _like_pattern(cleaned)
        full_name = func.lower(col(User.first_name) + " " + col(User.last_name))
        matching_users = (
            select(User.id)
            .join(Person, col(Person.user_id) == col(User.id), isouter=True)
            .where(
                or_(
                    func.lower(col(Person.full_name)).like(pattern, escape="\\"),
                    full_name.like(pattern, escape="\\"),
                )
            )
        )
        with_member = select(TeamMember.team_id).where(col(TeamMember.user_id).in_(matching_users))
        stmt = stmt.where(
            or_(
                func.lower(col(Team.name)).like(pattern, escape="\\"),
                col(Team.id).in_(with_member),
            )
        )
    teams = session.exec(stmt).all()
    return sorted(teams, key=lambda t: t.name.lower())


def teams_by_user(session: Session, user_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, list[Team]]:
    """Return the teams of each account, by name."""
    ids = list(user_ids)
    if not ids:
        return {}
    rows = session.exec(
        select(TeamMember, Team)
        .join(Team, col(Team.id) == col(TeamMember.team_id))
        .where(col(TeamMember.user_id).in_(ids))
    ).all()
    result: dict[uuid.UUID, list[Team]] = {}
    for member, team in rows:
        result.setdefault(member.user_id, []).append(team)
    return {k: sorted(v, key=lambda t: t.name.lower()) for k, v in result.items()}


def get_team(session: Session, team_id: uuid.UUID) -> Team | None:
    """Return the team with ``team_id``, or None."""
    return session.get(Team, team_id)


def find_team(session: Session, team_key_or_id: str | uuid.UUID) -> Team | None:
    """Return a team by id (UUID or its string form) or by key, or None."""
    if isinstance(team_key_or_id, uuid.UUID):
        return session.get(Team, team_key_or_id)
    try:
        team = session.get(Team, uuid.UUID(team_key_or_id))
    except ValueError:
        team = None
    if team is not None:
        return team
    return session.exec(select(Team).where(Team.key == team_key_or_id)).first()


def _clean_name(name: str) -> str:
    cleaned = " ".join(name.split())
    if not cleaned:
        raise TeamValidationError("Team name cannot be empty")
    return cleaned


def _clean_description(description: str | None) -> str | None:
    if description is None:
        return None
    cleaned = description.strip()
    return cleaned or None


def _name_taken(session: Session, name: str, exclude_id: uuid.UUID | None = None) -> bool:
    stmt = select(Team).where(func.lower(Team.name) == name.lower())
    if exclude_id is not None:
        stmt = stmt.where(Team.id != exclude_id)
    return session.exec(stmt).first() is not None


def create_team(session: Session, name: str, description: str | None = None) -> Team:
    """Create a team; its key is derived from the name and never changes afterwards.

    Raises
    ------
    TeamValidationError
        When the name is blank or has no characters a key can be made of.
    TeamConflictError
        When the name or the derived key is already taken.
    """
    cleaned = _clean_name(name)
    key = derive_team_key(cleaned)
    if not key:
        raise TeamValidationError("Team name must contain at least one letter or digit")
    if _name_taken(session, cleaned):
        raise TeamConflictError(f"A team named '{cleaned}' already exists")
    if session.exec(select(Team).where(Team.key == key)).first() is not None:
        raise TeamConflictError(f"A team with key '{key}' already exists; choose another name")
    team = Team(key=key, name=cleaned, description=_clean_description(description))
    session.add(team)
    session.commit()
    session.refresh(team)
    return team


def update_team(
    session: Session,
    team: Team,
    *,
    name: str | None = None,
    description: str | None = None,
    set_description: bool = False,
) -> Team:
    """Rename a team and/or change its description; the key stays as it is.

    ``set_description`` distinguishes "clear the description" (None) from
    "leave it alone".
    """
    if name is not None:
        cleaned = _clean_name(name)
        if _name_taken(session, cleaned, exclude_id=team.id):
            raise TeamConflictError(f"A team named '{cleaned}' already exists")
        team.name = cleaned
    if set_description:
        team.description = _clean_description(description)
    team.updated_at = now_utc()
    session.add(team)
    session.commit()
    session.refresh(team)
    return team


def delete_team(session: Session, team: Team) -> None:
    """Delete a team and its memberships.

    Raises
    ------
    TeamConflictError
        When a registered usage check reports the team as in use.
    """
    reasons = team_usage(session, team)
    if reasons:
        raise TeamConflictError("Team is in use: " + "; ".join(reasons))
    for member in session.exec(select(TeamMember).where(TeamMember.team_id == team.id)).all():
        session.delete(member)
    session.flush()
    session.delete(team)
    session.commit()


def set_team_members(session: Session, team: Team, user_ids: Iterable[uuid.UUID]) -> Team:
    """Replace the member list of ``team`` with ``user_ids``.

    Raises
    ------
    TeamMemberNotFoundError
        When an id does not belong to any account.
    TeamValidationError
        When an account is not internal (e.g. a public-reader account).
    """
    wanted = list(dict.fromkeys(user_ids))
    users = (
        {u.id: u for u in session.exec(select(User).where(col(User.id).in_(wanted))).all()}
        if wanted
        else {}
    )
    missing = [str(uid) for uid in wanted if uid not in users]
    if missing:
        raise TeamMemberNotFoundError(f"Unknown user id(s): {', '.join(missing)}")
    not_internal = [str(uid) for uid in wanted if users[uid].role not in INTERNAL_ROLE_VALUES]
    if not_internal:
        raise TeamValidationError(
            f"Only reader, writer or admin accounts can join a team: {', '.join(not_internal)}"
        )

    existing = {
        m.user_id: m
        for m in session.exec(select(TeamMember).where(TeamMember.team_id == team.id)).all()
    }
    for user_id, member in existing.items():
        if user_id not in users:
            session.delete(member)
    for user_id in wanted:
        if user_id not in existing:
            session.add(TeamMember(team_id=team.id, user_id=user_id))
    team.updated_at = now_utc()
    session.add(team)
    session.commit()
    session.refresh(team)
    return team


def _like_pattern(query: str) -> str:
    escaped = query.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def member_options(
    session: Session, query: str = "", limit: int = MEMBER_OPTIONS_LIMIT
) -> list[MemberDisplay]:
    """Return active internal accounts whose name matches ``query``, as display rows.

    Matches on the linked profile's full name and on the account's first and
    last name, never on username or e-mail. An empty query lists the first
    ``limit`` accounts by name.
    """
    stmt = (
        select(User, Person)
        .join(Person, col(Person.user_id) == col(User.id), isouter=True)
        .where(col(User.is_active).is_(True))
        .where(col(User.role).in_(sorted(INTERNAL_ROLE_VALUES)))
    )
    cleaned = " ".join(query.split())
    if cleaned:
        pattern = _like_pattern(cleaned)
        full_name = func.lower(col(User.first_name) + " " + col(User.last_name))
        stmt = stmt.where(
            or_(
                func.lower(col(Person.full_name)).like(pattern, escape="\\"),
                full_name.like(pattern, escape="\\"),
                func.lower(col(User.first_name)).like(pattern, escape="\\"),
                func.lower(col(User.last_name)).like(pattern, escape="\\"),
            )
        )
    rows = [member_display(user, person) for user, person in session.exec(stmt).all()]
    rows.sort(key=lambda m: m.display_name.lower())
    return rows[:limit]
