"""Methods: stored versions of a method definition, publishing, bindings and the bundled seed.

A method has numbered versions. At most one is a draft (editable) and at most
one is published; publishing a draft retires the version published before it.
A published or retired version's definition never changes. Team authorities of
a method are bound per deployment to a Nodus team; a team bound to an authority
cannot be deleted.
"""

import json
import logging
import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from pydantic import ValidationError
from sqlalchemy import func
from sqlmodel import Session, col, select

from app.models.decision import CheckpointReview, ProjectProposal, ReviewStatus
from app.models.method import AuthorityBinding, Method, MethodVersion, MethodVersionStatus
from app.models.project import AttemptStatus, CheckpointAttempt, Project, ProjectStatus
from app.models.setting import Setting
from app.models.team import Team
from app.models.user import User
from app.schemas.method import (
    MethodDefinition,
    MethodDocumentTooLarge,
    dump_definition,
    parse_definition,
    strip_editor_notes,
)
from app.services.grants import actor_snapshot
from app.services.method_logic import DefinitionComparison, compare_definitions
from app.services.method_validation import Issue, has_errors, validate_definition
from app.services.teams import register_team_usage_check
from app.time_utils import now_utc

if TYPE_CHECKING:
    from app.services.method_migration import MigrationMapping, MigrationResult, Strategy

_log = logging.getLogger(__name__)

BUNDLED_METHOD_FILE = (
    Path(__file__).resolve().parent.parent
    / "seed"
    / "methods"
    / "five-phase-funnel.nodus-method.json"
)
EXPORT_SUFFIX = ".nodus-method.json"
BUNDLED_SEED_SETTING = "methods.bundled_seeded"
RUNNING_STATUSES = (
    ProjectStatus.Planned.value,
    ProjectStatus.Active.value,
    ProjectStatus.OnHold.value,
)


@dataclass(frozen=True, slots=True)
class SchemaProblem:
    """A place where a document does not match the method schema."""

    path: str
    message: str


class MethodSchemaError(ValueError):
    """Raised when a document does not match the schema (shape, unknown keys, caps)."""

    def __init__(self, problems: list[SchemaProblem]) -> None:
        super().__init__("; ".join(f"{p.path or '(document)'}: {p.message}" for p in problems))
        self.problems = problems


class MethodNotFoundError(LookupError):
    """Raised when no method or method version matches."""


class MethodConflictError(ValueError):
    """Raised when an action does not fit the state of the method (for example no draft)."""


class MethodInputError(ValueError):
    """Raised for a request that is well-formed but refers to something invalid."""


class MethodPublishBlockedError(ValueError):
    """Raised when a version with error issues is to be published."""

    def __init__(self, version: MethodVersion, issues: list[Issue]) -> None:
        super().__init__(f"Version {version.version} has errors and cannot be published")
        self.version = version
        self.issues = issues


@dataclass(frozen=True, slots=True)
class BindingView:
    """An authority of a method and the team it is bound to, if any."""

    authority_key: str
    label: str
    kind: str
    team_id: uuid.UUID | None
    team_name: str | None


def parse_document(raw: str | bytes | Mapping[str, Any]) -> MethodDefinition:
    """Parse a method document, turning schema failures into :class:`MethodSchemaError`.

    Raises
    ------
    MethodSchemaError
        With one problem per schema violation, each with a dotted path.
    """
    try:
        return parse_definition(raw)
    except MethodDocumentTooLarge as exc:
        raise MethodSchemaError([SchemaProblem(path="", message=str(exc))]) from exc
    except ValidationError as exc:
        problems = [
            SchemaProblem(path=".".join(str(part) for part in error["loc"]), message=error["msg"])
            for error in exc.errors(include_url=False)
        ]
        raise MethodSchemaError(problems) from exc


def stored_definition(version: MethodVersion) -> MethodDefinition:
    """Return the parsed definition of a stored version."""
    return parse_definition(version.definition)


def _serialise(definition: MethodDefinition) -> str:
    clean = definition.model_copy(update={"exported_at": None, "nodus_version": None})
    return dump_definition(clean, indent=None)


def find_method(session: Session, key: str) -> Method | None:
    """Return the method with ``key``, or None."""
    return session.exec(select(Method).where(Method.key == key)).first()


def get_method(session: Session, key: str) -> Method:
    """Return the method with ``key``.

    Raises
    ------
    MethodNotFoundError
        When there is none.
    """
    method = find_method(session, key)
    if method is None:
        raise MethodNotFoundError(f"Method '{key}' not found")
    return method


def list_methods(session: Session, *, include_archived: bool = False) -> list[Method]:
    """Return the methods ordered by name; archived ones only with ``include_archived``."""
    query = select(Method)
    if not include_archived:
        query = query.where(col(Method.archived_at).is_(None))
    rows = session.exec(query).all()
    return sorted(rows, key=lambda m: (m.name.lower(), m.key))


def versions_of(session: Session, method: Method) -> list[MethodVersion]:
    """Return every version of ``method``, newest first."""
    return list(
        session.exec(
            select(MethodVersion)
            .where(MethodVersion.method_id == method.id)
            .order_by(col(MethodVersion.version).desc())
        ).all()
    )


def _version_with_status(session: Session, method: Method, status: str) -> MethodVersion | None:
    return session.exec(
        select(MethodVersion)
        .where(MethodVersion.method_id == method.id)
        .where(MethodVersion.status == status)
    ).first()


def draft_of(session: Session, method: Method) -> MethodVersion | None:
    """Return the draft of ``method``, or None."""
    return _version_with_status(session, method, MethodVersionStatus.Draft.value)


def published_of(session: Session, method: Method) -> MethodVersion | None:
    """Return the published version of ``method``, or None."""
    return _version_with_status(session, method, MethodVersionStatus.Published.value)


def get_version(session: Session, method: Method, number: int) -> MethodVersion:
    """Return version ``number`` of ``method``.

    Raises
    ------
    MethodNotFoundError
        When the method has no such version.
    """
    row = session.exec(
        select(MethodVersion)
        .where(MethodVersion.method_id == method.id)
        .where(MethodVersion.version == number)
    ).first()
    if row is None:
        raise MethodNotFoundError(f"Method '{method.key}' has no version {number}")
    return row


def version_count(session: Session, method: Method) -> int:
    """Return how many versions ``method`` has."""
    return session.exec(
        select(func.count()).select_from(MethodVersion).where(MethodVersion.method_id == method.id)
    ).one()


def project_count(session: Session, method: Method) -> int:
    """Return how many projects run on ``method``, archived projects included."""
    return session.exec(
        select(func.count()).select_from(Project).where(Project.method_id == method.id)
    ).one()


@dataclass(frozen=True, slots=True)
class VersionCount:
    """How many projects are pinned to one version, and how many of them are running."""

    version: int
    count: int
    running: int


def projects_by_version(session: Session, method: Method) -> list[VersionCount]:
    """Count the projects per version of ``method``, archived ones included; newest first."""
    rows = session.exec(
        select(MethodVersion.version, Project.status, Project.archived_at)
        .join(Project, col(Project.method_version_id) == col(MethodVersion.id))
        .where(MethodVersion.method_id == method.id)
    ).all()
    totals: dict[int, list[int]] = {}
    for number, status, archived_at in rows:
        entry = totals.setdefault(number, [0, 0])
        entry[0] += 1
        if archived_at is None and status in RUNNING_STATUSES:
            entry[1] += 1
    return [
        VersionCount(version=number, count=count, running=running)
        for number, (count, running) in sorted(totals.items(), reverse=True)
    ]


def proposal_count(session: Session, method: Method) -> int:
    """Return how many proposals were made for ``method``, whatever their status."""
    return session.exec(
        select(func.count())
        .select_from(ProjectProposal)
        .where(ProjectProposal.method_id == method.id)
    ).one()


def _require_not_archived(method: Method) -> None:
    if method.archived_at is not None:
        raise MethodConflictError(f"Method '{method.key}' is archived; restore it first")


def archive_method(session: Session, method: Method) -> Method:
    """Close ``method`` for new projects and proposals; nothing is removed.

    Its projects keep running on it, and its versions, draft and team bindings
    stay as they are.

    Raises
    ------
    MethodConflictError
        When the method is already archived.
    """
    if method.archived_at is not None:
        raise MethodConflictError(f"Method '{method.key}' is already archived")
    method.archived_at = now_utc()
    method.updated_at = now_utc()
    session.add(method)
    session.commit()
    session.refresh(method)
    return method


def restore_method(session: Session, method: Method) -> Method:
    """Open an archived method again.

    Raises
    ------
    MethodConflictError
        When the method is not archived.
    """
    if method.archived_at is None:
        raise MethodConflictError(f"Method '{method.key}' is not archived")
    method.archived_at = None
    method.updated_at = now_utc()
    session.add(method)
    session.commit()
    session.refresh(method)
    return method


def delete_method(session: Session, method: Method) -> None:
    """Delete a method nothing uses, with its versions and team bindings.

    Raises
    ------
    MethodConflictError
        When a project or a proposal refers to the method.
    """
    projects = project_count(session, method)
    proposals = proposal_count(session, method)
    if projects or proposals:
        raise MethodConflictError(
            f"Method '{method.key}' has {projects} project(s) and {proposals} proposal(s) "
            "and cannot be deleted; archive it instead"
        )
    for binding in session.exec(
        select(AuthorityBinding).where(AuthorityBinding.method_id == method.id)
    ).all():
        session.delete(binding)
    for version in versions_of(session, method):
        session.delete(version)
    session.flush()
    session.delete(method)
    _mark_bundled_seed_done(session)
    session.commit()


def published_method_keys(session: Session) -> set[str]:
    """Return the keys of the methods that are published and not archived."""
    rows = session.exec(
        select(Method.key)
        .join(MethodVersion, col(MethodVersion.method_id) == col(Method.id))
        .where(MethodVersion.status == MethodVersionStatus.Published.value)
        .where(col(Method.archived_at).is_(None))
    ).all()
    return set(rows)


def _bindings(session: Session, method: Method | None) -> dict[str, AuthorityBinding]:
    if method is None:
        return {}
    rows = session.exec(
        select(AuthorityBinding).where(AuthorityBinding.method_id == method.id)
    ).all()
    return {row.authority_key: row for row in rows}


def _unbound_issues(definition: MethodDefinition, bound: Iterable[str]) -> list[Issue]:
    bound_keys = set(bound)
    return [
        Issue(
            severity="warning",
            code="authority_unbound",
            message=(
                f"Team authority '{authority.label}' is not bound to a team in this deployment."
            ),
            path=f"authorities.{index}",
        )
        for index, authority in enumerate(definition.authorities)
        if authority.kind == "team" and authority.key not in bound_keys
    ]


def definition_issues(
    session: Session, definition: MethodDefinition, method: Method | None = None
) -> list[Issue]:
    """Return the validator's issues plus a warning per team authority without a team.

    Parameters
    ----------
    definition
        The definition to check.
    method
        The stored method whose bindings apply; None for a method not stored yet.
    """
    issues = validate_definition(definition, known_methods=published_method_keys(session))
    return issues + _unbound_issues(definition, _bindings(session, method))


def version_issues(session: Session, method: Method, version: MethodVersion) -> list[Issue]:
    """Return the issues of a stored version, bindings of its method included."""
    return definition_issues(session, stored_definition(version), method)


def compare_with_published(
    session: Session, definition: MethodDefinition
) -> DefinitionComparison | None:
    """Compare ``definition`` with the published version of the method with the same key."""
    method = find_method(session, definition.meta.key)
    if method is None:
        return None
    published = published_of(session, method)
    if published is None:
        return None
    return compare_definitions(stored_definition(published), definition)


def _next_version_number(session: Session, method: Method) -> int:
    highest = session.exec(
        select(func.max(MethodVersion.version)).where(MethodVersion.method_id == method.id)
    ).one()
    return (highest or 0) + 1


def _write_draft(
    session: Session, method: Method, definition: MethodDefinition, actor: User | None
) -> MethodVersion:
    actor_id, actor_name = actor_snapshot(actor)
    draft = draft_of(session, method)
    if draft is None:
        draft = MethodVersion(
            method_id=method.id,
            version=_next_version_number(session, method),
            status=MethodVersionStatus.Draft.value,
            definition="",
            schema_version=definition.schema_version,
        )
    draft.definition = _serialise(definition)
    draft.schema_version = definition.schema_version
    draft.label = definition.meta.version_label or None
    draft.created_at = now_utc()
    draft.created_by_id = actor_id
    draft.created_by_name = actor_name
    method.updated_at = now_utc()
    session.add(method)
    session.add(draft)
    session.flush()
    return draft


def save_draft(
    session: Session, method: Method, definition: MethodDefinition, actor: User | None = None
) -> MethodVersion:
    """Create the draft of ``method`` or replace its definition.

    Raises
    ------
    MethodInputError
        When ``meta.key`` differs from the method's key.
    MethodConflictError
        When the method is archived.
    """
    _require_not_archived(method)
    if definition.meta.key != method.key:
        raise MethodInputError(
            f"meta.key '{definition.meta.key}' does not match method '{method.key}'"
        )
    draft = _write_draft(session, method, definition, actor)
    session.commit()
    session.refresh(draft)
    return draft


def delete_draft(session: Session, method: Method) -> None:
    """Delete the draft of ``method``.

    Raises
    ------
    MethodNotFoundError
        When the method has no draft.
    """
    draft = draft_of(session, method)
    if draft is None:
        raise MethodNotFoundError(f"Method '{method.key}' has no draft")
    session.delete(draft)
    method.updated_at = now_utc()
    session.add(method)
    session.commit()


def publish_version(
    session: Session,
    method: Method,
    number: int,
    *,
    change_summary: str | None = None,
    actor: User | None = None,
) -> MethodVersion:
    """Publish draft ``number``; see :func:`publish_with_migration`, without a strategy."""
    version, _ = publish_with_migration(
        session, method, number, change_summary=change_summary, actor=actor
    )
    return version


def publish_with_migration(
    session: Session,
    method: Method,
    number: int,
    *,
    change_summary: str | None = None,
    actor: User | None = None,
    strategy: Strategy | None = None,
    mapping: MigrationMapping | None = None,
) -> tuple[MethodVersion, MigrationResult]:
    """Publish draft ``number``, retire the version before it and move running projects.

    The method's name and description follow the published definition's meta.
    A compatible change upgrades the running projects of the previous version; a
    breaking one needs ``strategy`` (see :mod:`app.services.method_migration`).
    Everything happens in one transaction: on any error nothing is published.

    Raises
    ------
    MethodNotFoundError
        When the version does not exist.
    MethodConflictError
        When the version is not the draft, or the method is archived.
    MethodPublishBlockedError
        When the draft has error issues.
    MigrationRequiredError
        When the change is breaking for running projects and no strategy is given.
    MappingIncompleteError
        When ``migrate`` comes with a mapping that does not cover the projects.
    """
    from app.services import method_migration

    _require_not_archived(method)
    draft = get_version(session, method, number)
    if draft.status != MethodVersionStatus.Draft.value:
        raise MethodConflictError(
            f"Version {number} is {draft.status}; only the draft can be published"
        )
    definition = stored_definition(draft)
    issues = definition_issues(session, definition, method)
    if has_errors(issues):
        raise MethodPublishBlockedError(draft, issues)
    preview, chosen = method_migration.prepare_publish(session, method, draft, strategy, mapping)
    summary = change_summary.strip() or None if change_summary is not None else None

    try:
        previous = published_of(session, method)
        if previous is not None:
            previous.status = MethodVersionStatus.Retired.value
            session.add(previous)
            session.flush()

        actor_id, actor_name = actor_snapshot(actor)
        now = now_utc()
        draft.status = MethodVersionStatus.Published.value
        draft.published_at = now
        draft.published_by_id = actor_id
        draft.published_by_name = actor_name
        if change_summary is not None:
            draft.change_summary = summary
        method.name = definition.meta.name
        method.description = definition.meta.description or None
        method.updated_at = now
        session.add(draft)
        session.add(method)
        session.flush()
        result = method_migration.finish_publish(
            session,
            method,
            preview,
            chosen,
            mapping=mapping,
            summary=draft.change_summary,
            actor=actor,
        )
        session.commit()
    except Exception:
        session.rollback()
        raise
    session.refresh(draft)
    return draft, result


def import_definition(
    session: Session,
    definition: MethodDefinition,
    *,
    publish: bool = False,
    actor: User | None = None,
) -> MethodVersion:
    """Store an imported definition as the draft of its method, creating the method if new.

    With ``publish`` the draft is published at once when it has no error issues.

    Raises
    ------
    MethodPublishBlockedError
        When ``publish`` is set and the definition has errors; the draft is kept.
    MethodConflictError
        When the method with this key is archived.
    """
    method = find_method(session, definition.meta.key)
    if method is not None:
        _require_not_archived(method)
    if method is None:
        method = Method(
            key=definition.meta.key,
            name=definition.meta.name,
            description=definition.meta.description or None,
        )
        session.add(method)
        session.flush()
    draft = _write_draft(session, method, definition, actor)
    session.commit()
    session.refresh(draft)
    if not publish:
        return draft
    return publish_version(session, method, draft.version, actor=actor)


def _reference_definition(session: Session, method: Method) -> MethodDefinition | None:
    version = published_of(session, method) or draft_of(session, method)
    return stored_definition(version) if version is not None else None


def binding_views(session: Session, method: Method) -> list[BindingView]:
    """Return the authorities of the published version (else the draft) with their teams."""
    definition = _reference_definition(session, method)
    if definition is None:
        return []
    bound = _bindings(session, method)
    team_ids = [row.team_id for row in bound.values()]
    teams = (
        {t.id: t for t in session.exec(select(Team).where(col(Team.id).in_(team_ids))).all()}
        if team_ids
        else {}
    )
    views: list[BindingView] = []
    for authority in definition.authorities:
        binding = bound.get(authority.key) if authority.kind == "team" else None
        team = teams.get(binding.team_id) if binding is not None else None
        views.append(
            BindingView(
                authority_key=authority.key,
                label=authority.label,
                kind=authority.kind,
                team_id=team.id if team is not None else None,
                team_name=team.name if team is not None else None,
            )
        )
    return views


def _team_authorities(session: Session, method: Method) -> dict[str, str]:
    labels: dict[str, str] = {}
    for version in (draft_of(session, method), published_of(session, method)):
        if version is None:
            continue
        for authority in stored_definition(version).authorities:
            if authority.kind == "team":
                labels[authority.key] = authority.label
    return labels


def set_bindings(
    session: Session, method: Method, items: Iterable[tuple[str, uuid.UUID | None]]
) -> list[BindingView]:
    """Bind team authorities to teams; a None team removes the binding.

    Authorities not listed keep their binding.

    Raises
    ------
    MethodInputError
        When an authority is not a team authority of the published version or
        the draft, or a team does not exist.
    MethodConflictError
        When an authority to unbind has open submissions waiting for it.
    """
    allowed = _team_authorities(session, method)
    wanted = dict(items)
    for authority_key, team_id in wanted.items():
        if authority_key not in allowed:
            raise MethodInputError(
                f"'{authority_key}' is not a team authority of method '{method.key}'"
            )
        if team_id is not None and session.get(Team, team_id) is None:
            raise MethodInputError(f"Team {team_id} does not exist")
    existing = _bindings(session, method)
    for authority_key, team_id in wanted.items():
        if team_id is None and authority_key in existing:
            waiting = waiting_attempts(session, method.id, authority_key)
            if waiting:
                raise MethodConflictError(
                    f"Authority '{allowed[authority_key]}' has {waiting} open submission(s) "
                    "waiting for a decision; decide or withdraw them first"
                )
    for authority_key, team_id in wanted.items():
        row = existing.get(authority_key)
        if team_id is None:
            if row is not None:
                session.delete(row)
            continue
        if row is None:
            row = AuthorityBinding(
                method_id=method.id, authority_key=authority_key, team_id=team_id
            )
        row.team_id = team_id
        session.add(row)
    method.updated_at = now_utc()
    session.add(method)
    session.commit()
    return binding_views(session, method)


def export_filename(method: Method, version: MethodVersion) -> str:
    """Return the download name of an exported version."""
    return f"{method.key}-v{version.version}{EXPORT_SUFFIX}"


def export_document(
    version: MethodVersion, nodus_version: str | None, *, editor_notes: bool = True
) -> str:
    """Return a stored version as a method file with the export envelope filled in.

    Parameters
    ----------
    version
        The stored version.
    nodus_version
        The running Nodus version, recorded in the envelope.
    editor_notes
        Keep the notes for editors; False for callers who are not admins.
    """
    stored = stored_definition(version)
    if not editor_notes:
        stored = MethodDefinition.model_validate(strip_editor_notes(definition_json(version)))
    definition = stored.model_copy(
        update={"exported_at": now_utc(), "nodus_version": (nodus_version or None)}
    )
    return dump_definition(definition)


def team_binding_usage(session: Session, team: Team) -> str | None:
    """Report the authorities ``team`` is bound to, for the team delete check."""
    rows = session.exec(select(AuthorityBinding).where(AuthorityBinding.team_id == team.id)).all()
    reasons: list[str] = []
    for row in rows:
        method = session.get(Method, row.method_id)
        if method is None:
            continue
        label = _team_authorities(session, method).get(row.authority_key)
        if label is not None:
            reasons.append(f"Team is bound to authority '{label}' of method '{method.name}'")
    return "; ".join(reasons) or None


register_team_usage_check(team_binding_usage)


def waiting_attempts(session: Session, method_id: uuid.UUID, authority_key: str) -> int:
    """Count open checkpoint attempts on the method's projects that wait for this authority."""
    return session.exec(
        select(func.count())
        .select_from(CheckpointReview)
        .join(CheckpointAttempt, col(CheckpointAttempt.id) == col(CheckpointReview.attempt_id))
        .join(Project, col(Project.id) == col(CheckpointAttempt.project_id))
        .where(CheckpointReview.authority_key == authority_key)
        .where(CheckpointReview.status == ReviewStatus.Pending.value)
        .where(CheckpointAttempt.status == AttemptStatus.Open.value)
        .where(Project.method_id == method_id)
    ).one()


def team_waiting_usage(session: Session, team: Team) -> str | None:
    """Report open submissions waiting for ``team``'s decision, for the team delete check."""
    rows = session.exec(select(AuthorityBinding).where(AuthorityBinding.team_id == team.id)).all()
    waiting = sum(waiting_attempts(session, row.method_id, row.authority_key) for row in rows)
    if not waiting:
        return None
    return f"{waiting} open submission(s) wait for this team's decision"


register_team_usage_check(team_waiting_usage)


def load_bundled_definition() -> MethodDefinition:
    """Read the method file shipped with Nodus."""
    return parse_definition(BUNDLED_METHOD_FILE.read_bytes())


def _mark_bundled_seed_done(session: Session) -> None:
    row = session.exec(select(Setting).where(Setting.key == BUNDLED_SEED_SETTING)).first()
    if row is None:
        session.add(Setting(key=BUNDLED_SEED_SETTING, value="1"))


def seed_bundled_method(session: Session) -> MethodVersion | None:
    """Import and publish the bundled method once, in a database without methods.

    Never runs once any method exists or has existed, so an admin's changes are
    never overwritten and a deleted method does not come back. Team authorities
    stay unbound.

    Returns
    -------
    MethodVersion | None
        The published version, or None when nothing was seeded.
    """
    done = session.exec(select(Setting).where(Setting.key == BUNDLED_SEED_SETTING)).first()
    if done is not None:
        return None
    _mark_bundled_seed_done(session)
    if session.exec(select(Method.id)).first() is not None:
        session.commit()
        return None
    try:
        version = import_definition(session, load_bundled_definition(), publish=True)
    except MethodPublishBlockedError as exc:
        _log.warning("Bundled method stored as a draft; it has errors: %s", exc.issues)
        return None
    _log.info("Installed and published the bundled method %s.", BUNDLED_METHOD_FILE.name)
    return version


def issue_dict(issue: Issue) -> dict[str, str]:
    """Return an issue as a JSON-ready mapping."""
    return {
        "severity": issue.severity,
        "code": issue.code,
        "message": issue.message,
        "path": issue.path,
    }


def definition_json(version: MethodVersion, *, editor_notes: bool = True) -> dict[str, Any]:
    """Return the stored definition of ``version`` as a JSON object.

    With ``editor_notes`` False the notes for editors are left out, for callers
    who are not admins.
    """
    data: dict[str, Any] = json.loads(version.definition)
    return data if editor_notes else strip_editor_notes(data)
