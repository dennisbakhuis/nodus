"""Portfolio overview of one method: counts per phase, division and strategic priority.

Archived projects are left out everywhere. Divisions and priorities count
projects that are planned, active or on hold.
"""

import statistics
import uuid
from collections import defaultdict
from typing import Any

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.models.method import Method
from app.models.project import (
    AttemptStatus,
    CheckpointAttempt,
    Project,
    ProjectStatus,
)
from app.models.strategic_priority import StrategicPriority
from app.schemas.method import MethodDefinition
from app.services import project_assessments as assessments
from app.services import strategic_priorities as priority_service
from app.services.methods import published_of
from app.services.project_views import next_decision_overdue
from app.services.projects import (
    STATUS_ORDER,
    Definitions,
    ProjectNotFoundError,
    aware,
    is_stale,
    phase_label,
    phase_of,
    published_methods,
)
from app.time_utils import now_utc

UPCOMING_LIMIT = 20
OPEN_STATUSES = frozenset(
    {ProjectStatus.Planned.value, ProjectStatus.Active.value, ProjectStatus.OnHold.value}
)
IN_PHASE_STATUSES = frozenset({ProjectStatus.Active.value, ProjectStatus.OnHold.value})


def _project_counts(session: Session) -> dict[uuid.UUID, int]:
    rows = session.exec(
        select(Project.method_id, func.count())
        .where(col(Project.archived_at).is_(None))
        .group_by(col(Project.method_id))
    ).all()
    return dict(rows)


def default_method(session: Session) -> Method | None:
    """Return the published method with most projects, the first by name on a tie."""
    counts = _project_counts(session)
    best: Method | None = None
    best_total = -1
    for method, _ in published_methods(session):
        total = counts.get(method.id, 0)
        if total > best_total:
            best, best_total = method, total
    return best


def _pick(session: Session, method_key: str | None) -> Method | None:
    if not method_key:
        return default_method(session)
    method = session.exec(select(Method).where(Method.key == method_key)).first()
    if method is None:
        raise ProjectNotFoundError(f"Process '{method_key}' not found")
    return method


def _empty(method: Method | None) -> dict[str, Any]:
    return {
        "method": {"key": method.key, "name": method.name} if method is not None else None,
        "totals": dict.fromkeys(STATUS_ORDER, 0),
        "phases": [],
        "divisions": [],
        "priorities": [],
        "without_priority": 0,
        "upcoming_decisions": [],
        "open_decisions": 0,
        "stale": 0,
    }


def _phase_entry(key: str, label: str, index: int) -> dict[str, Any]:
    return {
        "key": key,
        "label": label,
        "index": index,
        "active": 0,
        "on_hold": 0,
        "median_days_in_phase": None,
        "longest": None,
        "advanced": 0,
        "stopped": 0,
    }


def _phases(
    base: MethodDefinition | None, projects: list[Project], definitions: Definitions
) -> dict[str, dict[str, Any]]:
    phases: dict[str, dict[str, Any]] = {}
    if base is not None:
        for index, phase in enumerate(base.phases):
            phases[phase.key] = _phase_entry(phase.key, phase.label, index)
    for project in projects:
        if project.phase_key not in phases:
            own = phase_of(definitions.of(project), project.phase_key)
            label = own.label if own is not None else project.phase_key
            phases[project.phase_key] = _phase_entry(project.phase_key, label, len(phases))
    return phases


def _advanced(
    session: Session, projects: list[Project], order: dict[str, int]
) -> dict[str, set[uuid.UUID]]:
    """Return per phase the projects that left it forwards through a decision still standing."""
    ids = [p.id for p in projects]
    if not ids:
        return {}
    attempts = session.exec(
        select(CheckpointAttempt)
        .where(col(CheckpointAttempt.project_id).in_(ids))
        .where(CheckpointAttempt.status == AttemptStatus.Decided.value)
    ).all()
    superseded = {a.supersedes_id for a in attempts if a.supersedes_id is not None}
    result: dict[str, set[uuid.UUID]] = defaultdict(set)
    for attempt in attempts:
        before, after = attempt.phase_before, attempt.phase_after
        if attempt.id in superseded or before is None or after is None:
            continue
        if before in order and after in order and order[after] > order[before]:
            result[before].add(attempt.project_id)
    return result


def _count_rows(
    groups: dict[Any, list[Project]], phase_keys: list[str]
) -> dict[Any, dict[str, Any]]:
    result = {}
    for key, rows in groups.items():
        by_phase = dict.fromkeys(phase_keys, 0)
        for project in rows:
            by_phase[project.phase_key] = by_phase.get(project.phase_key, 0) + 1
        result[key] = {"count": len(rows), "by_phase": by_phase}
    return result


def overview(session: Session, method_key: str | None = None) -> dict[str, Any]:
    """Return the portfolio overview of one method; see the API contract for the shape.

    Raises
    ------
    ProjectNotFoundError
        When ``method_key`` names no method.
    """
    assessments.sweep(session)
    method = _pick(session, method_key)
    if method is None:
        return _empty(method)
    definitions = Definitions(session)
    projects = sorted(
        session.exec(
            select(Project)
            .where(Project.method_id == method.id)
            .where(col(Project.archived_at).is_(None))
        ).all(),
        key=lambda p: p.identifier,
    )
    published = published_of(session, method)
    base = (
        definitions.definition(published.id)
        if published is not None
        else (definitions.of(projects[0]) if projects else None)
    )
    result = _empty(method)
    phases = _phases(base, projects, definitions)
    order = {key: entry["index"] for key, entry in phases.items()}
    now = now_utc()
    days: dict[str, list[tuple[int, Project]]] = defaultdict(list)
    for project in projects:
        result["totals"][project.status] = result["totals"].get(project.status, 0) + 1
        entry = phases[project.phase_key]
        if project.status == ProjectStatus.Active.value:
            entry["active"] += 1
        elif project.status == ProjectStatus.OnHold.value:
            entry["on_hold"] += 1
        elif project.status == ProjectStatus.Stopped.value:
            entry["stopped"] += 1
        if project.status in IN_PHASE_STATUSES:
            spent = max((now - aware(project.phase_entered_at)).days, 0)
            days[project.phase_key].append((spent, project))
        result["stale"] += 1 if is_stale(project, definitions.of(project), now) else 0
    for key, project_ids in _advanced(session, projects, order).items():
        phases[key]["advanced"] = len(project_ids)
    for key, durations in days.items():
        phases[key]["median_days_in_phase"] = statistics.median(d for d, _ in durations)
        longest_days, longest = max(durations, key=lambda pair: pair[0])
        phases[key]["longest"] = {
            "identifier": longest.identifier,
            "title": longest.title,
            "days": longest_days,
        }
    result["phases"] = sorted(phases.values(), key=lambda e: e["index"])
    phase_keys = [e["key"] for e in result["phases"]]

    live = [p for p in projects if p.status in OPEN_STATUSES]
    by_division: dict[str, list[Project]] = defaultdict(list)
    for project in live:
        by_division[project.division or ""].append(project)
    result["divisions"] = sorted(
        (
            {"name": name} | counts
            for name, counts in _count_rows(dict(by_division), phase_keys).items()
        ),
        key=lambda row: (-row["count"], row["name"].lower()),
    )

    links = priority_service.links_of(session, [p.id for p in live])
    by_priority: dict[uuid.UUID, list[Project]] = defaultdict(list)
    for project in live:
        for _, priority in links.get(project.id, []):
            by_priority[priority.id].append(project)
    counted = _count_rows(dict(by_priority), phase_keys)
    rows = session.exec(select(StrategicPriority)).all()
    result["priorities"] = [
        {"id": row.id, "name": row.name}
        | counted.get(row.id, {"count": 0, "by_phase": dict.fromkeys(phase_keys, 0)})
        for row in sorted(rows, key=lambda r: (r.sort_order, r.name.lower()))
        if row.archived_at is None or row.id in counted
    ]
    result["without_priority"] = sum(1 for p in live if p.id not in links)

    dated = sorted(
        (p for p in projects if p.next_decision_date is not None),
        key=lambda p: (p.next_decision_date, p.identifier),
    )
    today = now.date()
    result["upcoming_decisions"] = [
        {
            "identifier": p.identifier,
            "title": p.title,
            "phase_label": phase_label(definitions.of(p), p.phase_key),
            "next_decision_date": p.next_decision_date,
            "overdue": next_decision_overdue(p, today),
        }
        for p in dated[:UPCOMING_LIMIT]
    ]
    ids = [p.id for p in projects]
    result["open_decisions"] = (
        session.exec(
            select(func.count())
            .select_from(CheckpointAttempt)
            .where(col(CheckpointAttempt.project_id).in_(ids))
            .where(CheckpointAttempt.status == AttemptStatus.Open.value)
        ).one()
        if ids
        else 0
    )
    return result
