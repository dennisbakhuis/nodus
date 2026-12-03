"""Read models of projects: list rows, the project page, my work, the summary and CSV.

Everything here returns plain JSON-ready dicts. Names are snapshots or display
names; no payload carries an e-mail address.
"""

import csv
import io
import uuid
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

from sqlalchemy import func, or_
from sqlmodel import Session, col, select

from app.models.method import Method
from app.models.project import (
    PROJECT_RECORD_TYPE,
    ActionStatus,
    CheckpointAttempt,
    Project,
    ProjectAction,
    ProjectEvent,
    ProjectLink,
    ProjectRelation,
    ProjectRoleAssignment,
    ProjectStatus,
    ProjectTechnology,
)
from app.models.record_grant import GrantLevel, RecordGrant
from app.models.technology import Technology
from app.models.topic import Topic
from app.models.user import User
from app.schemas.method import Checkpoint, MethodDefinition
from app.services.method_logic import next_phase, steps_for
from app.services.methods import published_of
from app.services.project_checkpoints import (
    applicable_checkpoints,
    can_advance,
    decided_attempts,
)
from app.services.projects import (
    END_STATUSES,
    STATUS_ORDER,
    Definitions,
    aware,
    aware_or_none,
    can_edit,
    can_transfer_owner,
    display_name,
    funnel_viewer,
    is_admin,
    is_owner,
    is_stale,
    is_writer,
    loads,
    phase_index,
    phase_label,
    phase_of,
)
from app.time_utils import now_utc

STATUSES = tuple(STATUS_ORDER)
SORT_KEYS = (
    "identifier",
    "title",
    "phase",
    "status",
    "created_at",
    "updated_at",
    "last_reviewed_at",
    "due",
)


@dataclass
class ListFilters:
    """Filters and sort of the project list."""

    method: str | None = None
    phases: Sequence[str] = ()
    statuses: Sequence[str] = ()
    track: str | None = None
    division: str | None = None
    technology: uuid.UUID | None = None
    mine: bool = False
    owner: uuid.UUID | None = None
    maintainer: uuid.UUID | None = None
    stale: bool | None = None
    q: str | None = None
    include_archived: bool = False
    sort: str = "-updated_at"


@dataclass
class _Batch:
    """Rows loaded once for a set of projects."""

    owners: dict[uuid.UUID, RecordGrant] = field(default_factory=dict)
    levels: dict[uuid.UUID, str] = field(default_factory=dict)
    technologies: dict[uuid.UUID, list[dict[str, Any]]] = field(default_factory=dict)
    open_actions: dict[uuid.UUID, int] = field(default_factory=dict)
    next_due: dict[uuid.UUID, date] = field(default_factory=dict)
    users: dict[uuid.UUID, User] = field(default_factory=dict)


def _uuid(raw: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(raw)
    except ValueError:
        return None


def grant_project_ids(
    session: Session, user: User | None, levels: Iterable[str]
) -> dict[uuid.UUID, str]:
    """Return project id -> grant level for the projects ``user`` holds a grant on."""
    if user is None:
        return {}
    rows = session.exec(
        select(RecordGrant)
        .where(RecordGrant.record_type == PROJECT_RECORD_TYPE)
        .where(RecordGrant.user_id == user.id)
        .where(col(RecordGrant.level).in_(list(levels)))
    ).all()
    result: dict[uuid.UUID, str] = {}
    for row in rows:
        project_id = _uuid(row.record_id)
        if project_id is not None:
            result[project_id] = row.level
    return result


def technology_chips(
    session: Session, project_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, list[dict[str, Any]]]:
    """Return the linked technologies per project, with name, slug and ring."""
    if not project_ids:
        return {}
    rows = session.exec(
        select(ProjectTechnology, Technology, Topic)
        .join(Technology, col(Technology.id) == col(ProjectTechnology.technology_id))
        .join(Topic, col(Topic.id) == col(Technology.topic_id))
        .where(col(ProjectTechnology.project_id).in_(list(project_ids)))
    ).all()
    result: dict[uuid.UUID, list[dict[str, Any]]] = defaultdict(list)
    for link, tech, topic in sorted(rows, key=lambda r: aware(r[0].created_at)):
        result[link.project_id].append(
            {
                "link_id": link.id,
                "technology_id": tech.id,
                "topic_slug": topic.slug,
                "name": topic.canonical_name,
                "ring": tech.current_ring,
                "registry_status": tech.registry_status,
                "relevance": link.relevance,
                "created_at": aware(link.created_at),
                "created_by_name": link.created_by_name,
            }
        )
    return dict(result)


def _batch(session: Session, projects: Sequence[Project], user: User | None) -> _Batch:
    ids = [p.id for p in projects]
    batch = _Batch()
    if not ids:
        return batch
    id_strings = [str(i) for i in ids]
    for grant in session.exec(
        select(RecordGrant)
        .where(RecordGrant.record_type == PROJECT_RECORD_TYPE)
        .where(col(RecordGrant.record_id).in_(id_strings))
        .where(RecordGrant.level == GrantLevel.Owner.value)
    ).all():
        project_id = _uuid(grant.record_id)
        if project_id is not None:
            batch.owners[project_id] = grant
    owner_user_ids = {g.user_id for g in batch.owners.values()}
    if owner_user_ids:
        batch.users = {
            u.id: u
            for u in session.exec(select(User).where(col(User.id).in_(owner_user_ids))).all()
        }
    batch.levels = grant_project_ids(
        session, user, (GrantLevel.Owner.value, GrantLevel.Editor.value)
    )
    batch.technologies = technology_chips(session, ids)
    for project_id, count, due in session.exec(
        select(
            ProjectAction.project_id,
            func.count(),
            func.min(ProjectAction.due_date),
        )
        .where(col(ProjectAction.project_id).in_(ids))
        .where(ProjectAction.status == ActionStatus.Open.value)
        .group_by(col(ProjectAction.project_id))
    ).all():
        batch.open_actions[project_id] = count
        if due is not None:
            batch.next_due[project_id] = due if isinstance(due, date) else date.fromisoformat(due)
    return batch


def _owner(batch: _Batch, project: Project) -> dict[str, Any] | None:
    grant = batch.owners.get(project.id)
    if grant is None:
        return None
    user = batch.users.get(grant.user_id)
    return {"user_id": grant.user_id, "name": display_name(user) if user else "Unknown account"}


def _list_item(
    project: Project,
    definitions: Definitions,
    batch: _Batch,
    now: datetime,
) -> dict[str, Any]:
    definition = definitions.of(project)
    method = definitions.method(project.method_id)
    version = definitions.version(project.method_version_id)
    phase = phase_of(definition, project.phase_key)
    track = next((t for t in definition.tracks if t.key == project.track_key), None)
    end_state = next((s for s in definition.end_states if s.key == project.end_state_key), None)
    business_owner = (
        {"person_id": project.business_owner_person_id, "name": project.business_owner_name}
        if project.business_owner_name
        else None
    )
    maintainer = (
        {"user_id": project.maintainer_id, "name": project.maintainer_name}
        if project.maintainer_name
        else None
    )
    return {
        "id": project.id,
        "identifier": project.identifier,
        "title": project.title,
        "summary": project.summary,
        "ask": project.ask,
        "method_key": method.key,
        "method_name": method.name,
        "method_version": version.version,
        "track_key": project.track_key,
        "track_label": track.label if track is not None else project.track_key,
        "phase_key": project.phase_key,
        "phase_label": phase.label if phase is not None else project.phase_key,
        "phase_index": phase_index(definition, project.phase_key),
        "phase_group": phase.group if phase is not None else None,
        "status": project.status,
        "status_reason": project.status_reason,
        "end_state_key": project.end_state_key,
        "end_state_label": end_state.label if end_state is not None else project.end_state_key,
        "division": project.division,
        "business_owner": business_owner,
        "maintainer": maintainer,
        "owner": _owner(batch, project),
        "last_reviewed_at": aware_or_none(project.last_reviewed_at),
        "is_stale": is_stale(project, definition, now),
        "open_action_count": batch.open_actions.get(project.id, 0),
        "technologies": batch.technologies.get(project.id, []),
        "my_level": batch.levels.get(project.id),
        "created_at": aware(project.created_at),
        "updated_at": aware(project.updated_at),
        "archived_at": aware_or_none(project.archived_at),
    }


def list_items(
    session: Session,
    projects: Sequence[Project],
    user: User | None,
    definitions: Definitions | None = None,
) -> list[dict[str, Any]]:
    """Return list rows for ``projects`` in the given order."""
    definitions = definitions or Definitions(session)
    batch = _batch(session, projects, user)
    now = now_utc()
    return [_list_item(p, definitions, batch, now) for p in projects]


def _sort_value(item: dict[str, Any], key: str, batch_due: Mapping[uuid.UUID, date]) -> Any:
    if key == "phase":
        return (item["method_name"].lower(), item["phase_index"])
    if key == "status":
        return STATUS_ORDER.get(item["status"], 99)
    if key == "title":
        return item["title"].lower()
    if key == "due":
        return batch_due.get(item["id"])
    return item[key]


def _sorted(
    items: list[dict[str, Any]], sort: str, due: Mapping[uuid.UUID, date]
) -> list[dict[str, Any]]:
    descending = sort.startswith("-")
    key = sort.lstrip("-")
    if key not in SORT_KEYS:
        key, descending = "updated_at", True
    present = [i for i in items if _sort_value(i, key, due) is not None]
    missing = [i for i in items if _sort_value(i, key, due) is None]
    present.sort(key=lambda i: _sort_value(i, key, due), reverse=descending)
    return present + missing


def query_projects(
    session: Session, user: User | None, filters: ListFilters
) -> list[dict[str, Any]]:
    """Return every list row matching ``filters``, sorted, without paging."""
    stmt = select(Project)
    if not filters.include_archived:
        stmt = stmt.where(col(Project.archived_at).is_(None))
    if filters.method:
        method = session.exec(select(Method).where(Method.key == filters.method)).first()
        if method is None:
            return []
        stmt = stmt.where(Project.method_id == method.id)
    if filters.phases:
        stmt = stmt.where(col(Project.phase_key).in_(list(filters.phases)))
    if filters.statuses:
        stmt = stmt.where(col(Project.status).in_(list(filters.statuses)))
    if filters.track:
        stmt = stmt.where(Project.track_key == filters.track)
    if filters.division:
        stmt = stmt.where(Project.division == filters.division)
    if filters.maintainer is not None:
        stmt = stmt.where(Project.maintainer_id == filters.maintainer)
    if filters.technology is not None:
        linked = select(ProjectTechnology.project_id).where(
            ProjectTechnology.technology_id == filters.technology
        )
        stmt = stmt.where(col(Project.id).in_(linked))
    if filters.mine:
        mine = grant_project_ids(session, user, (GrantLevel.Owner.value, GrantLevel.Editor.value))
        stmt = stmt.where(col(Project.id).in_(list(mine)))
    if filters.owner is not None:
        owned = [
            pid
            for pid, level in grant_project_ids(
                session, session.get(User, filters.owner), (GrantLevel.Owner.value,)
            ).items()
            if level == GrantLevel.Owner.value
        ]
        stmt = stmt.where(col(Project.id).in_(owned))
    if filters.q and filters.q.strip():
        pattern = f"%{filters.q.strip()}%"
        stmt = stmt.where(
            or_(
                col(Project.identifier).ilike(pattern),
                col(Project.title).ilike(pattern),
                col(Project.summary).ilike(pattern),
            )
        )
    projects = list(session.exec(stmt).all())
    definitions = Definitions(session)
    batch = _batch(session, projects, user)
    now = now_utc()
    items = [_list_item(p, definitions, batch, now) for p in projects]
    if filters.stale is not None:
        items = [i for i in items if i["is_stale"] is filters.stale]
    return _sorted(items, filters.sort, batch.next_due)


def _decision(
    attempt: CheckpointAttempt,
    replaced_by: Mapping[uuid.UUID, uuid.UUID],
    conditions: Mapping[uuid.UUID, list[uuid.UUID]],
) -> dict[str, Any]:
    return {
        "id": attempt.id,
        "kind": attempt.kind,
        "checkpoint_key": attempt.checkpoint_key,
        "checkpoint_label": attempt.checkpoint_label,
        "attempt_no": attempt.attempt_no,
        "status": attempt.status,
        "outcome_key": attempt.outcome_key,
        "outcome_label": attempt.outcome_label,
        "effect": attempt.effect,
        "decision_date": attempt.decision_date,
        "decided_at": aware_or_none(attempt.decided_at),
        "decided_by_name": attempt.decided_by_name,
        "authority_key": attempt.authority_key,
        "authority_label": attempt.authority_label,
        "on_behalf": attempt.on_behalf,
        "rationale": attempt.rationale,
        "admin_override": attempt.admin_override,
        "supersedes_id": attempt.supersedes_id,
        "superseded_by_id": replaced_by.get(attempt.id),
        "phase_before": attempt.phase_before,
        "phase_before_label": attempt.phase_before_label,
        "phase_after": attempt.phase_after,
        "phase_after_label": attempt.phase_after_label,
        "status_after": attempt.status_after,
        "paths_after": loads(attempt.paths_after),
        "condition_action_ids": conditions.get(attempt.id, []),
    }


def action_dict(action: ProjectAction, project: Project, today: date) -> dict[str, Any]:
    """Return an action as the API shows it."""
    return {
        "id": action.id,
        "project_identifier": project.identifier,
        "project_title": project.title,
        "kind": action.kind,
        "text": action.text,
        "owner_name": action.owner_name,
        "owner_user_id": action.owner_user_id,
        "due_date": action.due_date,
        "is_overdue": (
            action.status == ActionStatus.Open.value
            and action.due_date is not None
            and action.due_date < today
        ),
        "status": action.status,
        "source_attempt_id": action.source_attempt_id,
        "created_at": aware(action.created_at),
        "created_by_name": action.created_by_name,
        "closed_at": aware_or_none(action.closed_at),
        "closed_by_name": action.closed_by_name,
        "close_note": action.close_note,
    }


def _action_order(action: ProjectAction) -> tuple[int, date, datetime]:
    return (
        0 if action.status == ActionStatus.Open.value else 1,
        action.due_date or date.max,
        aware(action.created_at),
    )


def _checkpoint_view(
    checkpoint: Checkpoint,
    definition: MethodDefinition,
    latest: CheckpointAttempt | None,
    passed: bool,
    replaced_by: Mapping[uuid.UUID, uuid.UUID],
    conditions: Mapping[uuid.UUID, list[uuid.UUID]],
) -> dict[str, Any]:
    authorities = {a.key: a for a in definition.authorities}
    position: Any = (
        "phase_end"
        if checkpoint.position == "phase_end"
        else {"after_step": checkpoint.position.after_step}
    )
    return {
        "key": checkpoint.key,
        "label": checkpoint.label,
        "description": checkpoint.description,
        "position": position,
        "rule": checkpoint.rule,
        "authorities": [
            {
                "key": key,
                "label": authorities[key].label if key in authorities else key,
                "kind": authorities[key].kind if key in authorities else "team",
            }
            for key in checkpoint.authorities
        ],
        "outcomes": [o.model_dump(include=_OUTCOME_FIELDS) for o in checkpoint.outcomes],
        "criteria": [{"key": c.key, "label": c.label} for c in checkpoint.form.criteria],
        "form": {
            "fields": list(checkpoint.form.fields),
            "deliverables": list(checkpoint.form.deliverables),
            "questionnaires": list(checkpoint.form.questionnaires),
        },
        "required": checkpoint.required,
        "editors_record": checkpoint.rule == "team_records",
        "needs_authority": checkpoint.rule != "team_records",
        "passed": passed,
        "latest_decision": (
            _decision(latest, replaced_by, conditions) if latest is not None else None
        ),
    }


_OUTCOME_FIELDS = {
    "key",
    "label",
    "effect",
    "target_phase",
    "end_state",
    "requires_rationale",
    "allows_conditions",
    "sets_path",
}


def _current_phase(
    project: Project,
    definition: MethodDefinition,
    attempts: Sequence[CheckpointAttempt],
    replaced_by: Mapping[uuid.UUID, uuid.UUID],
    conditions: Mapping[uuid.UUID, list[uuid.UUID]],
) -> tuple[dict[str, Any], dict[str, Any] | None, list[str]]:
    phase = phase_of(definition, project.phase_key)
    paths = loads(project.paths)
    progress = loads(project.progress)
    warnings: list[str] = []
    if phase is None:
        return (
            {
                "key": project.phase_key,
                "label": project.phase_key,
                "group": None,
                "index": phase_index(definition, project.phase_key),
                "description": "",
                "steps": [],
                "checkpoints": [],
                "phase_end_checkpoint_key": None,
                "can_advance_without_checkpoint": False,
            },
            None,
            ["The project's phase is not part of its method version"],
        )
    steps = []
    open_steps = 0
    for step in steps_for(definition, phase.key, project.track_key, paths):
        entry = progress.get(step.key) or {}
        done = bool(entry.get("done"))
        open_steps += 0 if done else 1
        steps.append(
            {
                "key": step.key,
                "label": step.label,
                "description": step.description,
                "deliverables": [
                    {"key": d.key, "label": d.label, "kind": d.kind} for d in step.deliverables
                ],
                "fields": list(step.fields),
                "done": done,
                "done_at": entry.get("done_at"),
                "done_by_name": entry.get("done_by_name"),
                "deliverable_values": dict(entry.get("deliverables") or {}),
            }
        )
    if open_steps:
        warnings.append(f"{open_steps} step(s) of this phase are not done yet")
    entered = aware(project.phase_entered_at)
    live = [a for a in attempts if a.id not in replaced_by]
    views: list[dict[str, Any]] = []
    for checkpoint in applicable_checkpoints(definition, project):
        own = [a for a in live if a.checkpoint_key == checkpoint.key]
        latest = own[0] if own else None
        passed = any(
            a.effect in ("advance", "complete") and aware(a.decided_at or a.created_at) >= entered
            for a in own
        )
        views.append(
            _checkpoint_view(checkpoint, definition, latest, passed, replaced_by, conditions)
        )
    closing = next((v["key"] for v in views if v["position"] == "phase_end"), None)
    following = next_phase(definition, phase.key)
    current = {
        "key": phase.key,
        "label": phase.label,
        "group": phase.group,
        "index": phase_index(definition, phase.key),
        "description": phase.description,
        "steps": steps,
        "checkpoints": views,
        "phase_end_checkpoint_key": closing,
        "can_advance_without_checkpoint": closing is None and following is not None,
    }
    upcoming = next((v for v in views if not v["passed"]), None)
    return current, upcoming, warnings


def _fields(
    project: Project, definition: MethodDefinition
) -> tuple[list[dict[str, Any]], list[str]]:
    values = loads(project.field_values)
    current = phase_index(definition, project.phase_key)
    rows: list[dict[str, Any]] = []
    warnings: list[str] = []
    for item in definition.fields:
        required_index = (
            phase_index(definition, item.required_from_phase) if item.required_from_phase else None
        )
        missing = (
            required_index is not None
            and required_index <= current
            and values.get(item.key) in (None, "", [])
        )
        if missing:
            warnings.append(f"Field '{item.label}' is expected from this phase on and is empty")
        rows.append(
            {
                "key": item.key,
                "label": item.label,
                "type": item.type,
                "options": [{"key": o.key, "label": o.label} for o in item.options],
                "required_from_phase": item.required_from_phase,
                "help": item.help,
                "missing": missing,
            }
        )
    return rows, warnings


def _relations(
    session: Session, project: Project, definitions: Definitions
) -> list[dict[str, Any]]:
    rows = session.exec(
        select(ProjectRelation).where(
            or_(
                col(ProjectRelation.from_project_id) == project.id,
                col(ProjectRelation.to_project_id) == project.id,
            )
        )
    ).all()
    result = []
    for row in sorted(rows, key=lambda r: aware(r.created_at)):
        outgoing = row.from_project_id == project.id
        other = session.get(Project, row.to_project_id if outgoing else row.from_project_id)
        if other is None:
            continue
        result.append(
            {
                "id": row.id,
                "kind": row.kind,
                "direction": "outgoing" if outgoing else "incoming",
                "note": row.note,
                "other": {
                    "identifier": other.identifier,
                    "title": other.title,
                    "phase_label": phase_label(definitions.of(other), other.phase_key),
                    "status": other.status,
                },
            }
        )
    return result


def _grants(session: Session, project: Project) -> dict[str, Any]:
    rows = session.exec(
        select(RecordGrant, User)
        .join(User, col(User.id) == col(RecordGrant.user_id))
        .where(RecordGrant.record_type == PROJECT_RECORD_TYPE)
        .where(RecordGrant.record_id == str(project.id))
    ).all()
    owner = None
    editors = []
    for grant, user in sorted(rows, key=lambda r: aware(r[0].created_at)):
        if grant.level == GrantLevel.Owner.value:
            owner = {"user_id": user.id, "name": display_name(user)}
        else:
            editors.append(
                {
                    "user_id": user.id,
                    "name": display_name(user),
                    "granted_by_name": grant.granted_by_name,
                    "created_at": aware(grant.created_at),
                }
            )
    return {"owner": owner, "editors": editors}


def _permissions(
    session: Session, project: Project, user: User | None, definition: MethodDefinition
) -> dict[str, bool]:
    archived = project.archived_at is not None
    admin = is_admin(user)
    editor = can_edit(session, project, user) and not archived
    owner = is_owner(session, project, user) and not archived
    ended = project.status in END_STATUSES
    status = project.status
    return {
        "can_edit": editor,
        "can_manage_editors": owner,
        "can_transfer_owner": can_transfer_owner(session, project, user) and not archived,
        "can_archive": owner,
        "can_unarchive": admin and archived,
        "can_hold": editor and status in (ProjectStatus.Active.value, ProjectStatus.Planned.value),
        "can_resume": editor
        and status in (ProjectStatus.OnHold.value, ProjectStatus.Planned.value),
        "can_stop": editor and not ended,
        "can_reopen": is_writer(user) and ended and not archived,
        "can_advance": editor and can_advance(definition, project),
        "can_record_team_checkpoints": editor and not ended,
        "can_record_authority_checkpoints": admin and not archived and not ended,
        "can_correct_phase": admin and not archived,
        "is_admin": admin,
    }


def project_detail(
    session: Session,
    project: Project,
    user: User | None,
    definitions: Definitions | None = None,
    extra_warnings: Sequence[str] = (),
) -> dict[str, Any]:
    """Return everything the project page needs in one payload."""
    definitions = definitions or Definitions(session)
    session.refresh(project)
    definition = definitions.of(project)
    version = definitions.version(project.method_version_id)
    method = definitions.method(project.method_id)
    item = list_items(session, [project], user, definitions)[0]
    published = published_of(session, method)
    attempts = decided_attempts(session, project)
    replaced_by = {a.supersedes_id: a.id for a in attempts if a.supersedes_id is not None}
    actions = sorted(
        session.exec(select(ProjectAction).where(ProjectAction.project_id == project.id)).all(),
        key=_action_order,
    )
    conditions: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    for action in actions:
        if action.source_attempt_id is not None:
            conditions[action.source_attempt_id].append(action.id)
    current, upcoming, phase_warnings = _current_phase(
        project, definition, attempts, replaced_by, conditions
    )
    fields, field_warnings = _fields(project, definition)
    paths = loads(project.paths)
    groups = {g.key: g for g in definition.path_groups}
    path_labels = []
    for group_key, path_key in paths.items():
        group = groups.get(group_key)
        path = next((p for p in group.paths if p.key == path_key), None) if group else None
        path_labels.append(
            {
                "group_key": group_key,
                "group_label": group.label if group else group_key,
                "path_key": path_key,
                "path_label": path.label if path else path_key,
            }
        )
    roles = {r.key: r for r in definition.roles}
    phase = phase_of(definition, project.phase_key)
    raci = phase.raci if phase is not None else {}
    role_rows = session.exec(
        select(ProjectRoleAssignment).where(ProjectRoleAssignment.project_id == project.id)
    ).all()
    links = session.exec(select(ProjectLink).where(ProjectLink.project_id == project.id)).all()
    today = now_utc().date()
    item.update(
        {
            "method": {
                "key": method.key,
                "name": method.name,
                "version": version.version,
                "version_id": version.id,
                "item_word": definition.settings.item_word,
                "identifier_prefix": definition.settings.identifier_prefix,
                "review_period_days": definition.settings.review_period_days,
                "latest_published_version": published.version if published else None,
            },
            "phases": [
                {"key": p.key, "label": p.label, "group": p.group, "index": i}
                for i, p in enumerate(definition.phases)
            ],
            "paths": paths,
            "path_labels": path_labels,
            "field_values": loads(project.field_values),
            "progress": loads(project.progress),
            "stop_reason": project.stop_reason,
            "lesson_learned": project.lesson_learned,
            "phase_entered_at": aware(project.phase_entered_at),
            "created_by_name": project.created_by_name,
            "grants": _grants(session, project),
            "roles": [
                {
                    "id": r.id,
                    "role_key": r.role_key,
                    "role_label": roles[r.role_key].label if r.role_key in roles else r.role_key,
                    "person_id": r.person_id,
                    "user_id": r.user_id,
                    "name": r.name,
                    "raci": raci.get(r.role_key),
                }
                for r in sorted(role_rows, key=lambda r: aware(r.created_at))
            ],
            "links": [
                {
                    "id": link.id,
                    "label": link.label,
                    "url": link.url,
                    "kind": link.kind,
                    "created_at": aware(link.created_at),
                    "created_by_name": link.created_by_name,
                }
                for link in sorted(links, key=lambda r: aware(r.created_at))
            ],
            "relations": _relations(session, project, definitions),
            "actions": [action_dict(a, project, today) for a in actions],
            "decisions": [_decision(a, replaced_by, conditions) for a in attempts],
            "current_phase": current,
            "next_checkpoint": upcoming,
            "fields": fields,
            "roles_available": [
                {"key": r.key, "label": r.label, "description": r.description}
                for r in definition.roles
            ],
            "warnings": [*extra_warnings, *phase_warnings, *field_warnings],
            "permissions": _permissions(session, project, user, definition),
        }
    )
    return item


def my_work(session: Session, user: User) -> dict[str, Any]:
    """Return the caller's projects, open actions and what needs their attention."""
    levels = grant_project_ids(session, user, (GrantLevel.Owner.value, GrantLevel.Editor.value))
    mine_ids = set(levels)
    maintained = set(
        session.exec(
            select(Project.id)
            .where(Project.maintainer_id == user.id)
            .where(col(Project.archived_at).is_(None))
        ).all()
    )
    ids = mine_ids | maintained
    projects = (
        list(
            session.exec(
                select(Project)
                .where(col(Project.id).in_(list(ids)))
                .where(col(Project.archived_at).is_(None))
            ).all()
        )
        if ids
        else []
    )
    writer = is_writer(user)
    ownerless: list[Project] = []
    if writer:
        owned_ids = {
            pid
            for pid in (
                _uuid(r)
                for r in session.exec(
                    select(RecordGrant.record_id)
                    .where(RecordGrant.record_type == PROJECT_RECORD_TYPE)
                    .where(RecordGrant.level == GrantLevel.Owner.value)
                ).all()
            )
            if pid is not None
        }
        ownerless = [
            p
            for p in session.exec(
                select(Project)
                .where(col(Project.archived_at).is_(None))
                .where(col(Project.status).not_in(list(END_STATUSES)))
            ).all()
            if p.id not in owned_ids and p.id not in ids
        ]
    definitions = Definitions(session)
    every = projects + ownerless
    rows = {row["id"]: row for row in list_items(session, every, user, definitions)}
    by_title = sorted(projects, key=lambda p: p.identifier)
    owned = [rows[p.id] for p in by_title if levels.get(p.id) == GrantLevel.Owner.value]
    editing = [rows[p.id] for p in by_title if levels.get(p.id) == GrantLevel.Editor.value]
    maintaining = [rows[p.id] for p in by_title if p.id in maintained]
    attention: list[dict[str, Any]] = []
    for project in by_title:
        row = rows[project.id]
        reasons = []
        if row["is_stale"]:
            reasons.append("stale")
        if project.status == ProjectStatus.OnHold.value:
            reasons.append("on_hold")
        if writer and row["owner"] is None and project.status not in END_STATUSES:
            reasons.append("no_owner")
        if reasons:
            attention.append({"project": row, "reasons": reasons})
    for project in sorted(ownerless, key=lambda p: p.identifier):
        attention.append({"project": rows[project.id], "reasons": ["no_owner"]})
    today = now_utc().date()
    action_rows = session.exec(
        select(ProjectAction, Project)
        .join(Project, col(Project.id) == col(ProjectAction.project_id))
        .where(ProjectAction.owner_user_id == user.id)
        .where(ProjectAction.status == ActionStatus.Open.value)
        .where(col(Project.archived_at).is_(None))
    ).all()
    actions = [
        action_dict(action, project, today)
        for action, project in sorted(action_rows, key=lambda r: _action_order(r[0]))
    ]
    overdue = sum(1 for a in actions if a["is_overdue"])
    return {
        "owned": owned,
        "editing": editing,
        "maintaining": maintaining,
        "actions": actions,
        "attention": attention,
        "counts": {
            "owned": len(owned),
            "editing": len(editing),
            "maintaining": len(maintaining),
            "open_actions": len(actions),
            "overdue_actions": overdue,
            "attention": len(attention),
            "badge": len(actions) + len(attention),
        },
    }


def _status_counts() -> dict[str, int]:
    return dict.fromkeys(STATUSES, 0)


def summary(session: Session) -> dict[str, Any]:
    """Return project counts per phase and status per method (published or with projects)."""
    definitions = Definitions(session)
    projects = session.exec(select(Project).where(col(Project.archived_at).is_(None))).all()
    by_method: dict[uuid.UUID, list[Project]] = defaultdict(list)
    for project in projects:
        by_method[project.method_id].append(project)
    methods = session.exec(select(Method)).all()
    now = now_utc()
    result = []
    for method in sorted(methods, key=lambda m: (m.name.lower(), m.key)):
        published = published_of(session, method)
        rows = by_method.get(method.id, [])
        if published is None and not rows:
            continue
        if method.archived_at is not None and not rows:
            continue
        base = definitions.definition(published.id) if published is not None else None
        phases: dict[str, dict[str, Any]] = {}
        if base is not None:
            for phase in base.phases:
                phases[phase.key] = {
                    "key": phase.key,
                    "label": phase.label,
                    "group": phase.group,
                    "total": 0,
                    "by_status": _status_counts(),
                }
        totals = _status_counts()
        stale = 0
        for project in rows:
            definition = definitions.of(project)
            if project.phase_key not in phases:
                own = phase_of(definition, project.phase_key)
                phases[project.phase_key] = {
                    "key": project.phase_key,
                    "label": own.label if own is not None else project.phase_key,
                    "group": own.group if own is not None else None,
                    "total": 0,
                    "by_status": _status_counts(),
                }
            entry = phases[project.phase_key]
            entry["total"] += 1
            entry["by_status"][project.status] = entry["by_status"].get(project.status, 0) + 1
            totals[project.status] = totals.get(project.status, 0) + 1
            stale += 1 if is_stale(project, definition, now) else 0
        result.append(
            {
                "method_key": method.key,
                "method_name": method.name,
                "item_word": base.settings.item_word if base is not None else "project",
                "phases": list(phases.values()),
                "by_status": totals,
                "total": len(rows),
                "stale": stale,
            }
        )
    return {"methods": result}


def linked_projects(
    session: Session, technology_id: uuid.UUID, user: User | None
) -> list[dict[str, Any]]:
    """Return the non-archived projects linked to a technology; empty for non-funnel callers."""
    if not funnel_viewer(session, user):
        return []
    rows = session.exec(
        select(ProjectTechnology, Project)
        .join(Project, col(Project.id) == col(ProjectTechnology.project_id))
        .where(ProjectTechnology.technology_id == technology_id)
        .where(col(Project.archived_at).is_(None))
    ).all()
    definitions = Definitions(session)
    result = []
    for link, project in sorted(rows, key=lambda r: r[1].identifier):
        definition = definitions.of(project)
        end_state = next((s for s in definition.end_states if s.key == project.end_state_key), None)
        result.append(
            {
                "identifier": project.identifier,
                "title": project.title,
                "phase_label": phase_label(definition, project.phase_key),
                "status": project.status,
                "relevance": link.relevance,
                "method_name": definitions.method(project.method_id).name,
                "end_state_label": end_state.label if end_state is not None else None,
            }
        )
    return result


def topic_linked_projects(
    session: Session, technology_id: uuid.UUID | None, user: User | None
) -> list[dict[str, Any]]:
    """Return the ``linked_projects`` value of the technology detail (five keys per row)."""
    if technology_id is None:
        return []
    keys = ("identifier", "title", "phase_label", "status", "relevance")
    return [
        {key: row[key] for key in keys} for row in linked_projects(session, technology_id, user)
    ]


def event_dict(event: ProjectEvent) -> dict[str, Any]:
    """Return a project event as the API shows it."""
    return {
        "id": event.id,
        "at": aware(event.at),
        "actor_name": event.actor_name,
        "kind": event.kind,
        "summary": event.summary,
        "detail": loads(event.detail),
    }


CSV_COLUMNS = (
    "identifier",
    "title",
    "summary",
    "method",
    "version",
    "track",
    "phase",
    "status",
    "end_state",
    "division",
    "business_owner",
    "maintainer",
    "owner",
    "last_reviewed_at",
    "stale",
    "technologies",
    "open_actions",
    "created_at",
    "updated_at",
)


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        text = value.isoformat()
    elif isinstance(value, bool):
        text = "yes" if value else "no"
    else:
        text = str(value)
    if text and text[0] in "=+-@\t\r":
        return "'" + text
    return text


def csv_document(items: Sequence[dict[str, Any]]) -> str:
    """Return list rows as CSV, guarding against spreadsheet formula injection."""
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(CSV_COLUMNS)
    for item in items:
        values = [
            item["identifier"],
            item["title"],
            item["summary"],
            item["method_name"],
            item["method_version"],
            item["track_label"],
            item["phase_label"],
            item["status"],
            item["end_state_label"],
            item["division"],
            (item["business_owner"] or {}).get("name"),
            (item["maintainer"] or {}).get("name"),
            (item["owner"] or {}).get("name"),
            item["last_reviewed_at"],
            item["is_stale"],
            "; ".join(t["name"] for t in item["technologies"]),
            item["open_action_count"],
            item["created_at"],
            item["updated_at"],
        ]
        writer.writerow([_cell(v) for v in values])
    return buffer.getvalue()
