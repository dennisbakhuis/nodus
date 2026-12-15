"""Moving running projects to a newer version of their method.

A project is pinned to one method version. When a version is published it is
compared with the version published before it. A compatible change moves every
running project of that previous version at once; a breaking change needs a
strategy: publish for new projects only, or migrate with a mapping of the
phases, tracks and paths that no longer exist. Projects with an open or draft
checkpoint attempt finish that attempt on their own version first: they get a
pending event and move in :func:`upgrade_if_possible` once the attempt closes.

Stopped and completed projects never move. Past decisions are never touched.
Values of fields and step progress stay keyed as they are; keys the new version
no longer defines stay in the stored JSON and are simply not shown. A field
whose type changed and whose value no longer fits is kept under
``<key>@v<old version>``.
"""

import enum
import uuid
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from sqlmodel import Session, col, select

from app.models.method import Method, MethodVersion, MethodVersionStatus
from app.models.person import Person
from app.models.project import (
    PROJECT_RECORD_TYPE,
    AttemptStatus,
    CheckpointAttempt,
    Project,
    ProjectEvent,
    ProjectRoleAssignment,
)
from app.models.user import User
from app.schemas.method import MethodDefinition
from app.services import grants
from app.services.method_logic import (
    DefinitionChange,
    DefinitionComparison,
    compare_definitions,
    path_group_map,
)
from app.services.methods import (
    RUNNING_STATUSES,
    MethodConflictError,
    MethodNotFoundError,
    get_version,
    published_of,
    stored_definition,
)
from app.services.projects import (
    ProjectInputError,
    add_event,
    authority_role_keys,
    dumps,
    is_admin,
    loads,
    merge_field_values,
    phase_label,
)

UPGRADED_EVENT = "method_upgraded"
HOLDER_RELEASED_EVENT = "role_holder_released"
MIGRATED_EVENT = "method_migrated"
PENDING_EVENT = "method_upgrade_pending"
WAITING_ATTEMPT_STATUSES = (AttemptStatus.Open.value, AttemptStatus.Draft.value)
SET_ASIDE_SUFFIX = "@v"


class Strategy(enum.StrEnum):
    """What happens to running projects when a version is published."""

    Upgrade = "upgrade"
    NewProjectsOnly = "new_projects_only"
    Migrate = "migrate"


@dataclass(frozen=True, slots=True)
class MigrationMapping:
    """Where projects go for keys the target version no longer has; None clears."""

    phases: Mapping[str, str] = field(default_factory=dict)
    tracks: Mapping[str, str | None] = field(default_factory=dict)
    paths: Mapping[str, str | None] = field(default_factory=dict)

    def as_dict(self) -> dict[str, dict[str, Any]]:
        """Return the mapping as plain JSON-ready dicts."""
        return {"phases": dict(self.phases), "tracks": dict(self.tracks), "paths": dict(self.paths)}

    @classmethod
    def from_dict(cls, data: Mapping[str, Any] | None) -> MigrationMapping:
        """Build a mapping from stored JSON; missing parts are empty."""
        data = data or {}
        return cls(
            phases=dict(data.get("phases") or {}),
            tracks=dict(data.get("tracks") or {}),
            paths=dict(data.get("paths") or {}),
        )


@dataclass(slots=True)
class Need:
    """A key the target version lacks and the projects (identifiers) that use it."""

    key: str
    label: str
    group_key: str | None = None
    projects: list[str] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class ProjectRef:
    """A project as listed in a preview, with labels from its own version."""

    identifier: str
    title: str
    status: str
    version: int
    phase_key: str
    phase_label: str | None
    track_key: str | None
    paths: dict[str, str]


@dataclass(frozen=True, slots=True)
class WaitingRef:
    """A project whose open or draft attempt must close before it moves."""

    project: ProjectRef
    attempts: list[tuple[str | None, str]]


@dataclass(frozen=True, slots=True)
class ProjectNeeds:
    """What one project lacks in the target version."""

    phase: str | None
    track: str | None
    paths: tuple[str, ...]
    fields_set_aside: tuple[str, ...]

    @property
    def empty(self) -> bool:
        """True when the project fits the target version as it is."""
        return self.phase is None and self.track is None and not self.paths


@dataclass(slots=True)
class MigrationPreview:
    """What publishing or migrating to ``to_version`` means for running projects."""

    method_key: str
    from_version: MethodVersion | None
    to_version: MethodVersion
    comparison: DefinitionComparison
    running_by_version: list[tuple[int, int]]
    candidates: list[Project]
    would_move: list[str]
    waiting: list[WaitingRef]
    needs_phases: list[Need]
    needs_tracks: list[Need]
    needs_paths: list[Need]
    fields_set_aside: list[Need]
    waiting_ids: set[uuid.UUID] = field(default_factory=set)

    @property
    def strategy_required(self) -> bool:
        """True when the change is breaking and running projects are on the old version."""
        return not self.comparison.compatible and bool(self.candidates)


@dataclass(slots=True)
class MigrationResult:
    """Identifiers of the projects moved now and of those that wait for an attempt."""

    to_version: int
    strategy: Strategy
    upgraded: list[str] = field(default_factory=list)
    migrated: list[str] = field(default_factory=list)
    waiting: list[str] = field(default_factory=list)


class MigrationRequiredError(ValueError):
    """Raised when a breaking version is published without a strategy for running projects."""

    def __init__(self, preview: MigrationPreview) -> None:
        super().__init__(
            f"Version {preview.to_version.version} has breaking changes for "
            f"{len(preview.candidates)} running project(s); choose a strategy"
        )
        self.preview = preview


class MappingIncompleteError(ValueError):
    """Raised when a mapping leaves affected projects uncovered or names unknown keys."""

    def __init__(
        self,
        phases: list[Need],
        tracks: list[Need],
        paths: list[Need],
        invalid: list[str],
    ) -> None:
        parts = [f"{len(n)} {name}" for name, n in (("phase(s)", phases), ("track(s)", tracks))]
        parts.append(f"{len(paths)} path(s)")
        message = "The mapping is incomplete: " + ", ".join(parts) + " unmapped"
        if invalid:
            message += "; " + "; ".join(invalid)
        super().__init__(message)
        self.phases = phases
        self.tracks = tracks
        self.paths = paths
        self.invalid = invalid


def is_running(project: Project) -> bool:
    """Whether the project is not archived and planned, active or on hold."""
    return project.archived_at is None and project.status in RUNNING_STATUSES


def running_projects(
    session: Session, method_id: uuid.UUID, version_id: uuid.UUID | None = None
) -> list[Project]:
    """Return the running projects of a method, optionally only those on one version."""
    query = (
        select(Project)
        .where(Project.method_id == method_id)
        .where(col(Project.archived_at).is_(None))
        .where(col(Project.status).in_(RUNNING_STATUSES))
    )
    if version_id is not None:
        query = query.where(Project.method_version_id == version_id)
    return list(session.exec(query.order_by(col(Project.identifier))).all())


def waiting_attempts(
    session: Session, project_ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, list[CheckpointAttempt]]:
    """Return the open and draft attempts per project."""
    ids = list(project_ids)
    if not ids:
        return {}
    rows = session.exec(
        select(CheckpointAttempt)
        .where(col(CheckpointAttempt.project_id).in_(ids))
        .where(col(CheckpointAttempt.status).in_(WAITING_ATTEMPT_STATUSES))
    ).all()
    found: dict[uuid.UUID, list[CheckpointAttempt]] = defaultdict(list)
    for row in rows:
        found[row.project_id].append(row)
    return found


class _Definitions:
    """Parsed definitions and versions by id, for one request."""

    def __init__(self, session: Session) -> None:
        self.session = session
        self._versions: dict[uuid.UUID, MethodVersion] = {}
        self._definitions: dict[uuid.UUID, MethodDefinition] = {}

    def version(self, version_id: uuid.UUID) -> MethodVersion:
        if version_id not in self._versions:
            row = self.session.get(MethodVersion, version_id)
            if row is None:
                raise MethodNotFoundError(f"Method version {version_id} not found")
            self._versions[version_id] = row
        return self._versions[version_id]

    def definition(self, version_id: uuid.UUID) -> MethodDefinition:
        if version_id not in self._definitions:
            self._definitions[version_id] = stored_definition(self.version(version_id))
        return self._definitions[version_id]


def project_ref(
    project: Project, version: MethodVersion, definition: MethodDefinition
) -> ProjectRef:
    """Describe a project with the labels of the version it is on."""
    return ProjectRef(
        identifier=project.identifier,
        title=project.title,
        status=project.status,
        version=version.version,
        phase_key=project.phase_key,
        phase_label=phase_label(definition, project.phase_key),
        track_key=project.track_key,
        paths={str(k): str(v) for k, v in loads(project.paths).items()},
    )


def _value_fits(definition: MethodDefinition, key: str, value: Any) -> bool:
    try:
        merge_field_values(definition, {}, {key: value})
    except ProjectInputError:
        return False
    return True


def project_needs(project: Project, old: MethodDefinition, new: MethodDefinition) -> ProjectNeeds:
    """Return the phase, track and paths of a project that ``new`` lacks, and misfit values."""
    new_phases = {phase.key for phase in new.phases}
    new_tracks = {track.key for track in new.tracks}
    new_paths = path_group_map(new)
    old_types = {item.key: item.type for item in old.fields}
    new_types = {item.key: item.type for item in new.fields}
    set_aside = tuple(
        sorted(
            key
            for key, value in loads(project.field_values).items()
            if key in old_types
            and key in new_types
            and old_types[key] != new_types[key]
            and not _value_fits(new, key, value)
        )
    )
    return ProjectNeeds(
        phase=project.phase_key if project.phase_key not in new_phases else None,
        track=(
            project.track_key
            if project.track_key is not None and project.track_key not in new_tracks
            else None
        ),
        paths=tuple(
            str(path) for path in loads(project.paths).values() if str(path) not in new_paths
        ),
        fields_set_aside=set_aside,
    )


def _labels(definition: MethodDefinition) -> dict[str, dict[str, str]]:
    return {
        "phases": {p.key: p.label for p in definition.phases},
        "tracks": {t.key: t.label for t in definition.tracks},
        "paths": {p.key: p.label for g in definition.path_groups for p in g.paths},
        "fields": {f.key: f.label for f in definition.fields},
    }


def _add_need(
    needs: dict[str, Need], key: str, label: str, identifier: str, group: str | None = None
) -> None:
    need = needs.setdefault(key, Need(key=key, label=label, group_key=group))
    need.projects.append(identifier)


def running_by_version(session: Session, method: Method) -> list[tuple[int, int]]:
    """Return ``(version, running project count)`` per version, newest first."""
    counts: dict[uuid.UUID, int] = defaultdict(int)
    for project in running_projects(session, method.id):
        counts[project.method_version_id] += 1
    rows = session.exec(select(MethodVersion).where(MethodVersion.method_id == method.id)).all()
    numbers = {row.id: row.version for row in rows}
    return sorted(
        ((numbers[vid], count) for vid, count in counts.items() if vid in numbers),
        reverse=True,
    )


def build_preview(
    session: Session,
    method: Method,
    from_version: MethodVersion | None,
    to_version: MethodVersion,
    *,
    projects: Sequence[Project] | None = None,
) -> MigrationPreview:
    """Compare two versions and list what moving the running projects of ``from_version`` needs.

    Parameters
    ----------
    from_version
        The version the projects are on; None when nothing was published yet.
    to_version
        The version they would move to.
    projects
        Limit the candidates to these projects (all running ones on ``from_version``
        when None).
    """
    to_definition = stored_definition(to_version)
    if from_version is None:
        comparison = DefinitionComparison(compatible=True, changes=[])
        candidates: list[Project] = []
    else:
        from_definition = stored_definition(from_version)
        comparison = compare_definitions(from_definition, to_definition)
        candidates = (
            list(projects)
            if projects is not None
            else running_projects(session, method.id, from_version.id)
        )
    attempts = waiting_attempts(session, (p.id for p in candidates))
    needs: dict[str, dict[str, Need]] = {"phases": {}, "tracks": {}, "paths": {}, "fields": {}}
    waiting: list[WaitingRef] = []
    would_move: list[str] = []
    if from_version is not None and candidates:
        labels = _labels(from_definition)
        group_of = path_group_map(from_definition)
        for project in candidates:
            found = project_needs(project, from_definition, to_definition)
            if found.phase is not None:
                label = labels["phases"].get(found.phase, found.phase)
                _add_need(needs["phases"], found.phase, label, project.identifier)
            if found.track is not None:
                label = labels["tracks"].get(found.track, found.track)
                _add_need(needs["tracks"], found.track, label, project.identifier)
            for path in found.paths:
                label = labels["paths"].get(path, path)
                _add_need(needs["paths"], path, label, project.identifier, group_of.get(path))
            for key in found.fields_set_aside:
                label = labels["fields"].get(key, key)
                _add_need(needs["fields"], key, label, project.identifier)
            if project.id in attempts:
                waiting.append(
                    WaitingRef(
                        project=project_ref(project, from_version, from_definition),
                        attempts=[(a.checkpoint_key, a.status) for a in attempts[project.id]],
                    )
                )
            else:
                would_move.append(project.identifier)
    return MigrationPreview(
        method_key=method.key,
        from_version=from_version,
        to_version=to_version,
        comparison=comparison,
        running_by_version=running_by_version(session, method),
        candidates=candidates,
        would_move=would_move,
        waiting=waiting,
        needs_phases=list(needs["phases"].values()),
        needs_tracks=list(needs["tracks"].values()),
        needs_paths=list(needs["paths"].values()),
        fields_set_aside=list(needs["fields"].values()),
        waiting_ids=set(attempts),
    )


def publish_preview(session: Session, method: Method, number: int) -> MigrationPreview:
    """Preview publishing draft ``number`` against the published version.

    Raises
    ------
    MethodNotFoundError
        When the version does not exist.
    MethodConflictError
        When the version is not the draft.
    """
    draft = get_version(session, method, number)
    if draft.status != MethodVersionStatus.Draft.value:
        raise MethodConflictError(f"Version {number} is {draft.status}; only a draft is previewed")
    return build_preview(session, method, published_of(session, method), draft)


def _published_target(session: Session, method: Method) -> MethodVersion:
    published = published_of(session, method)
    if published is None:
        raise MethodNotFoundError(f"Method '{method.key}' has no published version")
    return published


def _earlier_version(session: Session, method: Method, number: int) -> MethodVersion:
    version = get_version(session, method, number)
    if version.status != MethodVersionStatus.Retired.value:
        raise MethodConflictError(
            f"Version {number} is {version.status}; only projects on a retired version migrate"
        )
    return version


def migration_preview(session: Session, method: Method, number: int) -> MigrationPreview:
    """Preview moving the running projects of retired version ``number`` to the published one.

    Raises
    ------
    MethodNotFoundError
        When the version does not exist or nothing is published.
    MethodConflictError
        When ``number`` is the published version or a draft.
    """
    published = _published_target(session, method)
    return build_preview(session, method, _earlier_version(session, method, number), published)


def mapping_problems(mapping: MigrationMapping, definition: MethodDefinition) -> list[str]:
    """Return why mapping targets do not exist in ``definition``."""
    phases = {phase.key for phase in definition.phases}
    tracks = {track.key for track in definition.tracks}
    paths = path_group_map(definition)
    problems = [
        f"phase '{old}' maps to '{new}', which is not a phase of the new version"
        for old, new in mapping.phases.items()
        if new not in phases
    ]
    problems += [
        f"track '{old}' maps to '{new}', which is not a track of the new version"
        for old, new in mapping.tracks.items()
        if new is not None and new not in tracks
    ]
    problems += [
        f"path '{old}' maps to '{new}', which is not a path of the new version"
        for old, new in mapping.paths.items()
        if new is not None and new not in paths
    ]
    return problems


def _uncovered(needs: Sequence[Need], keys: Mapping[str, Any], skip: set[str]) -> list[Need]:
    missing: list[Need] = []
    for need in needs:
        if need.key in keys:
            continue
        projects = [identifier for identifier in need.projects if identifier not in skip]
        if projects:
            missing.append(Need(need.key, need.label, need.group_key, projects))
    return missing


def check_mapping(preview: MigrationPreview, mapping: MigrationMapping) -> None:
    """Check that ``mapping`` covers every affected project that can move now.

    Raises
    ------
    MappingIncompleteError
        Listing the unmapped keys with their projects and the unknown targets.
    """
    skip = {ref.project.identifier for ref in preview.waiting}
    phases = _uncovered(preview.needs_phases, mapping.phases, skip)
    tracks = _uncovered(preview.needs_tracks, mapping.tracks, skip)
    paths = _uncovered(preview.needs_paths, mapping.paths, skip)
    invalid = mapping_problems(mapping, stored_definition(preview.to_version))
    if phases or tracks or paths or invalid:
        raise MappingIncompleteError(phases, tracks, paths, invalid)


def _covers(needs: ProjectNeeds, mapping: MigrationMapping) -> bool:
    return (
        (needs.phase is None or needs.phase in mapping.phases)
        and (needs.track is None or needs.track in mapping.tracks)
        and all(path in mapping.paths for path in needs.paths)
    )


def _change_text(comparison: DefinitionComparison, summary: str | None) -> str:
    if summary:
        return summary
    count = len(comparison.changes)
    return f"{count} change{'s' if count != 1 else ''}" if count else "no changes"


def _release_self_named_holders(
    session: Session,
    project: Project,
    from_definition: MethodDefinition,
    to_definition: MethodDefinition,
    actor: User | None,
) -> None:
    """Unlink the account of holders who could not have named themselves for a deciding role.

    A role that only becomes an authority in ``to_definition`` was filled without
    the check that only an admin names themselves. A holder whose account is a
    lead or editor of the project, and not an admin, keeps the name but loses the
    account link, so a writer or admin records that decision on their behalf.
    """
    new_roles = authority_role_keys(to_definition) - authority_role_keys(from_definition)
    if not new_roles:
        return
    rows = session.exec(
        select(ProjectRoleAssignment)
        .where(ProjectRoleAssignment.project_id == project.id)
        .where(col(ProjectRoleAssignment.role_key).in_(sorted(new_roles)))
    ).all()
    for row in rows:
        account_id = row.user_id
        if account_id is None and row.person_id is not None:
            person = session.get(Person, row.person_id)
            account_id = person.user_id if person is not None else None
        account = session.get(User, account_id) if account_id is not None else None
        if account is None or is_admin(account):
            continue
        if grants.user_level(session, PROJECT_RECORD_TYPE, project.id, account) is None:
            continue
        row.user_id = None
        row.person_id = None
        session.add(row)
        add_event(
            session,
            project,
            actor,
            HOLDER_RELEASED_EVENT,
            f"{row.name} now decides '{row.role_key}' through a writer or admin, "
            "because they work on this project",
            {"role_key": row.role_key, "user_id": str(account.id)},
        )


def _apply(
    session: Session,
    project: Project,
    from_version: MethodVersion,
    from_definition: MethodDefinition,
    to_version: MethodVersion,
    to_definition: MethodDefinition,
    *,
    mapping: MigrationMapping | None,
    summary: str,
    actor: User | None,
) -> None:
    """Move one project to ``to_version``; ``mapping`` None means a compatible upgrade."""
    _release_self_named_holders(session, project, from_definition, to_definition, actor)
    needs = project_needs(project, from_definition, to_definition)
    group_of = path_group_map(to_definition)
    method = session.get(Method, project.method_id)
    detail: dict[str, Any] = {
        "method_key": method.key if method is not None else None,
        "from_version": from_version.version,
        "to_version": to_version.version,
        "from_version_id": str(from_version.id),
        "to_version_id": str(to_version.id),
    }
    if mapping is None:
        project.method_version_id = to_version.id
        add_event(
            session,
            project,
            actor,
            UPGRADED_EVENT,
            f"Upgraded to version {to_version.version}: {summary}",
            detail,
        )
        return
    phase_change: list[str] | None = None
    if needs.phase is not None:
        phase_change = [needs.phase, mapping.phases[needs.phase]]
        project.phase_key = mapping.phases[needs.phase]
    track_change: list[str | None] | None = None
    if needs.track is not None:
        track_change = [needs.track, mapping.tracks[needs.track]]
        project.track_key = mapping.tracks[needs.track]
    paths_applied: dict[str, str | None] = {}
    new_paths: dict[str, str] = {}
    for raw in loads(project.paths).values():
        path = str(raw)
        if path in group_of:
            new_paths[group_of[path]] = path
            continue
        target = mapping.paths.get(path)
        paths_applied[path] = target
        if target is not None:
            new_paths[group_of[target]] = target
    project.paths = dumps(new_paths)
    if needs.fields_set_aside:
        values = loads(project.field_values)
        for key in needs.fields_set_aside:
            values[f"{key}{SET_ASIDE_SUFFIX}{from_version.version}"] = values.pop(key)
        project.field_values = dumps(values)
    project.method_version_id = to_version.id
    detail.update(
        {
            "phase": phase_change,
            "track": track_change,
            "paths": paths_applied,
            "fields_set_aside": list(needs.fields_set_aside),
            "mapping": mapping.as_dict(),
        }
    )
    add_event(
        session,
        project,
        actor,
        MIGRATED_EVENT,
        f"Migrated from version {from_version.version} to version {to_version.version}",
        detail,
    )


def _pending_for(session: Session, project: Project, version_id: uuid.UUID) -> ProjectEvent | None:
    """Return the latest pending upgrade event of a project that targets ``version_id``."""
    rows = session.exec(
        select(ProjectEvent)
        .where(ProjectEvent.project_id == project.id)
        .where(ProjectEvent.kind == PENDING_EVENT)
        .order_by(col(ProjectEvent.at).desc())
    ).all()
    target = str(version_id)
    return next((row for row in rows if loads(row.detail).get("to_version_id") == target), None)


def _mark_pending(
    session: Session,
    project: Project,
    to_version: MethodVersion,
    *,
    mapping: MigrationMapping | None,
    summary: str,
    actor: User | None,
) -> None:
    detail = {
        "to_version": to_version.version,
        "to_version_id": str(to_version.id),
        "mapping": mapping.as_dict() if mapping is not None else None,
        "summary": summary,
    }
    existing = _pending_for(session, project, to_version.id)
    if existing is not None and loads(existing.detail) == detail:
        return
    add_event(
        session,
        project,
        actor,
        PENDING_EVENT,
        f"Upgrade to version {to_version.version} waits for the open checkpoint",
        detail,
    )


def move_projects(
    session: Session,
    preview: MigrationPreview,
    strategy: Strategy,
    *,
    mapping: MigrationMapping | None = None,
    summary: str | None = None,
    actor: User | None = None,
) -> MigrationResult:
    """Move the candidates of a preview; no commit.

    ``Strategy.Upgrade`` needs a compatible preview; ``Strategy.Migrate`` applies
    ``mapping`` (check it first with :func:`check_mapping`); ``NewProjectsOnly``
    moves nothing. Projects with an open or draft attempt get a pending event.
    """
    to_version = preview.to_version
    result = MigrationResult(to_version=to_version.version, strategy=strategy)
    if strategy is Strategy.NewProjectsOnly or preview.from_version is None:
        return result
    text = _change_text(preview.comparison, summary)
    applied = mapping if strategy is Strategy.Migrate else None
    from_definition = stored_definition(preview.from_version)
    to_definition = stored_definition(to_version)
    for project in preview.candidates:
        if project.id in preview.waiting_ids:
            _mark_pending(session, project, to_version, mapping=applied, summary=text, actor=actor)
            result.waiting.append(project.identifier)
            continue
        _apply(
            session,
            project,
            preview.from_version,
            from_definition,
            to_version,
            to_definition,
            mapping=applied,
            summary=text,
            actor=actor,
        )
        (result.migrated if applied is not None else result.upgraded).append(project.identifier)
    return result


def _carry_pending(
    session: Session,
    method: Method,
    previous: MethodVersion,
    published: MethodVersion,
    summary: str,
    actor: User | None,
    result: MigrationResult,
) -> None:
    """Point pending upgrades for ``previous`` at ``published`` after a compatible publish."""
    for project in running_projects(session, method.id):
        if project.method_version_id in (previous.id, published.id):
            continue
        pending = _pending_for(session, project, previous.id)
        if pending is None:
            continue
        stored = loads(pending.detail).get("mapping")
        mapping = MigrationMapping.from_dict(stored) if stored is not None else None
        _mark_pending(session, project, published, mapping=mapping, summary=summary, actor=actor)
        if upgrade_if_possible(session, project, actor):
            result.upgraded.append(project.identifier)
        else:
            result.waiting.append(project.identifier)


def resolve_strategy(preview: MigrationPreview, requested: Strategy | None) -> Strategy:
    """Return the strategy a publish uses.

    Raises
    ------
    MigrationRequiredError
        When the change is breaking for running projects and no strategy is given.
    """
    if requested is Strategy.NewProjectsOnly:
        return requested
    if preview.comparison.compatible:
        return Strategy.Upgrade
    if not preview.candidates:
        return Strategy.NewProjectsOnly
    if requested is None or requested is Strategy.Upgrade:
        raise MigrationRequiredError(preview)
    return requested


def prepare_publish(
    session: Session,
    method: Method,
    draft: MethodVersion,
    strategy: Strategy | None,
    mapping: MigrationMapping | None,
) -> tuple[MigrationPreview, Strategy]:
    """Preview a publish and settle its strategy before anything is written.

    Raises
    ------
    MigrationRequiredError
        Breaking for running projects without a strategy.
    MappingIncompleteError
        ``migrate`` with a mapping that misses affected projects or names unknown keys.
    """
    preview = build_preview(session, method, published_of(session, method), draft)
    chosen = resolve_strategy(preview, strategy)
    if chosen is Strategy.Migrate:
        check_mapping(preview, mapping or MigrationMapping())
    return preview, chosen


def _outcome_line(result: MigrationResult, kept: int, from_version: int | None) -> str | None:
    parts = []
    if result.upgraded:
        parts.append(f"{len(result.upgraded)} upgraded")
    if result.migrated:
        parts.append(f"{len(result.migrated)} migrated")
    if result.waiting:
        parts.append(f"{len(result.waiting)} waiting for an open checkpoint")
    if kept and from_version is not None:
        parts.append(f"{kept} kept on version {from_version}")
    return f"Running projects: {', '.join(parts)}." if parts else None


def finish_publish(
    session: Session,
    method: Method,
    preview: MigrationPreview,
    strategy: Strategy,
    *,
    mapping: MigrationMapping | None,
    summary: str | None,
    actor: User | None,
) -> MigrationResult:
    """Move running projects after the draft of ``preview`` was marked published; no commit."""
    published = preview.to_version
    result = move_projects(
        session, preview, strategy, mapping=mapping, summary=summary, actor=actor
    )
    if strategy is Strategy.Upgrade and preview.from_version is not None:
        text = _change_text(preview.comparison, summary)
        _carry_pending(session, method, preview.from_version, published, text, actor, result)
    kept = len(preview.candidates) if strategy is Strategy.NewProjectsOnly else 0
    from_number = preview.from_version.version if preview.from_version is not None else None
    line = _outcome_line(result, kept, from_number)
    if line is not None:
        published.change_summary = "\n\n".join(filter(None, [published.change_summary, line]))
        session.add(published)
    session.flush()
    return result


def upgrade_if_possible(session: Session, project: Project, actor: User | None = None) -> bool:
    """Move a project whose upgrade waited for an attempt, once nothing holds it; no commit.

    The project moves to the published version when it is running, has no open
    or draft attempt, and a pending upgrade event names that version: at once
    when the change is compatible, else with the stored mapping when it covers
    the project. Call it after an attempt is decided or withdrawn.

    Returns
    -------
    bool
        True when the project moved.
    """
    if not is_running(project):
        return False
    if waiting_attempts(session, [project.id]):
        return False
    method = session.get(Method, project.method_id)
    published = published_of(session, method) if method is not None else None
    if published is None or published.id == project.method_version_id:
        return False
    pending = _pending_for(session, project, published.id)
    if pending is None:
        return False
    detail = loads(pending.detail)
    from_version = session.get(MethodVersion, project.method_version_id)
    if from_version is None:
        return False
    from_definition = stored_definition(from_version)
    to_definition = stored_definition(published)
    comparison = compare_definitions(from_definition, to_definition)
    summary = str(detail.get("summary") or _change_text(comparison, published.change_summary))
    mapping: MigrationMapping | None = None
    if not comparison.compatible:
        if detail.get("mapping") is None:
            return False
        mapping = MigrationMapping.from_dict(detail["mapping"])
        needs = project_needs(project, from_definition, to_definition)
        if not _covers(needs, mapping) or mapping_problems(mapping, to_definition):
            return False
    _apply(
        session,
        project,
        from_version,
        from_definition,
        published,
        to_definition,
        mapping=mapping,
        summary=summary,
        actor=actor,
    )
    session.flush()
    return True


def migrate_version(
    session: Session,
    method: Method,
    number: int,
    mapping: MigrationMapping | None,
    actor: User | None = None,
) -> MigrationResult:
    """Move the running projects of retired version ``number`` to the published version.

    Raises
    ------
    MethodNotFoundError
        When the version does not exist or nothing is published.
    MethodConflictError
        When ``number`` is the published version or a draft.
    MappingIncompleteError
        When the change is breaking and the mapping does not cover the projects.
    """
    preview = migration_preview(session, method, number)
    return _commit_move(session, preview, mapping, actor)


def _commit_move(
    session: Session,
    preview: MigrationPreview,
    mapping: MigrationMapping | None,
    actor: User | None,
) -> MigrationResult:
    strategy = Strategy.Upgrade if preview.comparison.compatible else Strategy.Migrate
    if strategy is Strategy.Migrate:
        mapping = mapping or MigrationMapping()
        check_mapping(preview, mapping)
    try:
        result = move_projects(
            session,
            preview,
            strategy,
            mapping=mapping,
            summary=preview.to_version.change_summary,
            actor=actor,
        )
        session.commit()
    except Exception:
        session.rollback()
        raise
    return result


def migrate_project(
    session: Session,
    method: Method,
    project: Project,
    mapping: MigrationMapping | None,
    actor: User | None = None,
) -> MigrationResult:
    """Move one running project to the published version of its method.

    Raises
    ------
    MethodNotFoundError
        When the project is not on ``method`` or nothing is published.
    MethodConflictError
        When the project is not running, already on the published version, or
        has an open or draft attempt.
    MappingIncompleteError
        When the change is breaking and the mapping does not cover the project.
    """
    if project.method_id != method.id:
        raise MethodNotFoundError(f"Project '{project.identifier}' is not on '{method.key}'")
    published = _published_target(session, method)
    if not is_running(project):
        raise MethodConflictError(
            f"Project '{project.identifier}' is {project.status}"
            + (" and archived" if project.archived_at is not None else "")
            + "; it keeps its version"
        )
    if project.method_version_id == published.id:
        raise MethodConflictError(
            f"Project '{project.identifier}' is already on version {published.version}"
        )
    if waiting_attempts(session, [project.id]):
        raise MethodConflictError(
            f"Project '{project.identifier}' has an open checkpoint attempt; "
            "it moves once that is decided or withdrawn"
        )
    from_version = session.get(MethodVersion, project.method_version_id)
    if from_version is None:
        raise MethodNotFoundError(f"Method version {project.method_version_id} not found")
    preview = build_preview(session, method, from_version, published, projects=[project])
    return _commit_move(session, preview, mapping, actor)


def change_dicts(changes: Sequence[DefinitionChange]) -> list[dict[str, Any]]:
    """Return changes as JSON-ready mappings."""
    return [
        {"kind": c.kind, "path": c.path, "breaking": c.breaking, "message": c.message}
        for c in changes
    ]


def project_versions(
    session: Session, method: Method
) -> list[tuple[MethodVersion, int, int, list[ProjectRef]]]:
    """Return the versions that non-archived projects are on, newest first.

    Returns
    -------
    list
        Per version: the version, its running and ended project counts, and its
        running projects.
    """
    rows = session.exec(
        select(Project)
        .where(Project.method_id == method.id)
        .where(col(Project.archived_at).is_(None))
        .order_by(col(Project.identifier))
    ).all()
    grouped: dict[uuid.UUID, list[Project]] = defaultdict(list)
    for row in rows:
        grouped[row.method_version_id].append(row)
    cache = _Definitions(session)
    result: list[tuple[MethodVersion, int, int, list[ProjectRef]]] = []
    for version_id, projects in grouped.items():
        version = cache.version(version_id)
        definition = cache.definition(version_id)
        running = [p for p in projects if p.status in RUNNING_STATUSES]
        refs = [project_ref(p, version, definition) for p in running]
        result.append((version, len(running), len(projects) - len(running), refs))
    return sorted(result, key=lambda item: item[0].version, reverse=True)
