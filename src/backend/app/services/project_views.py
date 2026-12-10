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

from sqlalchemy import false, func, or_
from sqlmodel import Session, col, select

from app.models.decision import CheckpointReview, ReviewStatus
from app.models.method import Method
from app.models.project import (
    PROJECT_RECORD_TYPE,
    ActionStatus,
    AttemptStatus,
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
from app.models.strategic_priority import ProjectStrategicPriority
from app.models.technology import Technology
from app.models.topic import Topic
from app.models.user import User
from app.schemas.method import Checkpoint, MethodDefinition, Role, Step
from app.services import project_assessments as assessments
from app.services import proposals as proposal_service
from app.services import strategic_priorities as priority_service
from app.services.method_logic import PASS_EFFECTS, checkpoints_for, next_phase, steps_for
from app.services.methods import published_of
from app.services.project_checkpoints import (
    AUTHORITY_RULE,
    TEAM_RULE,
    applicable_checkpoints,
    can_advance,
    current_blockers,
    decided_attempts,
    find_checkpoint,
    outcome_hint,
    passed_since_entry,
    phase_end_blockers,
)
from app.services.project_decisions import (
    MODE_ADMIN,
    MODE_MEMBER,
    MODE_ON_BEHALF,
    MODE_ROLE_HOLDER,
    TEAM_KIND,
    AuthorityInfo,
    DecideAs,
    attempt_authority_keys,
    authority_infos,
    decide_options,
    evidence_of,
    ordered_reviews,
    reviews_by_attempt,
    role_holders,
)
from app.services.project_next_step import (
    KIND_CHECKPOINT,
    KIND_STEP,
    STATE_DONE,
    DeciderNames,
    checkpoint_brief,
    checkpoint_readiness,
    decider_names,
    expected_field_keys,
    next_steps,
    phase_path,
)
from app.services.project_pairing import pair_options
from app.services.projects import (
    BUSINESS_OWNER_ROLE_KEYS,
    END_STATUSES,
    SOURCE_MANUAL,
    STATUS_ORDER,
    Definitions,
    StepState,
    authority_role_keys,
    aware,
    aware_or_none,
    can_assign_authority_roles,
    can_edit,
    can_transfer_owner,
    display_name,
    display_value,
    funnel_viewer,
    is_admin,
    is_filled,
    is_owner,
    is_stale,
    is_writer,
    loads,
    phase_index,
    phase_label,
    phase_of,
    step_states,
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
    "next_decision_date",
)
LIVE_STATUSES = frozenset({ProjectStatus.Active.value, ProjectStatus.Planned.value})
NO_PRIORITY = "none"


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
    priorities: Sequence[str] = ()


@dataclass
class _Batch:
    """Rows loaded once for a set of projects."""

    owners: dict[uuid.UUID, RecordGrant] = field(default_factory=dict)
    levels: dict[uuid.UUID, str] = field(default_factory=dict)
    technologies: dict[uuid.UUID, list[dict[str, Any]]] = field(default_factory=dict)
    open_actions: dict[uuid.UUID, int] = field(default_factory=dict)
    next_due: dict[uuid.UUID, date] = field(default_factory=dict)
    users: dict[uuid.UUID, User] = field(default_factory=dict)
    open_attempts: dict[uuid.UUID, list[CheckpointAttempt]] = field(default_factory=dict)
    can_record: dict[uuid.UUID, bool] = field(default_factory=dict)
    awaiting: dict[uuid.UUID, list[str]] = field(default_factory=dict)
    next_steps: dict[uuid.UUID, dict[str, Any]] = field(default_factory=dict)
    priorities: dict[uuid.UUID, list[dict[str, Any]]] = field(default_factory=dict)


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


def open_attempts_of(
    session: Session, project_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, list[CheckpointAttempt]]:
    """Return the open checkpoint attempts per project, oldest submission first."""
    if not project_ids:
        return {}
    rows = session.exec(
        select(CheckpointAttempt)
        .where(col(CheckpointAttempt.project_id).in_(list(project_ids)))
        .where(CheckpointAttempt.status == AttemptStatus.Open.value)
    ).all()
    result: dict[uuid.UUID, list[CheckpointAttempt]] = defaultdict(list)
    for row in sorted(rows, key=lambda a: aware(a.submitted_at or a.created_at)):
        result[row.project_id].append(row)
    return dict(result)


def _decide_as(
    session: Session,
    project: Project,
    attempt: CheckpointAttempt,
    user: User | None,
    definitions: Definitions,
) -> tuple[list[DecideAs], str | None, list[AuthorityInfo]]:
    definition = definitions.definition(attempt.method_version_id)
    found = find_checkpoint(definition, attempt.checkpoint_key or "")
    if found is None:
        return [], None, []
    reviews = reviews_by_attempt(session, [attempt.id]).get(attempt.id, [])
    infos = authority_infos(
        session, project, definition, found[1], attempt_authority_keys(found[1], reviews)
    )
    pending = [r.authority_key for r in reviews if r.status in assessments.OPEN_REVIEW]
    if not reviews:
        options = [DecideAs("", MODE_ADMIN)] if is_admin(user) else []
        return options, None, infos
    options, excluded = decide_options(session, project, definition, infos, user, pending)
    return options, excluded, infos


def _can_record(
    session: Session,
    project: Project,
    user: User | None,
    definitions: Definitions,
    editor: bool,
    attempts: Sequence[CheckpointAttempt],
) -> bool:
    if user is None or project.archived_at is not None or project.status in END_STATUSES:
        return False
    if editor and any(
        cp.rule == TEAM_RULE for cp in applicable_checkpoints(definitions.of(project), project)
    ):
        return True
    return any(_decide_as(session, project, a, user, definitions)[0] for a in attempts)


def _batch(
    session: Session,
    projects: Sequence[Project],
    user: User | None,
    definitions: Definitions | None = None,
) -> _Batch:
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
    batch.priorities = {
        project_id: [{"id": priority.id, "name": priority.name} for _, priority in links]
        for project_id, links in priority_service.links_of(session, ids).items()
    }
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
    batch.open_attempts = open_attempts_of(session, ids)
    definitions = definitions or Definitions(session)
    by_id = {p.id: p for p in projects}
    batch.awaiting = assessments.awaiting_by_attempt(
        session,
        [(rows[0], by_id[pid]) for pid, rows in batch.open_attempts.items() if rows],
        definitions,
    )
    batch.next_steps = next_steps(session, projects, definitions)
    admin = is_admin(user)
    for project in projects:
        editor = admin or project.id in batch.levels
        batch.can_record[project.id] = _can_record(
            session, project, user, definitions, editor, batch.open_attempts.get(project.id, [])
        )
    return batch


def _owner(batch: _Batch, project: Project) -> dict[str, Any] | None:
    grant = batch.owners.get(project.id)
    if grant is None:
        return None
    user = batch.users.get(grant.user_id)
    return {"user_id": grant.user_id, "name": display_name(user) if user else "Unknown account"}


def _open_attempt_brief(
    attempts: Sequence[CheckpointAttempt],
    awaiting: Mapping[uuid.UUID, list[str]],
    definitions: Definitions,
) -> dict[str, Any] | None:
    if not attempts:
        return None
    first = attempts[0]
    found = find_checkpoint(
        definitions.definition(first.method_version_id), first.checkpoint_key or ""
    )
    rule = found[1].rule if found is not None else None
    return {
        "id": first.id,
        "checkpoint_key": first.checkpoint_key,
        "checkpoint_label": first.checkpoint_label,
        "submitted_at": aware_or_none(first.submitted_at),
        "due_at": aware_or_none(first.due_at),
        "paused": first.paused_at is not None,
        "awaiting": awaiting.get(first.id, []),
        "rule": rule,
        "working_days_left": (
            assessments.remaining_working_days(first) if rule == assessments.WINDOW_RULE else None
        ),
    }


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
        "next_decision_date": project.next_decision_date,
        "next_decision_overdue": next_decision_overdue(project, now.date()),
        "strategic_priorities": batch.priorities.get(project.id, []),
        "open_action_count": batch.open_actions.get(project.id, 0),
        "technologies": batch.technologies.get(project.id, []),
        "my_level": batch.levels.get(project.id),
        "paths": loads(project.paths),
        "open_attempt": _open_attempt_brief(
            batch.open_attempts.get(project.id, []), batch.awaiting, definitions
        ),
        "next_step": batch.next_steps.get(project.id),
        "can_record": batch.can_record.get(project.id, False),
        "created_at": aware(project.created_at),
        "updated_at": aware(project.updated_at),
        "archived_at": aware_or_none(project.archived_at),
    }


def next_decision_overdue(project: Project, today: date) -> bool:
    """Whether the expected decision date has passed while the project is active or planned."""
    return (
        project.next_decision_date is not None
        and project.next_decision_date < today
        and project.status in LIVE_STATUSES
    )


def list_items(
    session: Session,
    projects: Sequence[Project],
    user: User | None,
    definitions: Definitions | None = None,
) -> list[dict[str, Any]]:
    """Return list rows for ``projects`` in the given order."""
    definitions = definitions or Definitions(session)
    batch = _batch(session, projects, user, definitions)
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


def _priority_condition(values: Sequence[str]) -> Any:
    """Match projects linked to any of the priority ids, or to none for ``"none"``."""
    ids = [i for i in (_uuid(v) for v in values if v != NO_PRIORITY) if i is not None]
    conditions: list[Any] = []
    if ids:
        conditions.append(
            col(Project.id).in_(
                select(ProjectStrategicPriority.project_id).where(
                    col(ProjectStrategicPriority.priority_id).in_(ids)
                )
            )
        )
    if NO_PRIORITY in values:
        conditions.append(
            col(Project.id).not_in(select(ProjectStrategicPriority.project_id).distinct())
        )
    return or_(*conditions) if conditions else false()


def query_projects(
    session: Session, user: User | None, filters: ListFilters
) -> list[dict[str, Any]]:
    """Return every list row matching ``filters``, sorted, without paging."""
    assessments.sweep(session)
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
    if filters.priorities:
        stmt = stmt.where(_priority_condition(filters.priorities))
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
    batch = _batch(session, projects, user, definitions)
    now = now_utc()
    items = [_list_item(p, definitions, batch, now) for p in projects]
    if filters.stale is not None:
        items = [i for i in items if i["is_stale"] is filters.stale]
    return _sorted(items, filters.sort, batch.next_due)


def review_state(review: CheckpointReview | None) -> dict[str, Any]:
    """Return the recorded result of one authority (pending when there is none)."""
    if review is None:
        return {
            "status": ReviewStatus.Pending.value,
            "outcome_key": None,
            "outcome_label": None,
            "decided_by_name": None,
            "decided_at": None,
            "on_behalf": None,
            "admin_override": False,
            "rationale": None,
            "vote_for": None,
            "vote_against": None,
            "veto": False,
        }
    return {
        "status": review.status,
        "outcome_key": review.outcome_key,
        "outcome_label": review.outcome_label,
        "decided_by_name": review.decided_by_name,
        "decided_at": aware_or_none(review.decided_at),
        "on_behalf": review.on_behalf,
        "admin_override": review.admin_override,
        "rationale": review.rationale,
        "vote_for": review.vote_for,
        "vote_against": review.vote_against,
        "veto": review.veto,
    }


def authority_state(
    info: AuthorityInfo | None,
    review: CheckpointReview | None,
    *,
    key: str | None = None,
    label: str | None = None,
) -> dict[str, Any]:
    """Return who stands behind an authority and what it recorded; no e-mail addresses."""
    base: dict[str, Any] = {
        "key": info.key if info else key,
        "label": info.label if info else (label or key),
        "kind": info.kind if info else TEAM_KIND,
        "team": {"id": info.team.id, "name": info.team.name} if info and info.team else None,
        "bound": info.bound if info else False,
        "members": [
            {"user_id": m.user_id, "name": m.display_name, "department": m.department}
            for m in (info.members if info else [])
        ],
        "role_key": info.role_key if info else None,
        "role_holders": [
            {"name": name, "has_account": user_id is not None}
            for name, user_id in (info.holders if info else [])
        ],
        "note": info.note if info else None,
        "admin_hint": _admin_hint(info),
    }
    base.update(review_state(review))
    return base


ADMIN_HINT_TEAM_NOT_LINKED = "team_not_linked"
ADMIN_HINT_TEAM_EMPTY = "team_without_members"


def _admin_hint(info: AuthorityInfo | None) -> str | None:
    """Return what only an administrator can fix about a team authority, if anything.

    ``team_not_linked`` when no team is bound to it for the method,
    ``team_without_members`` when the bound team has no active members.
    """
    if info is None or info.kind != TEAM_KIND:
        return None
    if info.team is None:
        return ADMIN_HINT_TEAM_NOT_LINKED
    if not info.member_ids:
        return ADMIN_HINT_TEAM_EMPTY
    return None


def _decision(
    attempt: CheckpointAttempt,
    replaced_by: Mapping[uuid.UUID, uuid.UUID],
    conditions: Mapping[uuid.UUID, list[uuid.UUID]],
    reviews: Mapping[uuid.UUID, list[CheckpointReview]] | None = None,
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
        "vote_for": attempt.vote_for,
        "vote_against": attempt.vote_against,
        "veto": attempt.veto,
        "session_id": attempt.session_id,
        "submitted_at": aware_or_none(attempt.submitted_at),
        "submitted_by_name": attempt.submitted_by_name,
        "recommendation": attempt.recommendation,
        "criteria": _criteria_of(attempt),
        "reviews": [
            authority_state(None, r, key=r.authority_key, label=r.authority_label)
            for r in (reviews or {}).get(attempt.id, [])
        ],
    }


def _criteria_of(attempt: CheckpointAttempt) -> dict[str, list[str]] | None:
    """Return the criteria ticked and left unticked when the decision was recorded, if sent."""
    if not attempt.evidence or '"criteria"' not in attempt.evidence:
        return None
    stored = loads(attempt.evidence).get("criteria")
    return stored if isinstance(stored, dict) else None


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
        "help": checkpoint.help,
        "position": position,
        "rule": checkpoint.rule,
        "wait_days": checkpoint.wait_days,
        "authorities": [
            {
                "key": key,
                "label": authorities[key].label if key in authorities else key,
                "kind": authorities[key].kind if key in authorities else "team",
            }
            for key in checkpoint.authorities
        ],
        "outcomes": [o.model_dump(include=_OUTCOME_FIELDS) for o in checkpoint.outcomes],
        "criteria": [
            {"key": c.key, "label": c.label, "description": c.description}
            for c in checkpoint.form.criteria
        ],
        "outcome_hint": outcome_hint(checkpoint),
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


def _step_view(step: Step, entry: Mapping[str, Any], state: StepState) -> dict[str, Any]:
    """Return a step of the current phase with its fields, deliverables and done state."""
    given = dict(entry.get("deliverables") or {})
    by_hand = state.source == SOURCE_MANUAL
    return {
        "key": step.key,
        "label": step.label,
        "description": step.description,
        "help": step.help,
        "deliverables": [
            {
                "key": d.key,
                "label": d.label,
                "kind": d.kind,
                "description": d.description,
                "template_url": d.template_url,
                "filled": is_filled(given.get(d.key)),
            }
            for d in step.deliverables
        ],
        "fields": list(step.fields),
        "missing_fields": list(state.missing_fields),
        "contents": {"filled": state.filled, "total": state.total},
        "done": state.done,
        "done_source": state.source,
        "manual": state.manual,
        "manual_at": state.manual_at,
        "manual_by_name": state.manual_by_name,
        "done_at": state.manual_at if by_hand else None,
        "done_by_name": state.manual_by_name if by_hand else None,
        "deliverable_values": given,
    }


def _phase_fields(
    project: Project,
    definition: MethodDefinition,
    steps: Sequence[Step],
    views: Sequence[dict[str, Any]],
) -> dict[str, list[str]]:
    """Return the fields that belong to the current phase, and those bound to no step.

    A field belongs to the phase when a step or checkpoint of the phase names
    it, when it is expected from this phase on and still empty (``missing``),
    or when it is expected from the phase a phase-end checkpoint leads into.
    Both lists follow the method's field order.
    """
    values = loads(project.field_values)
    current = phase_index(definition, project.phase_key)
    on_steps = {key for step in steps for key in step.fields}
    wanted = (
        on_steps
        | {key for view in views for key in view["form"]["fields"]}
        | set(expected_field_keys(definition, project))
        | {
            f.key
            for f in definition.fields
            if f.required_from_phase
            and phase_index(definition, f.required_from_phase) <= current
            and not is_filled(values.get(f.key))
        }
    )
    keys = [f.key for f in definition.fields if f.key in wanted]
    return {"field_keys": keys, "other_fields": [k for k in keys if k not in on_steps]}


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
                "help": None,
                "steps": [],
                "checkpoints": [],
                "phase_end_checkpoint_key": None,
                "can_advance_without_checkpoint": False,
                "path": [],
                "field_keys": [],
                "other_fields": [],
            },
            None,
            ["The project's phase is not part of its method version"],
        )
    phase_steps = steps_for(definition, phase.key, project.track_key, paths)
    states = step_states(project, phase_steps)
    steps = [_step_view(s, progress.get(s.key) or {}, states[s.key]) for s in phase_steps]
    live = [a for a in attempts if a.id not in replaced_by]
    passed = passed_since_entry(project, attempts)
    views: list[dict[str, Any]] = []
    for checkpoint in applicable_checkpoints(definition, project):
        latest = next((a for a in live if a.checkpoint_key == checkpoint.key), None)
        view = _checkpoint_view(
            checkpoint, definition, latest, checkpoint.key in passed, replaced_by, conditions
        )
        view["blocked_by"] = [
            {"key": b.key, "label": b.label}
            for b in phase_end_blockers(definition, project, checkpoint, passed)
        ]
        view["readiness"] = checkpoint_readiness(definition, project, checkpoint, states)
        views.append(view)
    closing = next((v["key"] for v in views if v["position"] == "phase_end"), None)
    following = next_phase(definition, phase.key)
    current = {
        "key": phase.key,
        "label": phase.label,
        "group": phase.group,
        "index": phase_index(definition, phase.key),
        "description": phase.description,
        "help": phase.help,
        "steps": steps,
        "checkpoints": views,
        "phase_end_checkpoint_key": closing,
        "can_advance_without_checkpoint": closing is None and following is not None,
        "path": phase_path(definition, project, passed, states),
        **_phase_fields(project, definition, phase_steps, views),
    }
    upcoming = next((v for v in views if not v["passed"] and v["required"]), None) or next(
        (v for v in views if not v["passed"]), None
    )
    return current, upcoming, warnings


def _phase_journey(
    project: Project,
    definition: MethodDefinition,
    attempts: Sequence[CheckpointAttempt],
    replaced_by: Mapping[uuid.UUID, uuid.UUID],
    names: DeciderNames,
) -> list[dict[str, Any]]:
    paths = loads(project.paths)
    journey = []
    for index, phase in enumerate(definition.phases):
        try:
            applicable = checkpoints_for(definition, phase.key, project.track_key, paths)
        except KeyError:
            applicable = []
        closing = next((c for c in applicable if c.position == "phase_end"), None)
        left = next(
            (
                a
                for a in attempts
                if a.phase_before == phase.key
                and a.phase_after != phase.key
                and a.id not in replaced_by
                and a.effect == "advance"
            ),
            None,
        )
        journey.append(
            {
                "key": phase.key,
                "label": phase.label,
                "group": phase.group,
                "index": index,
                "left_at": left.decision_date if left is not None else None,
                "end_checkpoint": (
                    checkpoint_brief(project, definition, closing, names)
                    if closing is not None
                    else None
                ),
            }
        )
    return journey


def paired_identifiers(session: Session, project: Project) -> list[str]:
    """Return the identifiers of the projects related to ``project`` as paired."""
    rows = session.exec(
        select(ProjectRelation)
        .where(ProjectRelation.kind == "paired")
        .where(
            or_(
                col(ProjectRelation.from_project_id) == project.id,
                col(ProjectRelation.to_project_id) == project.id,
            )
        )
    ).all()
    other_ids = {
        r.to_project_id if r.from_project_id == project.id else r.from_project_id for r in rows
    }
    if not other_ids:
        return []
    others = session.exec(select(Project).where(col(Project.id).in_(list(other_ids)))).all()
    return sorted(p.identifier for p in others)


def attempt_view(
    session: Session,
    attempt: CheckpointAttempt,
    user: User | None,
    definitions: Definitions,
    *,
    project: Project | None = None,
    item: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Return a checkpoint attempt with its frozen evidence, authorities and the caller's rights.

    ``item`` is the project's list row; pass None to leave ``project`` out.
    """
    project = project or session.get(Project, attempt.project_id)
    if project is None:
        raise LookupError("Project not found")
    definition = definitions.definition(attempt.method_version_id)
    found = find_checkpoint(definition, attempt.checkpoint_key or "")
    checkpoint = found[1] if found is not None else None
    reviews = ordered_reviews(
        reviews_by_attempt(session, [attempt.id]).get(attempt.id, []), checkpoint
    )
    infos = (
        authority_infos(
            session, project, definition, checkpoint, attempt_authority_keys(checkpoint, reviews)
        )
        if checkpoint
        else []
    )
    by_key = {r.authority_key: r for r in reviews}
    is_open = attempt.status == AttemptStatus.Open.value
    usable = project.archived_at is None and project.status not in END_STATUSES
    options: list[DecideAs] = []
    excluded: str | None = None
    if is_open and usable:
        options, excluded, _ = _decide_as(session, project, attempt, user, definitions)
    evidence = evidence_of(attempt)
    withdrawal = evidence.get("withdrawal")
    decision = None
    if attempt.status == AttemptStatus.Decided.value:
        replaced = session.exec(
            select(CheckpointAttempt.id).where(CheckpointAttempt.supersedes_id == attempt.id)
        ).first()
        action_ids = list(
            session.exec(
                select(ProjectAction.id).where(ProjectAction.source_attempt_id == attempt.id)
            ).all()
        )
        decision = _decision(
            attempt,
            {attempt.id: replaced} if replaced else {},
            {attempt.id: action_ids},
            {attempt.id: reviews},
        )
    labels = [info.label for info in infos]
    verb = "decide on" if checkpoint is None or checkpoint.rule == AUTHORITY_RULE else "review"
    ask = (
        f"{', '.join(labels)}: {verb} {attempt.checkpoint_label}"
        if labels
        else f"Decide on {attempt.checkpoint_label}"
    )
    rights = assessments.editor_rights(session, project, user, checkpoint, attempt, reviews)
    open_keys = {r.authority_key for r in reviews if r.status in assessments.OPEN_REVIEW}
    parties = [i for i in infos if i.key in open_keys] if is_open and reviews else list(infos)
    first = next((i for i in infos if options and i.key == options[0].authority_key), None)
    first = first or (parties[0] if parties else None)
    snapshot = _with_display(evidence.get("snapshot"), definition)
    view: dict[str, Any] = {
        "id": attempt.id,
        "status": attempt.status,
        "project": item,
        "checkpoint_key": attempt.checkpoint_key,
        "checkpoint_label": attempt.checkpoint_label,
        "attempt_no": attempt.attempt_no,
        "ask": ask,
        "recommendation": attempt.recommendation,
        "evidence": list(evidence.get("links") or []),
        "target_date": attempt.target_date,
        "submitted_at": aware_or_none(attempt.submitted_at),
        "submitted_by_name": attempt.submitted_by_name,
        "snapshot": snapshot,
        "authorities": [authority_state(info, by_key.get(info.key)) for info in infos],
        "rule": checkpoint.rule if checkpoint else None,
        "required": checkpoint.required if checkpoint else True,
        "criteria": (
            [
                {"key": c.key, "label": c.label, "description": c.description}
                for c in checkpoint.form.criteria
            ]
            if checkpoint
            else []
        ),
        "outcome_hint": outcome_hint(checkpoint) if checkpoint else None,
        "blocked_by": (
            [
                {"key": b.key, "label": b.label}
                for b in current_blockers(session, project, definition, checkpoint)
            ]
            if checkpoint is not None and is_open
            else []
        ),
        "readiness": _live_readiness(project, attempt, definitions) if is_open else None,
        "missing_at_submission": snapshot.get("missing") if isinstance(snapshot, dict) else None,
        "decider_names": [name for info in parties for name in _party_names(info)],
        "caller_role": _caller_role(options),
        "on_behalf_default": ", ".join(_party_names(first)) if first is not None else None,
        "outcomes": (
            [o.model_dump(include=_OUTCOME_FIELDS) for o in checkpoint.outcomes]
            if checkpoint
            else []
        ),
        "session_id": attempt.session_id,
        "paired_with": paired_identifiers(session, project),
        "withdrawal": withdrawal if isinstance(withdrawal, dict) else None,
        "decision": decision,
        "can_decide": bool(options),
        "decide_as": [{"authority_key": o.authority_key, "mode": o.mode} for o in options],
        "excluded_reason": excluded,
        "can_withdraw": is_open
        and project.archived_at is None
        and can_edit(session, project, user),
    }
    view.update(
        assessments.attempt_extras(session, project, definition, checkpoint, attempt, reviews)
    )
    view.update(
        {
            "review_as": view["decide_as"],
            "can_review": view["can_decide"],
            "can_reply": rights["can_reply"],
            "can_continue_at_risk": rights["can_continue_at_risk"],
            "can_object_late": assessments.can_object_late(
                session, project, definition, checkpoint, attempt, reviews, user
            ),
        }
    )
    return view


CALLER_DECIDER = "decider"
CALLER_ON_BEHALF = "on_behalf"
CALLER_ADMIN = "admin"
CALLER_NONE = "none"


def _caller_role(options: Sequence[DecideAs]) -> str:
    """Say how the caller takes part in an open submission.

    ``decider`` when they decide or review in person (team member or role
    holder), ``on_behalf`` when they may record for holders without an
    account, ``admin`` when they can only enter an administrative record,
    ``none`` otherwise.
    """
    modes = {o.mode for o in options}
    if modes & {MODE_MEMBER, MODE_ROLE_HOLDER}:
        return CALLER_DECIDER
    if MODE_ON_BEHALF in modes:
        return CALLER_ON_BEHALF
    if MODE_ADMIN in modes:
        return CALLER_ADMIN
    return CALLER_NONE


def _party_names(info: AuthorityInfo) -> list[str]:
    """Return who stands behind an authority by name: the bound team, else the role holders."""
    if info.kind == TEAM_KIND:
        return [info.team.name if info.team is not None else info.label]
    return [name for name, _ in info.holders] or [info.label]


def _with_display(snapshot: Any, definition: MethodDefinition) -> Any:
    """Give each frozen field value a ``display`` text, for snapshots stored without one."""
    if not isinstance(snapshot, dict) or not isinstance(snapshot.get("fields"), list):
        return snapshot
    fields = {f.key: f for f in definition.fields}
    for row in snapshot["fields"]:
        if isinstance(row, dict) and "display" not in row:
            row["display"] = display_value(fields.get(str(row.get("key"))), row.get("value"))
    return snapshot


def _live_readiness(
    project: Project, attempt: CheckpointAttempt, definitions: Definitions
) -> dict[str, Any] | None:
    """Return the readiness of an open submission's checkpoint as the project stands now."""
    definition = definitions.of(project)
    checkpoint = next(
        (c for c in applicable_checkpoints(definition, project) if c.key == attempt.checkpoint_key),
        None,
    )
    if checkpoint is None:
        return None
    return checkpoint_readiness(definition, project, checkpoint)


def _checkpoint_state(
    view: dict[str, Any],
    project: Project,
    attempts: Sequence[CheckpointAttempt],
    replaced_by: Mapping[uuid.UUID, uuid.UUID],
    has_open: bool,
) -> str:
    if has_open:
        return "open"
    if view["passed"]:
        return "passed"
    entered = aware(project.phase_entered_at)
    latest = next(
        (
            a
            for a in attempts
            if a.checkpoint_key == view["key"]
            and a.id not in replaced_by
            and aware(a.decided_at or a.created_at) >= entered
        ),
        None,
    )
    if latest is not None and latest.effect not in PASS_EFFECTS:
        return "not_passed"
    return "not_started"


def _business_owner_decision(
    session: Session, project: Project, definition: MethodDefinition
) -> dict[str, bool] | None:
    """Tell whether a business owner who decides a checkpoint can record it in person.

    The holders are resolved as the deciders are (:func:`role_holders`): role
    rows first, the header business owner when there are none.

    Returns
    -------
    dict or None
        ``{"has_account": bool}``, true when at least one holder has an
        active internal account; None when the business owner decides no
        checkpoint or nobody holds the role.
    """
    owner_roles = authority_role_keys(definition) & BUSINESS_OWNER_ROLE_KEYS
    if not owner_roles:
        return None
    holders = [h for key in sorted(owner_roles) for h in role_holders(session, project, key)]
    if not holders:
        return None
    return {"has_account": any(user_id is not None for _, user_id in holders)}


def _augment_checkpoints(
    session: Session,
    project: Project,
    user: User | None,
    definitions: Definitions,
    views: Sequence[dict[str, Any]],
    attempts: Sequence[CheckpointAttempt],
    replaced_by: Mapping[uuid.UUID, uuid.UUID],
) -> None:
    definition = definitions.of(project)
    open_by_key = {
        a.checkpoint_key: a for a in open_attempts_of(session, [project.id]).get(project.id, [])
    }
    archived = project.archived_at is not None
    ended = project.status in END_STATUSES
    editor = can_edit(session, project, user) and not archived
    for view in views:
        found = find_checkpoint(definition, view["key"])
        if found is None:
            continue
        checkpoint = found[1]
        attempt = open_by_key.get(checkpoint.key)
        if attempt is not None:
            opened = attempt_view(session, attempt, user, definitions, project=project)
            deciders = opened["authorities"]
            can_decide = opened["can_decide"]
            decide_as = opened["decide_as"]
            excluded = opened["excluded_reason"]
            decider_after_submit = False
        else:
            opened = None
            infos = authority_infos(session, project, definition, checkpoint)
            deciders = [authority_state(info, None) for info in infos]
            options, excluded = decide_options(session, project, definition, infos, user)
            decide_as = []
            decider_after_submit = checkpoint.rule == AUTHORITY_RULE and any(
                o.mode in (MODE_ROLE_HOLDER, MODE_MEMBER) for o in options
            )
            if checkpoint.rule == TEAM_RULE:
                can_decide = editor and not ended
            else:
                can_decide = is_admin(user) and not archived and not ended
        submittable = checkpoint.rule == AUTHORITY_RULE or (
            checkpoint.rule == assessments.WINDOW_RULE and not checkpoint.form.questionnaires
        )
        view.update(
            {
                "state": _checkpoint_state(
                    view, project, attempts, replaced_by, attempt is not None
                ),
                "open_attempt": opened,
                "deciders": deciders,
                "can_submit": editor
                and not ended
                and submittable
                and attempt is None
                and not view["blocked_by"],
                "can_withdraw": editor and attempt is not None,
                "can_decide": can_decide,
                "decide_as": decide_as,
                "decider_after_submit": decider_after_submit,
                "excluded_reason": excluded,
                "assessment": assessments.checkpoint_summary(
                    session, project, user, definition, checkpoint, attempt
                ),
                "due_at": opened["due_at"] if opened else None,
                "paused": opened["paused"] if opened else False,
                "awaiting": opened["awaiting"] if opened else [],
                "continuing_at_risk": opened["continuing_at_risk"] if opened else None,
                "can_reply": opened["can_reply"] if opened else False,
                "can_continue_at_risk": opened["can_continue_at_risk"] if opened else False,
            }
        )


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
                "example": item.example,
                "missing": missing,
                "filled": is_filled(values.get(item.key)),
                "display": display_value(item, values.get(item.key)),
            }
        )
    return rows, warnings


def _filled_by(
    role: Role, definition: MethodDefinition, track_key: str | None
) -> list[dict[str, str]]:
    """Return who fills a role, per track: the project's track only, every track without one."""
    entries = role.filled_by or {}
    labels = {t.key: t.label for t in definition.tracks}
    return [
        {"track_key": key, "track_label": labels.get(key, key), "label": label}
        for key, label in entries.items()
        if track_key is None or key == track_key
    ]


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
        "can_assign_authority_roles": editor and can_assign_authority_roles(user),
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
    assessments.sweep(session, definitions)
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
    reviews = reviews_by_attempt(session, [a.id for a in attempts])
    current, upcoming, phase_warnings = _current_phase(
        project, definition, attempts, replaced_by, conditions
    )
    _augment_checkpoints(
        session, project, user, definitions, current["checkpoints"], attempts, replaced_by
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
    names = decider_names(session, [project])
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
            "phases": _phase_journey(project, definition, attempts, replaced_by, names),
            "paths": paths,
            "path_labels": path_labels,
            "field_values": loads(project.field_values),
            "progress": loads(project.progress),
            "stop_reason": project.stop_reason,
            "lesson_learned": project.lesson_learned,
            "phase_entered_at": aware(project.phase_entered_at),
            "created_by_name": project.created_by_name,
            "grants": _grants(session, project),
            "business_owner_decision": _business_owner_decision(session, project, definition),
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
            "strategic_priorities": priority_service.detail_entries(session, project),
            "pair_options": pair_options(session, project, user, method, published),
            "actions": [action_dict(a, project, today) for a in actions],
            "decisions": [_decision(a, replaced_by, conditions, reviews) for a in attempts],
            "current_phase": current,
            "next_checkpoint": upcoming,
            "fields": fields,
            "roles_available": [
                {
                    "key": r.key,
                    "label": r.label,
                    "description": r.description,
                    "raci": raci.get(r.key),
                    "filled_by": _filled_by(r, definition, project.track_key),
                }
                for r in definition.roles
            ],
            "warnings": [*extra_warnings, *phase_warnings, *field_warnings],
            "permissions": _permissions(session, project, user, definition),
            "record": _completed_record(project, definition, attempts, replaced_by),
        }
    )
    item["next_step"] = {
        **item["next_step"],
        **_waiting_and_meanwhile(session, project, user, definitions, item, current),
    }
    return item


def _waiting_and_meanwhile(
    session: Session,
    project: Project,
    user: User | None,
    definitions: Definitions,
    item: Mapping[str, Any],
    current: Mapping[str, Any],
) -> dict[str, Any]:
    """Return what the project waits for and what the team can do in the meantime.

    ``waiting`` describes the oldest open submission (None without one);
    ``meanwhile`` lists, while something waits, the steps not done and the
    checkpoints that can be taken up now, none of them behind a required
    checkpoint that has not passed.
    """
    brief = item.get("open_attempt")
    if brief is None:
        return {"waiting": None, "meanwhile": []}
    view = next((v for v in current["checkpoints"] if v["key"] == brief["checkpoint_key"]), None)
    opened = view.get("open_attempt") if view is not None else None
    if opened is None or opened.get("id") != brief["id"]:
        attempt = session.get(CheckpointAttempt, brief["id"])
        opened = (
            attempt_view(session, attempt, user, definitions, project=project)
            if attempt is not None
            else None
        )
    waiting = {
        "attempt_id": brief["id"],
        "checkpoint_key": brief["checkpoint_key"],
        "checkpoint_label": brief["checkpoint_label"],
        "rule": brief["rule"],
        "review_mode": opened.get("review_mode") if opened else None,
        "due_at": brief["due_at"],
        "paused": brief["paused"],
        "working_days_left": brief["working_days_left"],
        "decider_names": opened["decider_names"] if opened else [],
        "caller_role": opened["caller_role"] if opened else CALLER_NONE,
        "can_record": bool(opened and opened["can_decide"]),
        "on_behalf_default": opened["on_behalf_default"] if opened else None,
    }
    return {"waiting": waiting, "meanwhile": _meanwhile(project, current)}


def _meanwhile(project: Project, current: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Return the steps and checkpoints the team can take up now, in path order."""
    if project.archived_at is not None or project.status in END_STATUSES:
        return []
    views = {v["key"]: v for v in current["checkpoints"]}
    result: list[dict[str, Any]] = []
    for entry in current["path"]:
        if entry["state"] == STATE_DONE or entry["optional"]:
            continue
        gate = entry["after_checkpoint"]
        if gate is not None and not _continuing_at_risk(views.get(gate["key"])):
            continue
        if entry["kind"] == KIND_STEP:
            result.append(
                {"kind": KIND_STEP, "key": entry["key"], "label": entry["label"], "action": "step"}
            )
            continue
        view = views.get(entry["key"])
        if view is None or view.get("state") == "open" or view.get("blocked_by"):
            continue
        action = _checkpoint_action(view)
        if action is not None:
            result.append(
                {
                    "kind": KIND_CHECKPOINT,
                    "key": entry["key"],
                    "label": entry["label"],
                    "action": action,
                }
            )
    return result


def _continuing_at_risk(view: Mapping[str, Any] | None) -> bool:
    """Return whether the team carries on at its own risk while this checkpoint is under review."""
    attempt = (view or {}).get("open_attempt") or {}
    return bool(attempt.get("continuing_at_risk"))


def _checkpoint_action(view: Mapping[str, Any]) -> str | None:
    """Return how a checkpoint is taken up: ``assess``, ``record`` or ``submit``; None otherwise."""
    if view["form"]["questionnaires"]:
        return "assess"
    if view["rule"] == TEAM_RULE:
        return "record"
    if view["rule"] in (AUTHORITY_RULE, assessments.WINDOW_RULE):
        return "submit"
    return None


def _completed_record(
    project: Project,
    definition: MethodDefinition,
    attempts: Sequence[CheckpointAttempt],
    replaced_by: Mapping[uuid.UUID, uuid.UUID],
) -> dict[str, Any] | None:
    """Return the short record of a stopped or completed project; None while it runs.

    ``decisions`` are the decisions that stand (not superseded), oldest first;
    ``deliverables`` every deliverable given on any step, in method order.
    """
    if project.status not in END_STATUSES:
        return None
    end_state = next((s for s in definition.end_states if s.key == project.end_state_key), None)
    progress = loads(project.progress)
    deliverables = []
    for phase in definition.phases:
        for step in phase.steps:
            given = (progress.get(step.key) or {}).get("deliverables") or {}
            for d in step.deliverables:
                if is_filled(given.get(d.key)):
                    deliverables.append(
                        {
                            "phase_key": phase.key,
                            "phase_label": phase.label,
                            "step_key": step.key,
                            "step_label": step.label,
                            "key": d.key,
                            "label": d.label,
                            "kind": d.kind,
                            "value": given[d.key],
                        }
                    )
    return {
        "status": project.status,
        "end_state_key": project.end_state_key,
        "end_state_label": end_state.label if end_state is not None else project.end_state_key,
        "decisions": [
            {
                "id": a.id,
                "kind": a.kind,
                "checkpoint_key": a.checkpoint_key,
                "checkpoint_label": a.checkpoint_label,
                "outcome_key": a.outcome_key,
                "outcome_label": a.outcome_label,
                "effect": a.effect,
                "decision_date": a.decision_date,
                "decided_by_name": a.decided_by_name,
                "authority_label": a.authority_label,
                "on_behalf": a.on_behalf,
                "admin_override": a.admin_override,
                "phase_before_label": a.phase_before_label,
                "phase_after_label": a.phase_after_label,
            }
            for a in reversed(attempts)
            if a.id not in replaced_by
        ],
        "deliverables": deliverables,
    }


def _genuine(option: DecideAs, infos: Sequence[AuthorityInfo]) -> bool:
    """An option that is not an admin override, or an override where nobody else can decide."""
    if option.mode != MODE_ADMIN:
        return True
    info = next((i for i in infos if i.key == option.authority_key), None)
    if info is None:
        return True
    if info.kind == TEAM_KIND:
        return info.team is None or not info.member_ids
    return not info.holders


def pair_adjacent(views: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Return attempt views with paired projects moved right after their partner."""
    result: list[dict[str, Any]] = []
    used: set[int] = set()
    for index, view in enumerate(views):
        if index in used:
            continue
        result.append(view)
        used.add(index)
        partners = set(view["paired_with"])
        for other_index, other in enumerate(views):
            identifier = (other.get("project") or {}).get("identifier")
            if other_index not in used and identifier in partners:
                result.append(other)
                used.add(other_index)
    return result


def _attempt_order(attempt: CheckpointAttempt) -> tuple[bool, date, datetime]:
    return (
        attempt.target_date is None,
        attempt.target_date or date.max,
        aware(attempt.submitted_at or attempt.created_at),
    )


def attempt_views(
    session: Session,
    pairs: Sequence[tuple[CheckpointAttempt, Project]],
    user: User | None,
    definitions: Definitions,
) -> list[dict[str, Any]]:
    """Return attempt views with their project rows, ordered by target date, pairs adjacent."""
    ordered = sorted(pairs, key=lambda pair: _attempt_order(pair[0]))
    projects = list({p.id: p for _, p in ordered}.values())
    rows = {row["id"]: row for row in list_items(session, projects, user, definitions)}
    views = [
        attempt_view(session, a, user, definitions, project=p, item=rows[p.id]) for a, p in ordered
    ]
    return pair_adjacent(views)


def _open_pairs(session: Session) -> list[tuple[CheckpointAttempt, Project]]:
    rows = session.exec(
        select(CheckpointAttempt, Project)
        .join(Project, col(Project.id) == col(CheckpointAttempt.project_id))
        .where(CheckpointAttempt.status == AttemptStatus.Open.value)
        .where(col(Project.archived_at).is_(None))
    ).all()
    return [(a, p) for a, p in rows]


def is_review_attempt(attempt: CheckpointAttempt, definitions: Definitions) -> bool:
    """Whether an attempt is reviewed (self-assessment or objection window), not decided."""
    definition = definitions.definition(attempt.method_version_id)
    found = find_checkpoint(definition, attempt.checkpoint_key or "")
    return found is not None and found[1].rule != AUTHORITY_RULE


def _waiting_pairs(
    session: Session,
    user: User | None,
    definitions: Definitions,
    *,
    reviews: bool,
    scope: str,
    genuine_only: bool,
) -> list[tuple[CheckpointAttempt, Project]]:
    selected: list[tuple[CheckpointAttempt, Project]] = []
    for attempt, project in _open_pairs(session):
        if is_review_attempt(attempt, definitions) != reviews:
            continue
        if scope == "all":
            selected.append((attempt, project))
            continue
        if project.status in END_STATUSES:
            continue
        options, excluded, infos = _decide_as(session, project, attempt, user, definitions)
        if genuine_only:
            if any(_genuine(o, infos) for o in options):
                selected.append((attempt, project))
        elif options or excluded:
            selected.append((attempt, project))
    return selected


def up_for_decision(
    session: Session,
    user: User | None,
    *,
    scope: str = "mine",
    genuine_only: bool = False,
    definitions: Definitions | None = None,
) -> list[dict[str, Any]]:
    """Return open attempts decided by an authority: every one, or those the caller may decide.

    With ``genuine_only`` an admin override counts only where nobody else can decide,
    and excluded attempts are left out (the "waiting for my decision" list).
    Attempts that are reviewed (self-assessments, objection windows) are listed by
    :func:`reviews_waiting` instead.
    """
    definitions = definitions or Definitions(session)
    assessments.sweep(session, definitions)
    selected = _waiting_pairs(
        session, user, definitions, reviews=False, scope=scope, genuine_only=genuine_only
    )
    return attempt_views(session, selected, user, definitions)


def _due_order(view: dict[str, Any]) -> tuple[bool, float, float]:
    due = view.get("due_at")
    submitted = view.get("submitted_at")
    return (
        due is None,
        due.timestamp() if due is not None else 0.0,
        submitted.timestamp() if submitted is not None else 0.0,
    )


def reviews_waiting(
    session: Session,
    user: User | None,
    *,
    scope: str = "mine",
    genuine_only: bool = False,
    definitions: Definitions | None = None,
) -> list[dict[str, Any]]:
    """Return open review attempts (self-assessments, objection windows), by due date.

    ``mine`` lists those with a pending review the caller may record (or is
    excluded from, unless ``genuine_only``); ``all`` lists every one.
    """
    definitions = definitions or Definitions(session)
    assessments.sweep(session, definitions)
    selected = _waiting_pairs(
        session, user, definitions, reviews=True, scope=scope, genuine_only=genuine_only
    )
    views = attempt_views(session, selected, user, definitions)
    return sorted(views, key=_due_order)


def my_submissions(
    session: Session, user: User, definitions: Definitions | None = None
) -> list[dict[str, Any]]:
    """Open attempts on projects the caller owns or edits, or that the caller submitted."""
    definitions = definitions or Definitions(session)
    mine = grant_project_ids(session, user, (GrantLevel.Owner.value, GrantLevel.Editor.value))
    selected = [
        (a, p)
        for a, p in _open_pairs(session)
        if p.id in mine or (a.submitted_by_id is not None and a.submitted_by_id == user.id)
    ]
    return attempt_views(session, selected, user, definitions)


def my_work(session: Session, user: User) -> dict[str, Any]:
    """Return the caller's projects, open actions and what needs their attention."""
    assessments.sweep(session)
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
    waiting = up_for_decision(session, user, genuine_only=True, definitions=definitions)
    reviews = reviews_waiting(session, user, genuine_only=True, definitions=definitions)
    submissions = my_submissions(session, user, definitions)
    own_reviews = [s for s in submissions if s["review_mode"] is not None]
    more_info = [
        s for s in own_reviews if any(a["status"] == "more_info" for a in s["authorities"])
    ]
    awaiting = [s for s in own_reviews if s not in more_info]
    to_validate = proposal_service.to_validate(session, user)
    own_proposals = proposal_service.my_open(session, user)
    open_proposals = sum(1 for p in own_proposals if p.status in proposal_service.OPEN_STATUSES)
    return {
        "owned": owned,
        "editing": editing,
        "maintaining": maintaining,
        "actions": actions,
        "attention": attention,
        "decisions_waiting": waiting,
        "reviews_waiting": reviews,
        "awaiting_review": awaiting,
        "more_info_asked": more_info,
        "my_submissions": submissions,
        "proposals_to_validate": proposal_service.proposal_dicts(session, to_validate, user),
        "my_proposals": proposal_service.proposal_dicts(session, own_proposals, user),
        "counts": {
            "owned": len(owned),
            "editing": len(editing),
            "maintaining": len(maintaining),
            "open_actions": len(actions),
            "overdue_actions": overdue,
            "attention": len(attention),
            "decisions_waiting": len(waiting),
            "reviews_waiting": len(reviews),
            "awaiting_review": len(awaiting),
            "more_info_asked": len(more_info),
            "my_submissions": len(submissions),
            "proposals_to_validate": len(to_validate),
            "my_open_proposals": open_proposals,
            "badge": len(actions)
            + len(attention)
            + len(waiting)
            + len(to_validate)
            + len(reviews)
            + len(more_info),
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
    "strategic_priorities",
    "next_decision_date",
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
            "; ".join(p["name"] for p in item["strategic_priorities"]),
            item["next_decision_date"],
        ]
        writer.writerow([_cell(v) for v in values])
    return buffer.getvalue()
