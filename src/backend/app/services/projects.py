"""Innovation projects: creation, editing, collaborators, links, actions, status and activity.

Every change to a project writes a :class:`ProjectEvent` in the same
transaction. Permission checks live here, not in the router, so scripts and
tests get the same rules: viewing needs the funnel (checked by the router),
editing needs an owner/editor grant or the admin role, managing editors needs
the owner grant or admin, creating and reopening need the writer role, and so
does changing who holds a role that decides a checkpoint (only an admin may
name themselves for one).
Workflow rules other than "who may record a decision" only warn.
"""

import json
import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal
from urllib.parse import urlsplit

from sqlalchemy import func, update
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, select

from app.auth import is_internal_user, is_synthetic_admin
from app.models.method import AuthorityBinding, Method, MethodVersion
from app.models.person import Person
from app.models.project import (
    PROJECT_RECORD_TYPE,
    ActionKind,
    ActionStatus,
    AttemptStatus,
    CheckpointAttempt,
    Project,
    ProjectAction,
    ProjectCounter,
    ProjectEvent,
    ProjectLink,
    ProjectRelation,
    ProjectRoleAssignment,
    ProjectStatus,
    ProjectTechnology,
    RelationKind,
)
from app.models.record_grant import GrantLevel, RecordGrant
from app.models.team import TeamMember
from app.models.technology import Technology
from app.models.user import User, UserRole
from app.schemas.method import MethodDefinition, MethodField, Phase, Step
from app.services import grants
from app.services.grants import actor_snapshot
from app.services.method_logic import applies_to_paths, applies_to_track
from app.services.methods import published_of, stored_definition
from app.services.teams import user_display_name
from app.services.visibility import can_view_funnel
from app.time_utils import now_utc

MAX_TECHNOLOGIES = 5
IDENTIFIER_ATTEMPTS = 5
END_STATUSES = frozenset({ProjectStatus.Stopped.value, ProjectStatus.Completed.value})
STATUS_ORDER = {
    ProjectStatus.Planned.value: 0,
    ProjectStatus.Active.value: 1,
    ProjectStatus.OnHold.value: 2,
    ProjectStatus.Stopped.value: 3,
    ProjectStatus.Completed.value: 4,
}
BUSINESS_OWNER_ROLE_KEYS = frozenset({"business-owner", "business_owner"})
MAX_FIELD_TEXT = 4000
MAX_DELIVERABLE_TEXT = 2000


class ProjectNotFoundError(LookupError):
    """Raised when a project, or a row of one, does not exist."""


class ProjectForbiddenError(PermissionError):
    """Raised when the caller may not perform the action on the project."""


class ProjectConflictError(ValueError):
    """Raised when the action does not fit the project's state."""


class ProjectInputError(ValueError):
    """Raised for a well-formed request that refers to something invalid."""


def aware(value: datetime) -> datetime:
    """Return ``value`` as a UTC-aware datetime; SQLite hands back naive values."""
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def aware_or_none(value: datetime | None) -> datetime | None:
    """Like :func:`aware`, passing None through."""
    return aware(value) if value is not None else None


def loads(text: str | None) -> dict[str, Any]:
    """Parse a JSON text column into a dict; anything else gives an empty dict."""
    if not text:
        return {}
    try:
        value = json.loads(text)
    except json.JSONDecodeError:
        return {}
    return value if isinstance(value, dict) else {}


def dumps(value: Mapping[str, Any]) -> str:
    """Serialise a dict for a JSON text column."""
    return json.dumps(value, sort_keys=True, default=str)


def display_name(user: User) -> str:
    """Return the name shown for an account, never an e-mail address."""
    return user_display_name(user)


def is_admin(user: User | None) -> bool:
    """Whether ``user`` is an active admin."""
    return user is not None and user.is_active and user.role == UserRole.Admin.value


def is_writer(user: User | None) -> bool:
    """Whether ``user`` is an active writer or admin."""
    return (
        user is not None
        and user.is_active
        and user.role in (UserRole.Writer.value, UserRole.Admin.value)
    )


def funnel_viewer(session: Session, user: User | None) -> bool:
    """Whether ``user`` may see funnel data: admins always, others through ``can_view_funnel``."""
    return is_admin(user) or can_view_funnel(session, user)


class Definitions:
    """Per-request cache of parsed method versions and methods."""

    def __init__(self, session: Session) -> None:
        self.session = session
        self._versions: dict[uuid.UUID, MethodVersion] = {}
        self._definitions: dict[uuid.UUID, MethodDefinition] = {}
        self._methods: dict[uuid.UUID, Method] = {}

    def version(self, version_id: uuid.UUID) -> MethodVersion:
        """Return the stored method version."""
        if version_id not in self._versions:
            row = self.session.get(MethodVersion, version_id)
            if row is None:
                raise ProjectNotFoundError(f"Method version {version_id} not found")
            self._versions[version_id] = row
        return self._versions[version_id]

    def definition(self, version_id: uuid.UUID) -> MethodDefinition:
        """Return the parsed definition of a method version."""
        if version_id not in self._definitions:
            self._definitions[version_id] = stored_definition(self.version(version_id))
        return self._definitions[version_id]

    def of(self, project: Project) -> MethodDefinition:
        """Return the definition the project is pinned to."""
        return self.definition(project.method_version_id)

    def method(self, method_id: uuid.UUID) -> Method:
        """Return the stored method."""
        if method_id not in self._methods:
            row = self.session.get(Method, method_id)
            if row is None:
                raise ProjectNotFoundError(f"Method {method_id} not found")
            self._methods[method_id] = row
        return self._methods[method_id]


def phase_of(definition: MethodDefinition, phase_key: str) -> Phase | None:
    """Return the phase with ``phase_key``, or None."""
    return next((p for p in definition.phases if p.key == phase_key), None)


def phase_index(definition: MethodDefinition, phase_key: str) -> int:
    """Return the position of a phase, or the number of phases when it is unknown."""
    for index, phase in enumerate(definition.phases):
        if phase.key == phase_key:
            return index
    return len(definition.phases)


def phase_label(definition: MethodDefinition, phase_key: str | None) -> str | None:
    """Return the label of a phase, the key itself when unknown, None for None."""
    if phase_key is None:
        return None
    phase = phase_of(definition, phase_key)
    return phase.label if phase is not None else phase_key


def find_step(definition: MethodDefinition, step_key: str) -> tuple[Phase, Step] | None:
    """Return the phase and step with ``step_key``, or None."""
    for phase in definition.phases:
        for step in phase.steps:
            if step.key == step_key:
                return phase, step
    return None


def is_stale(project: Project, definition: MethodDefinition, now: datetime | None = None) -> bool:
    """Whether the project was not reviewed within the method's review period.

    Stopped, completed and archived projects are never stale. A project never
    reviewed counts from its creation.
    """
    if project.archived_at is not None or project.status in END_STATUSES:
        return False
    reference = aware(project.last_reviewed_at or project.created_at)
    period = timedelta(days=definition.settings.review_period_days)
    return (now or now_utc()) - reference > period


def get_project(session: Session, identifier: str) -> Project:
    """Return the project with ``identifier`` (case-insensitive).

    Raises
    ------
    ProjectNotFoundError
        When there is none.
    """
    row = session.exec(
        select(Project).where(Project.identifier == identifier.strip().upper())
    ).first()
    if row is None:
        raise ProjectNotFoundError(f"Project '{identifier}' not found")
    return row


def owner_grant(session: Session, project: Project) -> RecordGrant | None:
    """Return the owner grant of a project, or None."""
    return session.exec(
        select(RecordGrant)
        .where(RecordGrant.record_type == PROJECT_RECORD_TYPE)
        .where(RecordGrant.record_id == str(project.id))
        .where(RecordGrant.level == GrantLevel.Owner.value)
    ).first()


def can_edit(session: Session, project: Project, user: User | None) -> bool:
    """Whether ``user`` holds edit rights on the project (owner, editor or admin)."""
    return grants.can_edit_record(session, PROJECT_RECORD_TYPE, project.id, user)


def is_owner(session: Session, project: Project, user: User | None) -> bool:
    """Whether ``user`` is admin or holds the owner grant."""
    if is_admin(user):
        return True
    level = grants.user_level(session, PROJECT_RECORD_TYPE, project.id, user)
    return level == GrantLevel.Owner.value


def _not_archived(project: Project) -> None:
    if project.archived_at is not None:
        raise ProjectConflictError("Project is archived")


def require_editor(session: Session, project: Project, user: User | None) -> None:
    """Raise unless ``user`` may edit the project and it is not archived."""
    if not can_edit(session, project, user):
        raise ProjectForbiddenError("You do not have edit rights on this project")
    _not_archived(project)


def require_owner(session: Session, project: Project, user: User | None) -> None:
    """Raise unless ``user`` is owner or admin and the project is not archived."""
    if not is_owner(session, project, user):
        raise ProjectForbiddenError("Only the project lead or an admin can do this")
    _not_archived(project)


def authority_role_keys(definition: MethodDefinition) -> frozenset[str]:
    """Return the project roles that an authority of the method points at."""
    return frozenset(
        a.role_key for a in definition.authorities if a.kind == "role" and a.role_key is not None
    )


def can_assign_authority_roles(user: User | None) -> bool:
    """Whether ``user`` may name or remove someone for a role that decides a checkpoint."""
    return is_writer(user)


def _person_account(session: Session, person_id: uuid.UUID | None) -> uuid.UUID | None:
    if person_id is None:
        return None
    person = session.get(Person, person_id)
    return person.user_id if person is not None else None


def check_authority_assignment(
    session: Session,
    definition: MethodDefinition,
    actor: User | None,
    role_keys: Iterable[str],
    *,
    person_id: uuid.UUID | None = None,
    user_id: uuid.UUID | None = None,
) -> None:
    """Raise unless ``actor`` may name this person or account for the roles.

    Only writers and admins change who holds a role that an authority of the
    method points at, and only an admin names themselves for one.

    Raises
    ------
    ProjectForbiddenError
        A plain editor changing an authority role, or a non-admin naming themselves.
    """
    if authority_role_keys(definition).isdisjoint(role_keys):
        return
    if not can_assign_authority_roles(actor):
        raise ProjectForbiddenError(
            "Only writers and admins can change who holds a role that decides a checkpoint"
        )
    if actor is None or is_admin(actor):
        return
    if actor.id in (user_id, _person_account(session, person_id)):
        raise ProjectForbiddenError(
            "You cannot name yourself for a role that decides a checkpoint; ask an admin"
        )


def add_event(
    session: Session,
    project: Project,
    actor: User | None,
    kind: str,
    summary: str,
    detail: Mapping[str, Any] | None = None,
) -> ProjectEvent:
    """Append an event to the project's activity and touch ``updated_at``."""
    actor_id, actor_name = actor_snapshot(actor)
    now = now_utc()
    event = ProjectEvent(
        project_id=project.id,
        at=now,
        actor_id=actor_id,
        actor_name=actor_name,
        kind=kind,
        summary=summary[:500],
        detail=dumps(detail or {}),
    )
    project.updated_at = now
    session.add(project)
    session.add(event)
    return event


def _identifier_taken(session: Session, identifier: str) -> bool:
    return (
        session.exec(select(Project.id).where(Project.identifier == identifier)).first() is not None
    )


def allocate_identifier(session: Session, prefix: str) -> str:
    """Return the next free identifier for ``prefix`` and advance its counter.

    Runs inside the caller's transaction; the counter row is locked where the
    database supports it. Numbers already taken (for example after a restore)
    are skipped.
    """
    counter = session.exec(
        select(ProjectCounter).where(ProjectCounter.prefix == prefix).with_for_update()
    ).first()
    if counter is None:
        counter = ProjectCounter(prefix=prefix, next_value=1)
    number = max(counter.next_value, 1)
    while _identifier_taken(session, f"{prefix}-{number:04d}"):
        number += 1
    counter.next_value = number + 1
    session.add(counter)
    session.flush()
    return f"{prefix}-{number:04d}"


def _clean(value: str | None, *, limit: int) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped[:limit] or None


def check_url(url: str) -> str:
    """Return a stripped absolute http(s) URL.

    Raises
    ------
    ProjectInputError
        For any other scheme or a relative URL.
    """
    value = url.strip()
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ProjectInputError("Only absolute http and https URLs are allowed")
    return value


def _internal_user(session: Session, user_id: uuid.UUID) -> User:
    user = session.get(User, user_id)
    if user is None or not is_internal_user(user):
        raise ProjectInputError("The account does not exist or is not an internal account")
    return user


def _person(session: Session, person_id: uuid.UUID) -> Person:
    person = session.get(Person, person_id)
    if person is None:
        raise ProjectInputError("The person does not exist")
    return person


def _field_value(field: MethodField, value: Any) -> Any:
    options = {option.key for option in field.options}
    kind = field.type
    if kind in ("text", "long_text"):
        if not isinstance(value, str) or len(value) > MAX_FIELD_TEXT:
            raise ProjectInputError(f"Field '{field.key}' takes text")
        return value.strip()
    if kind == "url":
        if not isinstance(value, str):
            raise ProjectInputError(f"Field '{field.key}' takes a URL")
        return check_url(value)
    if kind == "number":
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise ProjectInputError(f"Field '{field.key}' takes a number")
        return value
    if kind == "date":
        if not isinstance(value, str):
            raise ProjectInputError(f"Field '{field.key}' takes a date")
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError as exc:
            raise ProjectInputError(f"Field '{field.key}' takes a date (YYYY-MM-DD)") from exc
    if kind == "select":
        if not isinstance(value, str) or value not in options:
            raise ProjectInputError(f"Field '{field.key}' takes one of {sorted(options)}")
        return value
    if kind == "multi_select":
        if not isinstance(value, list) or any(v not in options for v in value):
            raise ProjectInputError(f"Field '{field.key}' takes a list of {sorted(options)}")
        return list(dict.fromkeys(value))
    if not isinstance(value, bool):
        raise ProjectInputError(f"Field '{field.key}' takes true or false")
    return value


def merge_field_values(
    definition: MethodDefinition, current: Mapping[str, Any], changes: Mapping[str, Any]
) -> dict[str, Any]:
    """Return ``current`` with ``changes`` applied; a None value removes the key.

    Raises
    ------
    ProjectInputError
        For a key the method does not define or a value of the wrong type.
    """
    fields = {field.key: field for field in definition.fields}
    merged = dict(current)
    for key, value in changes.items():
        field = fields.get(key)
        if field is None:
            raise ProjectInputError(f"The method has no field '{key}'")
        if value is None or value == "" or value == []:
            merged.pop(key, None)
        else:
            merged[key] = _field_value(field, value)
    return merged


@dataclass(frozen=True, slots=True)
class TechnologyInput:
    """A technology to link with its relevance line."""

    technology_id: uuid.UUID
    relevance: str


@dataclass(frozen=True, slots=True)
class ProjectInput:
    """Fields of a new project."""

    title: str
    summary: str = ""
    ask: str = ""
    method_key: str | None = None
    track_key: str | None = None
    division: str | None = None
    business_owner_person_id: uuid.UUID | None = None
    business_owner_name: str | None = None
    maintainer_user_id: uuid.UUID | None = None
    field_values: Mapping[str, Any] | None = None
    technologies: tuple[TechnologyInput, ...] = ()


def published_methods(session: Session) -> list[tuple[Method, MethodVersion]]:
    """Return every non-archived method with its published version, by name."""
    rows: list[tuple[Method, MethodVersion]] = []
    for method in session.exec(select(Method).where(col(Method.archived_at).is_(None))).all():
        version = published_of(session, method)
        if version is not None:
            rows.append((method, version))
    return sorted(rows, key=lambda pair: (pair[0].name.lower(), pair[0].key))


def _pick_method(session: Session, method_key: str | None) -> tuple[Method, MethodVersion]:
    candidates = published_methods(session)
    if method_key is not None:
        for method, version in candidates:
            if method.key == method_key:
                return method, version
        raise ProjectInputError(f"No published method '{method_key}'")
    if not candidates:
        raise ProjectConflictError("There is no published method to start a project in")
    if len(candidates) > 1:
        raise ProjectInputError("Several methods are published; choose one with method_key")
    return candidates[0]


def _check_track(definition: MethodDefinition, track_key: str | None) -> str | None:
    if track_key is None:
        return None
    if track_key not in {track.key for track in definition.tracks}:
        raise ProjectInputError(f"The method has no track '{track_key}'")
    return track_key


def _relevance(text: str) -> str:
    value = text.strip()
    if not value:
        raise ProjectInputError("A line on relevance is required")
    if len(value) > 500:
        raise ProjectInputError("The relevance line is longer than 500 characters")
    return value


def _technology_label(session: Session, technology_id: uuid.UUID) -> str:
    from app.models.topic import Topic

    tech = session.get(Technology, technology_id)
    if tech is None:
        raise ProjectNotFoundError("Technology not found")
    topic = session.get(Topic, tech.topic_id)
    return topic.canonical_name if topic is not None else str(technology_id)


def _technology_count(session: Session, project: Project) -> int:
    return session.exec(
        select(func.count())
        .select_from(ProjectTechnology)
        .where(ProjectTechnology.project_id == project.id)
    ).one()


def _link_technology(
    session: Session, project: Project, actor: User | None, item: TechnologyInput
) -> ProjectTechnology:
    name = _technology_label(session, item.technology_id)
    relevance = _relevance(item.relevance)
    existing = session.exec(
        select(ProjectTechnology)
        .where(ProjectTechnology.project_id == project.id)
        .where(ProjectTechnology.technology_id == item.technology_id)
    ).first()
    if existing is not None:
        raise ProjectConflictError(f"'{name}' is already linked to this project")
    if _technology_count(session, project) >= MAX_TECHNOLOGIES:
        raise ProjectConflictError(
            f"A project links to at most {MAX_TECHNOLOGIES} technologies; remove one first"
        )
    actor_id, actor_name = actor_snapshot(actor)
    link = ProjectTechnology(
        project_id=project.id,
        technology_id=item.technology_id,
        relevance=relevance,
        created_by_id=actor_id,
        created_by_name=actor_name,
    )
    session.add(link)
    session.flush()
    add_event(
        session,
        project,
        actor,
        "technology_linked",
        f"Linked technology {name}",
        {"technology_id": str(item.technology_id), "relevance": relevance},
    )
    return link


def _insert_project(
    session: Session,
    actor: User,
    data: ProjectInput,
    method: Method,
    version: MethodVersion,
    definition: MethodDefinition,
) -> Project:
    identifier = allocate_identifier(session, definition.settings.identifier_prefix)
    actor_id, actor_name = actor_snapshot(actor)
    owner_name: str | None = _clean(data.business_owner_name, limit=200)
    if data.business_owner_person_id is not None:
        owner_name = _person(session, data.business_owner_person_id).full_name
    maintainer_name: str | None = None
    if data.maintainer_user_id is not None:
        maintainer_name = display_name(_internal_user(session, data.maintainer_user_id))
    now = now_utc()
    project = Project(
        identifier=identifier,
        title=data.title.strip(),
        summary=data.summary.strip(),
        ask=data.ask.strip(),
        method_id=method.id,
        method_version_id=version.id,
        track_key=_check_track(definition, data.track_key),
        paths="{}",
        phase_key=definition.phases[0].key,
        phase_entered_at=now,
        status=ProjectStatus.Active.value,
        division=_clean(data.division, limit=120),
        business_owner_person_id=data.business_owner_person_id,
        business_owner_name=owner_name,
        maintainer_id=data.maintainer_user_id,
        maintainer_name=maintainer_name,
        field_values=dumps(merge_field_values(definition, {}, data.field_values or {})),
        progress="{}",
        created_by_id=actor_id,
        created_by_name=actor_name,
        created_at=now,
        updated_at=now,
    )
    session.add(project)
    session.flush()
    _replace_owner_roles(session, project, definition)
    session.flush()
    return project


def refuse_naming_self(
    session: Session, definition: MethodDefinition, actor: User, person_id: uuid.UUID | None
) -> None:
    """Refuse an account naming itself business owner when that role decides a checkpoint.

    Used for a reader's direct intake and, on acceptance, for the proposer who
    becomes the project's owner.
    """
    if authority_role_keys(definition).isdisjoint(BUSINESS_OWNER_ROLE_KEYS):
        return
    if actor.id == _person_account(session, person_id):
        raise ProjectForbiddenError(
            "You cannot name yourself for a role that decides a checkpoint; ask an admin"
        )


def create_project(
    session: Session,
    actor: User,
    data: ProjectInput,
    *,
    owner: User | None | Literal["actor"] = "actor",
    registrant: tuple[uuid.UUID | None, str | None] | None = None,
    commit: bool = True,
    allow_reader: bool = False,
) -> Project:
    """Create a project in the first phase of a published method, status active.

    The creator receives the owner grant (the local admin of auth mode
    ``disabled`` has no user row and gets none). The identifier is allocated in
    the same transaction; when another transaction took it first, the whole
    creation is retried.

    Parameters
    ----------
    owner
        Who receives the owner grant: the actor (default), another internal
        account (an accepted proposal's proposer), or None for no owner.
    registrant
        ``(user_id, name)`` stored as "registered by"; defaults to the actor.
    commit
        Commit at the end; with False the project is only flushed and an
        identifier clash raises instead of being retried.
    allow_reader
        Internal: let a reader create the project (a proposal started in a
        method with direct intake). Such a reader may name a business owner
        but not themselves.

    Raises
    ------
    ProjectForbiddenError
        When ``actor`` is not a writer or admin (unless ``allow_reader``), or
        names someone for a deciding role they may not name.
    ProjectInputError
        For an unknown method, track, person, account, field or technology input.
    ProjectConflictError
        When no method is published, or an identifier could not be allocated.
    """
    if not is_writer(actor) and not allow_reader:
        raise ProjectForbiddenError("Only writers and admins can create projects")
    if not data.title.strip():
        raise ProjectInputError("A title is required")
    if len(data.technologies) > MAX_TECHNOLOGIES:
        raise ProjectConflictError(f"A project links to at most {MAX_TECHNOLOGIES} technologies")
    method, version = _pick_method(session, data.method_key)
    definition = stored_definition(version)
    if not definition.phases:
        raise ProjectConflictError(f"Method '{method.key}' has no phases")
    if is_writer(actor):
        check_authority_assignment(
            session,
            definition,
            actor,
            BUSINESS_OWNER_ROLE_KEYS,
            person_id=data.business_owner_person_id,
        )
    else:
        refuse_naming_self(session, definition, actor, data.business_owner_person_id)
    method_id, version_id = method.id, version.id
    for _ in range(IDENTIFIER_ATTEMPTS if commit else 1):
        try:
            project = _insert_project(session, actor, data, method, version, definition)
        except IntegrityError:
            session.rollback()
            if not commit:
                raise ProjectConflictError("Could not allocate an identifier; try again") from None
            refreshed_method = session.get(Method, method_id)
            refreshed_version = session.get(MethodVersion, version_id)
            if refreshed_method is None or refreshed_version is None:
                raise ProjectConflictError("The method changed while creating") from None
            method, version = refreshed_method, refreshed_version
            continue
        break
    else:
        raise ProjectConflictError("Could not allocate an identifier; try again")
    if registrant is not None:
        project.created_by_id, project.created_by_name = registrant
    holder = actor if owner == "actor" else owner
    if holder is not None and not is_synthetic_admin(holder):
        grants.grant(
            session,
            PROJECT_RECORD_TYPE,
            project.id,
            holder,
            GrantLevel.Owner.value,
            actor,
            commit=False,
        )
    add_event(
        session,
        project,
        actor,
        "created",
        f"Created {project.identifier} in {phase_label(definition, project.phase_key)}",
        {"method": method.key, "version": version.version, "track": project.track_key},
    )
    for item in data.technologies:
        _link_technology(session, project, actor, item)
    if not commit:
        session.flush()
        return project
    session.commit()
    session.refresh(project)
    return project


_TEXT_LIMITS = {"title": 200, "summary": 2000, "ask": 2000}


def update_project(
    session: Session,
    project: Project,
    actor: User,
    changes: Mapping[str, Any],
    definitions: Definitions,
) -> Project:
    """Apply a partial update; keys absent from ``changes`` stay as they are.

    Accepted keys: ``title``, ``summary``, ``ask``, ``track_key``, ``division``,
    ``business_owner_person_id``, ``business_owner_name``, ``maintainer_user_id``,
    ``next_decision_date`` (a date or None) and ``field_values`` (merged, a
    None value removes the key). Field values merge into the row as stored
    now, read under a row lock where the database has one.
    """
    require_editor(session, project, actor)
    if changes.get("field_values"):
        session.refresh(project, with_for_update=True)
    definition = definitions.of(project)
    changed: dict[str, Any] = {}
    for key in ("title", "summary", "ask"):
        if key in changes:
            value = (changes[key] or "").strip()
            if key == "title" and not value:
                raise ProjectInputError("A title is required")
            if value != getattr(project, key):
                setattr(project, key, value[: _TEXT_LIMITS[key]])
                changed[key] = value
    if "track_key" in changes:
        track = _check_track(definition, changes["track_key"])
        if track != project.track_key:
            changed["track_key"] = {"from": project.track_key, "to": track}
            project.track_key = track
    if "division" in changes:
        division = _clean(changes["division"], limit=120)
        if division != project.division:
            project.division = division
            changed["division"] = division
    if "business_owner_person_id" in changes or "business_owner_name" in changes:
        person_id = changes.get("business_owner_person_id", project.business_owner_person_id)
        if person_id is not None:
            name: str | None = _person(session, person_id).full_name
        elif "business_owner_name" in changes:
            name = _clean(changes["business_owner_name"], limit=200)
        elif "business_owner_person_id" in changes:
            name = None
        else:
            name = project.business_owner_name
        if (person_id, name) != (project.business_owner_person_id, project.business_owner_name):
            check_authority_assignment(
                session, definition, actor, BUSINESS_OWNER_ROLE_KEYS, person_id=person_id
            )
            project.business_owner_person_id = person_id
            project.business_owner_name = name
            changed["business_owner"] = name
            _replace_owner_roles(session, project, definition)
    if "maintainer_user_id" in changes:
        maintainer_id = changes["maintainer_user_id"]
        maintainer_name = (
            display_name(_internal_user(session, maintainer_id))
            if maintainer_id is not None
            else None
        )
        if maintainer_id != project.maintainer_id:
            project.maintainer_id = maintainer_id
            project.maintainer_name = maintainer_name
            changed["maintainer"] = maintainer_name
    if "next_decision_date" in changes:
        _set_next_decision_date(session, project, actor, changes["next_decision_date"])
    if changes.get("field_values"):
        before = loads(project.field_values)
        after = merge_field_values(definition, before, changes["field_values"])
        if after != before:
            project.field_values = dumps(after)
            keys = sorted(k for k in set(before) | set(after) if before.get(k) != after.get(k))
            add_event(
                session,
                project,
                actor,
                "fields_updated",
                "Updated " + ", ".join(keys),
                {"fields": keys},
            )
    if changed:
        add_event(
            session,
            project,
            actor,
            "updated",
            "Updated " + ", ".join(sorted(changed)),
            {"changes": changed},
        )
    session.add(project)
    session.commit()
    session.refresh(project)
    return project


def _set_next_decision_date(
    session: Session, project: Project, actor: User, value: date | None
) -> None:
    if value == project.next_decision_date:
        return
    previous = project.next_decision_date
    project.next_decision_date = value
    add_event(
        session,
        project,
        actor,
        "next_decision_date_changed",
        f"Expected decision date set to {value.isoformat()}"
        if value is not None
        else "Expected decision date cleared",
        {
            "from": previous.isoformat() if previous is not None else None,
            "to": value.isoformat() if value is not None else None,
        },
    )


def clear_next_decision_date(project: Project) -> None:
    """Forget the expected decision date; called when the phase changes or the project ends."""
    project.next_decision_date = None


def _has_open_attempt(session: Session, project: Project) -> bool:
    """Whether a checkpoint attempt of the project is open."""
    return (
        session.exec(
            select(CheckpointAttempt.id)
            .where(CheckpointAttempt.project_id == project.id)
            .where(CheckpointAttempt.status == AttemptStatus.Open.value)
        ).first()
        is not None
    )


def _reviews_open_attempt(session: Session, project: Project, user_id: uuid.UUID) -> bool:
    """Whether the account is in a team bound to the method while a checkpoint is open.

    An editor grant excludes a team member from deciding for the team, so the
    project's lead must not hand one to a reviewer while a decision is pending.
    """
    if not _has_open_attempt(session, project):
        return False
    team_ids = session.exec(
        select(AuthorityBinding.team_id).where(AuthorityBinding.method_id == project.method_id)
    ).all()
    if not team_ids:
        return False
    member = session.exec(
        select(TeamMember.user_id)
        .where(col(TeamMember.team_id).in_(list(team_ids)))
        .where(TeamMember.user_id == user_id)
    ).first()
    return member is not None


def add_editor(session: Session, project: Project, actor: User, user_id: uuid.UUID) -> None:
    """Give an internal account the editor grant (owner or admin only).

    While a checkpoint decision is open, a member of a team that decides for the
    method can only be made an editor by an admin: the grant would exclude them
    from that team's decision.
    """
    require_owner(session, project, actor)
    target = _internal_user(session, user_id)
    if not is_admin(actor) and _reviews_open_attempt(session, project, target.id):
        raise ProjectForbiddenError(
            "This account reviews an open checkpoint of this project; ask an admin"
        )
    level = grants.user_level(session, PROJECT_RECORD_TYPE, project.id, target)
    if level == GrantLevel.Owner.value:
        raise ProjectConflictError("This account is the project lead")
    if level == GrantLevel.Editor.value:
        raise ProjectConflictError("This account is already an editor")
    grants.grant(
        session,
        PROJECT_RECORD_TYPE,
        project.id,
        target,
        GrantLevel.Editor.value,
        actor,
        commit=False,
    )
    add_event(
        session,
        project,
        actor,
        "editor_added",
        f"Added editor {display_name(target)}",
        {"user_id": str(target.id)},
    )
    session.commit()


def remove_editor(session: Session, project: Project, actor: User, user_id: uuid.UUID) -> None:
    """Remove an editor grant (owner or admin, or the editor themselves).

    The owner cannot be removed here. An editor cannot step down while a
    checkpoint of the project is open, because dropping the grant would let them
    decide for it; an admin can still remove them.
    """
    if actor.id != user_id:
        require_owner(session, project, actor)
    else:
        _not_archived(project)
        if not is_admin(actor) and _has_open_attempt(session, project):
            raise ProjectForbiddenError(
                "You cannot step down as editor while a checkpoint is open; ask the project lead"
            )
    target = session.get(User, user_id)
    if target is None:
        raise ProjectNotFoundError("Account not found")
    row = session.exec(
        select(RecordGrant)
        .where(RecordGrant.record_type == PROJECT_RECORD_TYPE)
        .where(RecordGrant.record_id == str(project.id))
        .where(RecordGrant.user_id == user_id)
    ).first()
    if row is None:
        raise ProjectNotFoundError("This account is not an editor")
    if row.level == GrantLevel.Owner.value:
        raise ProjectConflictError("Hand the project over before removing the project lead")
    session.delete(row)
    add_event(
        session,
        project,
        actor,
        "editor_removed",
        f"Removed editor {display_name(target)}",
        {"user_id": str(user_id)},
    )
    session.commit()


def can_transfer_owner(session: Session, project: Project, user: User | None) -> bool:
    """Owner or admin; a writer too when the project has no owner."""
    if is_owner(session, project, user):
        return True
    return is_writer(user) and owner_grant(session, project) is None


def _claim_project(session: Session, project: Project) -> None:
    """Touch the project only while it is as this request read it.

    A conditional update on ``updated_at``, so of two concurrent claims or
    hand-overs only one goes on; the other is rolled back with a conflict.
    """
    changed = session.exec(
        update(Project)
        .where(col(Project.id) == project.id)
        .where(col(Project.updated_at) == project.updated_at)
        .values(updated_at=now_utc())
    )
    if changed.rowcount != 1:
        session.rollback()
        raise ProjectConflictError("The project changed while it was handed over; try again")
    session.refresh(project)


def transfer_owner(session: Session, project: Project, actor: User, user_id: uuid.UUID) -> None:
    """Make an internal account the owner; the previous owner stays as editor."""
    if not can_transfer_owner(session, project, actor):
        raise ProjectForbiddenError("Only the project lead or an admin can hand the project over")
    _not_archived(project)
    target = _internal_user(session, user_id)
    if not is_admin(actor) and _reviews_open_attempt(session, project, target.id):
        raise ProjectForbiddenError(
            "This account reviews an open checkpoint of this project; ask an admin"
        )
    previous = owner_grant(session, project)
    if previous is not None and previous.user_id == target.id:
        raise ProjectConflictError("This account is already the project lead")
    _claim_project(session, project)
    if previous is not None:
        previous.level = GrantLevel.Editor.value
        session.add(previous)
        session.flush()
    grants.grant(
        session,
        PROJECT_RECORD_TYPE,
        project.id,
        target,
        GrantLevel.Owner.value,
        actor,
        commit=False,
    )
    add_event(
        session,
        project,
        actor,
        "owner_transferred",
        f"Made {display_name(target)} project lead",
        {
            "user_id": str(target.id),
            "previous_user_id": str(previous.user_id) if previous else None,
        },
    )
    session.commit()


def _owner_role_keys(definition: MethodDefinition) -> frozenset[str]:
    """Return the business-owner role keys the method defines; empty when it has none."""
    return frozenset(r.key for r in definition.roles) & BUSINESS_OWNER_ROLE_KEYS


def _replace_owner_roles(session: Session, project: Project, definition: MethodDefinition) -> None:
    """Make the business-owner role rows match the header business owner.

    The header is the source of truth when it is edited: every row of the
    method's business-owner role keys is replaced by one row for the header
    owner, or removed when the header is cleared. Methods without such a role
    are left alone.
    """
    keys = _owner_role_keys(definition)
    if not keys:
        return
    rows = session.exec(
        select(ProjectRoleAssignment)
        .where(ProjectRoleAssignment.project_id == project.id)
        .where(col(ProjectRoleAssignment.role_key).in_(keys))
    ).all()
    for row in rows:
        session.delete(row)
    if project.business_owner_name:
        for key in sorted(keys):
            session.add(
                ProjectRoleAssignment(
                    project_id=project.id,
                    role_key=key,
                    person_id=project.business_owner_person_id,
                    name=project.business_owner_name,
                )
            )


def _seed_owner_role(session: Session, project: Project, role_key: str) -> None:
    """Record the header business owner as holder of ``role_key`` when it has no rows yet.

    Projects created before the header and the role rows were kept in step
    have a header owner without a row; seeding it first keeps that owner as
    the earliest holder when another holder is added.
    """
    if role_key not in BUSINESS_OWNER_ROLE_KEYS or not project.business_owner_name:
        return
    existing = session.exec(
        select(ProjectRoleAssignment.id)
        .where(ProjectRoleAssignment.project_id == project.id)
        .where(ProjectRoleAssignment.role_key == role_key)
    ).first()
    if existing is not None:
        return
    session.add(
        ProjectRoleAssignment(
            project_id=project.id,
            role_key=role_key,
            person_id=project.business_owner_person_id,
            name=project.business_owner_name,
            created_at=aware(project.created_at),
        )
    )
    session.flush()


def _sync_owner_header(session: Session, project: Project, role_key: str) -> None:
    """Point the header business owner at the earliest remaining holder of ``role_key``.

    With several holders the header shows the one assigned first; with none
    the header is cleared. Call after the role rows changed and were flushed.
    """
    if role_key not in BUSINESS_OWNER_ROLE_KEYS:
        return
    rows = session.exec(
        select(ProjectRoleAssignment)
        .where(ProjectRoleAssignment.project_id == project.id)
        .where(ProjectRoleAssignment.role_key == role_key)
    ).all()
    first = min(rows, key=lambda r: aware(r.created_at), default=None)
    project.business_owner_person_id = first.person_id if first else None
    project.business_owner_name = first.name if first else None
    session.add(project)


def add_role(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    *,
    role_key: str,
    person_id: uuid.UUID | None = None,
    user_id: uuid.UUID | None = None,
    name: str | None = None,
) -> ProjectRoleAssignment:
    """Name a person, an account or a free-text name for one of the method's roles.

    A role that decides a checkpoint is assigned by writers and admins only,
    and only an admin names themselves for one.
    """
    require_editor(session, project, actor)
    definition = definitions.of(project)
    role = next((r for r in definition.roles if r.key == role_key), None)
    if role is None:
        raise ProjectInputError(f"The method has no role '{role_key}'")
    check_authority_assignment(
        session, definition, actor, (role_key,), person_id=person_id, user_id=user_id
    )
    resolved = _clean(name, limit=200)
    if person_id is not None:
        resolved = _person(session, person_id).full_name
    if user_id is not None:
        account = _internal_user(session, user_id)
        resolved = resolved or display_name(account)
    if not resolved:
        raise ProjectInputError("Name a person, an account or a name")
    _seed_owner_role(session, project, role_key)
    row = ProjectRoleAssignment(
        project_id=project.id,
        role_key=role_key,
        person_id=person_id,
        user_id=user_id,
        name=resolved,
    )
    session.add(row)
    session.flush()
    _sync_owner_header(session, project, role_key)
    add_event(
        session,
        project,
        actor,
        "role_added",
        f"{role.label}: {resolved}",
        {"role_key": role_key, "name": resolved},
    )
    session.commit()
    return row


def replace_role(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    assignment_id: uuid.UUID,
    *,
    role_key: str,
    person_id: uuid.UUID | None = None,
    user_id: uuid.UUID | None = None,
    name: str | None = None,
) -> ProjectRoleAssignment:
    """Put someone else in a role assignment, in one transaction.

    The assignment keeps its id and its place among the holders (its creation
    time), so the header business owner follows when the earliest holder is
    replaced. Deciders are resolved from the role rows when a decision is
    recorded, so an open submission waits for the new holder from now on.
    Same permission as adding and removing: editors, and writers and admins
    only for a role that decides a checkpoint.

    Raises
    ------
    ProjectNotFoundError
        The assignment does not exist on this project.
    ProjectForbiddenError
        The caller may not change this role.
    ProjectInputError
        ``role_key`` is not the assignment's role, or nobody is named.
    """
    require_editor(session, project, actor)
    row = session.get(ProjectRoleAssignment, assignment_id)
    if row is None or row.project_id != project.id:
        raise ProjectNotFoundError("Role assignment not found")
    if role_key != row.role_key:
        raise ProjectInputError(
            f"The assignment holds role '{row.role_key}'; replacing keeps the role"
        )
    definition = definitions.of(project)
    role = next((r for r in definition.roles if r.key == role_key), None)
    check_authority_assignment(
        session, definition, actor, (role_key,), person_id=person_id, user_id=user_id
    )
    resolved = _clean(name, limit=200)
    if person_id is not None:
        resolved = _person(session, person_id).full_name
    if user_id is not None:
        account = _internal_user(session, user_id)
        resolved = resolved or display_name(account)
    if not resolved:
        raise ProjectInputError("Name a person, an account or a name")
    previous = row.name
    row.person_id = person_id
    row.user_id = user_id
    row.name = resolved
    session.add(row)
    session.flush()
    _sync_owner_header(session, project, role_key)
    label = role.label if role is not None else role_key
    add_event(
        session,
        project,
        actor,
        "role_replaced",
        f"{label}: {resolved} instead of {previous}",
        {"role_key": role_key, "name": resolved, "previous_name": previous},
    )
    session.commit()
    session.refresh(row)
    return row


def remove_role(session: Session, project: Project, actor: User, assignment_id: uuid.UUID) -> None:
    """Remove a role assignment; writers and admins only for a role that decides a checkpoint."""
    require_editor(session, project, actor)
    row = session.get(ProjectRoleAssignment, assignment_id)
    if row is None or row.project_id != project.id:
        raise ProjectNotFoundError("Role assignment not found")
    check_authority_assignment(session, Definitions(session).of(project), actor, (row.role_key,))
    session.delete(row)
    session.flush()
    _sync_owner_header(session, project, row.role_key)
    add_event(
        session,
        project,
        actor,
        "role_removed",
        f"Removed {row.name} as {row.role_key}",
        {"role_key": row.role_key, "name": row.name},
    )
    session.commit()


def link_technology(
    session: Session, project: Project, actor: User, item: TechnologyInput
) -> ProjectTechnology:
    """Link a radar technology with a required relevance line; at most five per project."""
    require_editor(session, project, actor)
    link = _link_technology(session, project, actor, item)
    session.commit()
    return link


def _technology_link(session: Session, project: Project, link_id: uuid.UUID) -> ProjectTechnology:
    row = session.get(ProjectTechnology, link_id)
    if row is None or row.project_id != project.id:
        raise ProjectNotFoundError("Technology link not found")
    return row


def update_technology(
    session: Session, project: Project, actor: User, link_id: uuid.UUID, relevance: str
) -> None:
    """Change the relevance line of a technology link."""
    require_editor(session, project, actor)
    row = _technology_link(session, project, link_id)
    row.relevance = _relevance(relevance)
    session.add(row)
    add_event(
        session,
        project,
        actor,
        "technology_updated",
        f"Updated relevance of {_technology_label(session, row.technology_id)}",
        {"technology_id": str(row.technology_id), "relevance": row.relevance},
    )
    session.commit()


def unlink_technology(session: Session, project: Project, actor: User, link_id: uuid.UUID) -> None:
    """Remove a technology link."""
    require_editor(session, project, actor)
    row = _technology_link(session, project, link_id)
    name = _technology_label(session, row.technology_id)
    session.delete(row)
    add_event(
        session,
        project,
        actor,
        "technology_unlinked",
        f"Unlinked technology {name}",
        {"technology_id": str(row.technology_id)},
    )
    session.commit()


def _link_fields(label: str, url: str, kind: str | None) -> tuple[str, str, str]:
    clean_label = label.strip()
    if not clean_label:
        raise ProjectInputError("A label is required")
    return clean_label[:200], check_url(url), (kind or "link").strip()[:40] or "link"


def add_link(
    session: Session,
    project: Project,
    actor: User,
    *,
    label: str,
    url: str,
    kind: str | None = None,
) -> ProjectLink:
    """Add a link to a record kept elsewhere."""
    require_editor(session, project, actor)
    clean_label, clean_url, clean_kind = _link_fields(label, url, kind)
    actor_id, actor_name = actor_snapshot(actor)
    row = ProjectLink(
        project_id=project.id,
        label=clean_label,
        url=clean_url,
        kind=clean_kind,
        created_by_id=actor_id,
        created_by_name=actor_name,
    )
    session.add(row)
    add_event(
        session,
        project,
        actor,
        "link_added",
        f"Added link {clean_label}",
        {"url": clean_url, "kind": clean_kind},
    )
    session.commit()
    return row


def _link(session: Session, project: Project, link_id: uuid.UUID) -> ProjectLink:
    row = session.get(ProjectLink, link_id)
    if row is None or row.project_id != project.id:
        raise ProjectNotFoundError("Link not found")
    return row


def update_link(
    session: Session,
    project: Project,
    actor: User,
    link_id: uuid.UUID,
    changes: Mapping[str, Any],
) -> None:
    """Change the label, URL or kind of a link."""
    require_editor(session, project, actor)
    row = _link(session, project, link_id)
    label, url, kind = _link_fields(
        changes.get("label") or row.label,
        changes.get("url") or row.url,
        changes.get("kind") or row.kind,
    )
    row.label, row.url, row.kind = label, url, kind
    session.add(row)
    add_event(session, project, actor, "link_updated", f"Updated link {label}", {"url": url})
    session.commit()


def remove_link(session: Session, project: Project, actor: User, link_id: uuid.UUID) -> None:
    """Remove a link."""
    require_editor(session, project, actor)
    row = _link(session, project, link_id)
    session.delete(row)
    add_event(
        session, project, actor, "link_removed", f"Removed link {row.label}", {"url": row.url}
    )
    session.commit()


def add_relation(
    session: Session,
    project: Project,
    actor: User,
    *,
    to_identifier: str,
    kind: str,
    note: str | None = None,
) -> ProjectRelation:
    """Relate the project to another project."""
    require_editor(session, project, actor)
    if kind not in {k.value for k in RelationKind}:
        raise ProjectInputError(f"Unknown relation kind '{kind}'")
    other = get_project(session, to_identifier)
    if other.id == project.id:
        raise ProjectInputError("A project cannot relate to itself")
    existing = session.exec(
        select(ProjectRelation)
        .where(ProjectRelation.from_project_id == project.id)
        .where(ProjectRelation.to_project_id == other.id)
        .where(ProjectRelation.kind == kind)
    ).first()
    if existing is not None:
        raise ProjectConflictError("This relation already exists")
    actor_id, actor_name = actor_snapshot(actor)
    row = ProjectRelation(
        from_project_id=project.id,
        to_project_id=other.id,
        kind=kind,
        note=_clean(note, limit=500),
        created_by_id=actor_id,
        created_by_name=actor_name,
    )
    session.add(row)
    add_event(
        session,
        project,
        actor,
        "relation_added",
        f"Related to {other.identifier} ({kind})",
        {"to": other.identifier, "kind": kind},
    )
    session.commit()
    return row


def remove_relation(
    session: Session, project: Project, actor: User, relation_id: uuid.UUID
) -> None:
    """Remove a relation; editors of either project may do so."""
    row = session.get(ProjectRelation, relation_id)
    if row is None or project.id not in (row.from_project_id, row.to_project_id):
        raise ProjectNotFoundError("Relation not found")
    other_id = row.to_project_id if row.from_project_id == project.id else row.from_project_id
    other = session.get(Project, other_id)
    allowed = can_edit(session, project, actor) or (
        other is not None and can_edit(session, other, actor)
    )
    if not allowed:
        raise ProjectForbiddenError("You do not have edit rights on either project")
    _not_archived(project)
    if other is not None:
        _not_archived(other)
    session.delete(row)
    add_event(
        session,
        project,
        actor,
        "relation_removed",
        f"Removed relation with {other.identifier if other else 'a project'}",
        {"kind": row.kind},
    )
    session.commit()


@dataclass(frozen=True, slots=True)
class ActionInput:
    """Fields of an action; used for new actions and for conditions on a decision."""

    text: str
    kind: str = ActionKind.FollowUp.value
    owner_name: str | None = None
    owner_user_id: uuid.UUID | None = None
    due_date: date | None = None


def new_action(
    session: Session,
    project: Project,
    actor: User | None,
    item: ActionInput,
    source_attempt_id: uuid.UUID | None = None,
) -> ProjectAction:
    """Build and add an action row without committing or writing an event."""
    if item.kind not in {k.value for k in ActionKind}:
        raise ProjectInputError(f"Unknown action kind '{item.kind}'")
    text = item.text.strip()
    if not text:
        raise ProjectInputError("An action needs a text")
    owner_name = _clean(item.owner_name, limit=200)
    if item.owner_user_id is not None:
        owner_name = owner_name or display_name(_internal_user(session, item.owner_user_id))
    actor_id, actor_name = actor_snapshot(actor)
    row = ProjectAction(
        project_id=project.id,
        kind=item.kind,
        text=text[:2000],
        owner_name=owner_name,
        owner_user_id=item.owner_user_id,
        due_date=item.due_date,
        status=ActionStatus.Open.value,
        source_attempt_id=source_attempt_id,
        created_by_id=actor_id,
        created_by_name=actor_name,
    )
    session.add(row)
    return row


def add_action(session: Session, project: Project, actor: User, item: ActionInput) -> ProjectAction:
    """Add a condition, follow-up or barrier."""
    require_editor(session, project, actor)
    row = new_action(session, project, actor, item)
    add_event(
        session,
        project,
        actor,
        "action_added",
        f"Added {item.kind.replace('_', '-')}: {row.text}",
        {"kind": item.kind},
    )
    session.commit()
    return row


def _action(session: Session, project: Project, action_id: uuid.UUID) -> ProjectAction:
    row = session.get(ProjectAction, action_id)
    if row is None or row.project_id != project.id:
        raise ProjectNotFoundError("Action not found")
    return row


def update_action(
    session: Session,
    project: Project,
    actor: User,
    action_id: uuid.UUID,
    changes: Mapping[str, Any],
) -> None:
    """Edit an action; ``status: "open"`` reopens a closed one."""
    require_editor(session, project, actor)
    row = _action(session, project, action_id)
    if "kind" in changes and changes["kind"] is not None:
        if changes["kind"] not in {k.value for k in ActionKind}:
            raise ProjectInputError(f"Unknown action kind '{changes['kind']}'")
        row.kind = changes["kind"]
    if "text" in changes and changes["text"] is not None:
        text = changes["text"].strip()
        if not text:
            raise ProjectInputError("An action needs a text")
        row.text = text[:2000]
    if "owner_user_id" in changes:
        owner_id = changes["owner_user_id"]
        row.owner_user_id = owner_id
        if owner_id is not None and "owner_name" not in changes:
            row.owner_name = display_name(_internal_user(session, owner_id))
    if "owner_name" in changes:
        row.owner_name = _clean(changes["owner_name"], limit=200)
    if "due_date" in changes:
        row.due_date = changes["due_date"]
    if changes.get("status") is not None:
        if changes["status"] != ActionStatus.Open.value:
            raise ProjectInputError("Use close to mark an action done or dropped")
        row.status = ActionStatus.Open.value
        row.closed_at = None
        row.closed_by_id = None
        row.closed_by_name = None
    session.add(row)
    add_event(
        session,
        project,
        actor,
        "action_updated",
        f"Updated action: {row.text}",
        {"action_id": str(row.id)},
    )
    session.commit()


def close_action(
    session: Session,
    project: Project,
    actor: User,
    action_id: uuid.UUID,
    status: str,
    note: str | None = None,
) -> None:
    """Mark an action done or dropped."""
    require_editor(session, project, actor)
    if status not in (ActionStatus.Done.value, ActionStatus.Dropped.value):
        raise ProjectInputError("An action closes as done or dropped")
    row = _action(session, project, action_id)
    if row.status != ActionStatus.Open.value:
        raise ProjectConflictError("This action is already closed")
    actor_id, actor_name = actor_snapshot(actor)
    row.status = status
    row.closed_at = now_utc()
    row.closed_by_id = actor_id
    row.closed_by_name = actor_name
    row.close_note = _clean(note, limit=2000)
    session.add(row)
    add_event(
        session,
        project,
        actor,
        "action_closed",
        f"Closed action ({status}): {row.text}",
        {"action_id": str(row.id), "status": status},
    )
    session.commit()


def void_open_attempts(
    session: Session,
    project: Project,
    actor: User | None,
    reason: str,
    *,
    keep: uuid.UUID | None = None,
) -> int:
    """Withdraw every open checkpoint attempt of the project except ``keep``; returns the count.

    Used when the project leaves the phase or ends, so a submission waits on
    nothing that no longer applies. The attempt keeps its evidence and records
    why it was voided.
    """
    _, actor_name = actor_snapshot(actor)
    rows = session.exec(
        select(CheckpointAttempt)
        .where(CheckpointAttempt.project_id == project.id)
        .where(CheckpointAttempt.status == AttemptStatus.Open.value)
    ).all()
    count = 0
    for row in rows:
        if row.id == keep:
            continue
        evidence = loads(row.evidence)
        evidence["withdrawal"] = {
            "reason": reason,
            "by_name": actor_name,
            "at": now_utc().isoformat(),
            "voided": True,
        }
        changed = session.exec(
            update(CheckpointAttempt)
            .where(col(CheckpointAttempt.id) == row.id)
            .where(col(CheckpointAttempt.status) == AttemptStatus.Open.value)
            .values(status=AttemptStatus.Withdrawn.value, evidence=dumps(evidence))
        )
        session.refresh(row)
        if changed.rowcount == 1:
            count += 1
    if count:
        add_event(
            session,
            project,
            actor,
            "submission_withdrawn",
            f"Voided {count} open submission(s): {reason}",
            {"reason": reason, "voided": count},
        )
    return count


MANUAL_DONE = "done"
MANUAL_NOT_DONE = "not_done"
SOURCE_CONTENTS = "contents"
SOURCE_MANUAL = "manual"


def is_filled(value: Any) -> bool:
    """Whether a field or deliverable value counts as given (empty text and lists do not)."""
    if isinstance(value, str):
        return bool(value.strip())
    return value is not None and value != []


def display_value(field: MethodField | None, value: Any) -> str | None:
    """Return a field value as text for summaries: option labels for choices, None when empty.

    Parameters
    ----------
    field
        The method field, or None when the method no longer defines it.
    value
        The stored value.
    """
    if not is_filled(value):
        return None
    labels = {o.key: o.label for o in field.options} if field is not None else {}
    if isinstance(value, list):
        return ", ".join(labels.get(str(v), str(v)) for v in value)
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, str):
        return labels.get(value, value)
    return str(value)


@dataclass(frozen=True, slots=True)
class StepState:
    """Whether a step is done, and why.

    Attributes
    ----------
    done
        The state every view, count and summary uses.
    source
        ``"contents"`` when done because every bound field and deliverable is
        filled, ``"manual"`` when marked done by hand, None when not done.
    manual
        The stored override: ``"done"`` (marked done anyway), ``"not_done"``
        (un-ticked although the contents are complete) or None.
    complete
        Whether every bound field and deliverable is filled; False for a step
        without any.
    filled, total
        How many of the step's bound fields and deliverables are filled.
    missing_fields, missing_deliverables
        Keys of the bound fields and deliverables still empty.
    """

    done: bool
    source: str | None
    manual: str | None
    complete: bool
    filled: int
    total: int
    missing_fields: tuple[str, ...]
    missing_deliverables: tuple[str, ...]
    manual_at: str | None
    manual_by_name: str | None


def manual_override(entry: Mapping[str, Any]) -> str | None:
    """Return the stored override of a progress entry.

    Entries written before overrides existed only carry ``done``; a ticked one
    counts as marked done by hand, an unticked one has no override.
    """
    manual = entry.get("manual")
    if manual == MANUAL_DONE:
        return MANUAL_DONE
    if manual == MANUAL_NOT_DONE:
        return MANUAL_NOT_DONE
    return MANUAL_DONE if entry.get("done") else None


def step_state(
    step: Step, entry: Mapping[str, Any] | None, field_values: Mapping[str, Any]
) -> StepState:
    """Return the done state of a step: the one function every consumer uses.

    A step with bound fields or deliverables is done when all of them are
    filled; a step with neither only when ticked. A stored override wins in
    both directions.

    Parameters
    ----------
    step
        The method step.
    entry
        The step's entry in the project's progress, or None.
    field_values
        The project's field values.
    """
    entry = entry or {}
    given = entry.get("deliverables") or {}
    missing_fields = tuple(k for k in step.fields if not is_filled(field_values.get(k)))
    missing_deliverables = tuple(
        d.key for d in step.deliverables if not is_filled(given.get(d.key))
    )
    total = len(step.fields) + len(step.deliverables)
    filled = total - len(missing_fields) - len(missing_deliverables)
    complete = total > 0 and filled == total
    manual = manual_override(entry)
    if manual == MANUAL_DONE:
        done, source = True, SOURCE_MANUAL
    elif manual == MANUAL_NOT_DONE:
        done, source = False, None
    else:
        done, source = complete, SOURCE_CONTENTS if complete else None
    return StepState(
        done=done,
        source=source,
        manual=manual,
        complete=complete,
        filled=filled,
        total=total,
        missing_fields=missing_fields,
        missing_deliverables=missing_deliverables,
        manual_at=entry.get("manual_at") or (entry.get("done_at") if manual else None),
        manual_by_name=entry.get("manual_by_name")
        or (entry.get("done_by_name") if manual else None),
    )


def step_states(project: Project, steps: Iterable[Step]) -> dict[str, StepState]:
    """Return :func:`step_state` for each step, keyed by step key."""
    progress = loads(project.progress)
    values = loads(project.field_values)
    return {s.key: step_state(s, progress.get(s.key), values) for s in steps}


def step_warnings(
    definition: MethodDefinition, project: Project, phase: Phase, step: Step
) -> list[str]:
    """Return why a step is unusual for the project now; never blocking."""
    warnings: list[str] = []
    if phase.key != project.phase_key:
        warnings.append(
            f"Step '{step.label}' belongs to phase '{phase.label}', not the current one"
        )
    if not applies_to_track(step.tracks, project.track_key):
        warnings.append(f"Step '{step.label}' does not apply to this project's track")
    if not applies_to_paths(step, definition, loads(project.paths)):
        warnings.append(f"Step '{step.label}' does not apply to this project's paths")
    return warnings


def update_step(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    step_key: str,
    *,
    done: bool | None = None,
    deliverables: Mapping[str, str | None] | None = None,
) -> list[str]:
    """Tick a step and fill its deliverables, in any order; returns warnings.

    The tick toggles the state the page shows. ``done=True`` on a step whose
    contents are incomplete stores the override "done anyway"; on a step whose
    contents are complete it drops any override. ``done=False`` on a step whose
    contents are complete stores "not done"; otherwise it drops any override.
    Deliverables given in the same call count before the tick is applied.

    Raises
    ------
    ProjectNotFoundError
        When the method has no such step.
    ProjectInputError
        For a deliverable the step does not have, or a link that is not http(s).
    """
    require_editor(session, project, actor)
    definition = definitions.of(project)
    found = find_step(definition, step_key)
    if found is None:
        raise ProjectNotFoundError(f"The method has no step '{step_key}'")
    phase, step = found
    progress = loads(project.progress)
    entry = dict(progress.get(step_key) or {})
    entry.setdefault("done", False)
    entry.setdefault("done_at", None)
    entry.setdefault("done_by_name", None)
    values = dict(entry.get("deliverables") or {})
    kinds = {d.key: d.kind for d in step.deliverables}
    for key, value in (deliverables or {}).items():
        if key not in kinds:
            raise ProjectInputError(f"Step '{step_key}' has no deliverable '{key}'")
        if value is None or not value.strip():
            values.pop(key, None)
            continue
        if len(value) > MAX_DELIVERABLE_TEXT:
            raise ProjectInputError("A deliverable value is longer than 2000 characters")
        values[key] = check_url(value) if kinds[key] == "link" else value.strip()
    entry["deliverables"] = values
    field_values = loads(project.field_values)
    before = step_state(step, entry, field_values)
    if done is not None and done != before.done:
        _, actor_name = actor_snapshot(actor)
        now = now_utc().isoformat()
        manual = None if done == before.complete else MANUAL_DONE if done else MANUAL_NOT_DONE
        entry["manual"] = manual
        entry["manual_at"] = now if manual else None
        entry["manual_by_name"] = actor_name if manual else None
        entry["done"] = manual == MANUAL_DONE
        entry["done_at"] = now if manual == MANUAL_DONE else None
        entry["done_by_name"] = actor_name if manual == MANUAL_DONE else None
    progress[step_key] = entry
    project.progress = dumps(progress)
    after = step_state(step, entry, field_values)
    summary = f"Step '{step.label}'" + (
        " done" if done else " reopened" if done is False else " updated"
    )
    add_event(
        session,
        project,
        actor,
        "step_updated",
        summary,
        {
            "step": step_key,
            "done": after.done,
            "manual": after.manual,
            "deliverables": sorted(values),
        },
    )
    session.commit()
    session.refresh(project)
    return step_warnings(definition, project, phase, step)


def _require_status(project: Project, allowed: Iterable[str], action: str) -> None:
    if project.status not in set(allowed):
        raise ProjectConflictError(f"A project that is {project.status} cannot be {action}")


def hold(session: Session, project: Project, actor: User, reason: str) -> None:
    """Put an active or planned project on hold, with a reason."""
    require_editor(session, project, actor)
    _require_status(
        project, (ProjectStatus.Active.value, ProjectStatus.Planned.value), "put on hold"
    )
    project.status = ProjectStatus.OnHold.value
    project.status_reason = reason.strip()
    add_event(session, project, actor, "held", f"Put on hold: {project.status_reason}")
    session.commit()


def resume(session: Session, project: Project, actor: User, note: str | None = None) -> None:
    """Resume a project on hold (or start a planned one)."""
    require_editor(session, project, actor)
    _require_status(project, (ProjectStatus.OnHold.value, ProjectStatus.Planned.value), "resumed")
    project.status = ProjectStatus.Active.value
    project.status_reason = None
    add_event(session, project, actor, "resumed", "Resumed" + (f": {note.strip()}" if note else ""))
    session.commit()


def _end_state(definition: MethodDefinition, key: str | None, kind: str) -> str | None:
    if key is not None:
        state = next((s for s in definition.end_states if s.key == key), None)
        if state is None or state.kind != kind:
            raise ProjectInputError(f"'{key}' is not an end state of kind {kind}")
        return state.key
    return next((s.key for s in definition.end_states if s.kind == kind), None)


def stop(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    *,
    reason: str,
    lesson_learned: str,
    end_state_key: str | None = None,
) -> None:
    """Stop a project without a checkpoint; reason and lesson learned are required."""
    require_editor(session, project, actor)
    _require_status(
        project,
        (ProjectStatus.Active.value, ProjectStatus.OnHold.value, ProjectStatus.Planned.value),
        "stopped",
    )
    if not reason.strip() or not lesson_learned.strip():
        raise ProjectInputError("A reason and a lesson learned are required")
    definition = definitions.of(project)
    project.status = ProjectStatus.Stopped.value
    project.end_state_key = _end_state(definition, end_state_key, "stopped")
    project.status_reason = reason.strip()
    project.stop_reason = reason.strip()
    project.lesson_learned = lesson_learned.strip()
    clear_next_decision_date(project)
    void_open_attempts(session, project, actor, "The project was stopped")
    add_event(
        session,
        project,
        actor,
        "stopped",
        f"Stopped: {project.stop_reason}",
        {"end_state": project.end_state_key, "lesson_learned": project.lesson_learned},
    )
    session.commit()


def reopen(session: Session, project: Project, actor: User, reason: str) -> None:
    """Reopen a stopped or completed project into the same phase (writers and admins)."""
    if not is_writer(actor):
        raise ProjectForbiddenError("Only writers and admins can reopen a project")
    _not_archived(project)
    _require_status(project, END_STATUSES, "reopened")
    previous = project.status
    project.status = ProjectStatus.Active.value
    project.end_state_key = None
    project.status_reason = reason.strip()
    add_event(
        session,
        project,
        actor,
        "reopened",
        f"Reopened: {project.status_reason}",
        {"previous_status": previous},
    )
    session.commit()


def correct_phase(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    *,
    phase_key: str,
    reason: str,
) -> None:
    """Set the phase directly (admins only), with a required reason."""
    if not is_admin(actor):
        raise ProjectForbiddenError("Only admins can correct the phase")
    _not_archived(project)
    definition = definitions.of(project)
    if phase_of(definition, phase_key) is None:
        raise ProjectInputError(f"The method has no phase '{phase_key}'")
    if not reason.strip():
        raise ProjectInputError("A reason is required")
    before = project.phase_key
    project.phase_key = phase_key
    project.phase_entered_at = now_utc()
    if before != phase_key:
        clear_next_decision_date(project)
        void_open_attempts(session, project, actor, "The phase was corrected by an admin")
    add_event(
        session,
        project,
        actor,
        "admin_correction",
        f"Phase corrected from {phase_label(definition, before)} to "
        f"{phase_label(definition, phase_key)}: {reason.strip()}",
        {"phase_before": before, "phase_after": phase_key, "reason": reason.strip()},
    )
    session.flush()
    from app.services.method_migration import upgrade_if_possible

    upgrade_if_possible(session, project, actor)
    session.commit()


def mark_reviewed(session: Session, project: Project, actor: User) -> None:
    """Record that an editor reviewed the project now."""
    require_editor(session, project, actor)
    project.last_reviewed_at = now_utc()
    add_event(session, project, actor, "reviewed", "Marked as reviewed")
    session.commit()


def archive(session: Session, project: Project, actor: User, reason: str | None = None) -> None:
    """Archive a project (owner or admin); it is never deleted."""
    require_owner(session, project, actor)
    project.archived_at = now_utc()
    add_event(
        session, project, actor, "archived", "Archived" + (f": {reason.strip()}" if reason else "")
    )
    session.commit()


def unarchive(session: Session, project: Project, actor: User) -> None:
    """Bring an archived project back (admins only)."""
    if not is_admin(actor):
        raise ProjectForbiddenError("Only admins can unarchive a project")
    if project.archived_at is None:
        raise ProjectConflictError("Project is not archived")
    project.archived_at = None
    add_event(session, project, actor, "unarchived", "Unarchived")
    session.commit()


def list_events(
    session: Session, project: Project, *, limit: int = 50, offset: int = 0
) -> tuple[list[ProjectEvent], int]:
    """Return a page of the project's events, newest first, and the total."""
    total = session.exec(
        select(func.count()).select_from(ProjectEvent).where(ProjectEvent.project_id == project.id)
    ).one()
    rows = session.exec(
        select(ProjectEvent)
        .where(ProjectEvent.project_id == project.id)
        .order_by(col(ProjectEvent.at).desc(), col(ProjectEvent.id))
        .offset(offset)
        .limit(limit)
    ).all()
    return list(rows), total


def person_options(session: Session, query: str, limit: int = 20) -> list[Person]:
    """Return persons whose name matches ``query``, for naming a business owner or role."""
    stmt = select(Person)
    if query.strip():
        stmt = stmt.where(col(Person.full_name).ilike(f"%{query.strip()}%"))
    return list(session.exec(stmt.order_by(col(Person.full_name)).limit(limit)).all())
