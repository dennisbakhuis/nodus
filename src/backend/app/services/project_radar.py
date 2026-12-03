"""Radar and funnel together: project evidence for technologies.

Projects are evidence only. Nothing here moves a ring, suggests one, or copies
a project's phase onto a technology; every function reads the project data
live. Callers decide who may see the result: the helpers that serve public
surfaces (``active_project_counts``, ``initiative_projects``, ``strip_projects``)
check the funnel themselves and return nothing for anyone without access.
"""

import json
import re
import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.models.alias import Alias
from app.models.cycle import Cycle
from app.models.factsheet import Factsheet
from app.models.initiative import Initiative
from app.models.movement_event import EventType
from app.models.project import (
    CheckpointAttempt,
    Project,
    ProjectEvent,
    ProjectStatus,
    ProjectTechnology,
)
from app.models.project_initiative import ProjectInitiative
from app.models.technology import RegistryStatus, Ring, Technology
from app.models.topic import Topic
from app.models.user import User
from app.services import projects as svc
from app.services.dedup import find_exact_alias_match
from app.services.grants import actor_snapshot
from app.services.movements import record_event
from app.services.normalize import normalize_alias
from app.services.projects import (
    Definitions,
    ProjectConflictError,
    ProjectInputError,
    ProjectNotFoundError,
    TechnologyInput,
)

NOMINATED_RATIONALE = "Nominated from a project"
ACTIVE_STATUSES = (
    ProjectStatus.Planned.value,
    ProjectStatus.Active.value,
    ProjectStatus.OnHold.value,
)

REASONS = {
    "invest_without_active_project": "The ring is Invest, but no linked project is active.",
    "monitor_with_late_project": (
        "The ring is Monitor, but a linked project is active in a late phase."
    ),
    "inactive_with_active_projects": (
        "The technology is not on the radar, but linked projects are active."
    ),
    "all_projects_stopped": "Every linked project has been stopped.",
}

_SLUG_RE = re.compile(r"[^a-z0-9]+")


def _not_archived() -> Any:
    return col(Project.archived_at).is_(None)


def active_project_counts(session: Session, user: User | None) -> dict[uuid.UUID, int]:
    """Count active (planned, active, on hold; not archived) projects per technology.

    One grouped query. Callers without funnel access get an empty mapping.
    """
    if not svc.funnel_viewer(session, user):
        return {}
    rows = session.exec(
        select(ProjectTechnology.technology_id, func.count(func.distinct(Project.id)))
        .join(Project, col(Project.id) == col(ProjectTechnology.project_id))
        .where(_not_archived())
        .where(col(Project.status).in_(ACTIVE_STATUSES))
        .group_by(col(ProjectTechnology.technology_id))
    ).all()
    return {tech_id: count for tech_id, count in rows}


def _linked(
    session: Session, technology_ids: list[uuid.UUID] | None = None
) -> list[tuple[ProjectTechnology, Project]]:
    stmt = (
        select(ProjectTechnology, Project)
        .join(Project, col(Project.id) == col(ProjectTechnology.project_id))
        .where(_not_archived())
    )
    if technology_ids is not None:
        stmt = stmt.where(col(ProjectTechnology.technology_id).in_(technology_ids))
    return list(session.exec(stmt).all())


def _last_decisions(session: Session, project_ids: list[uuid.UUID]) -> dict[uuid.UUID, Any]:
    if not project_ids:
        return {}
    attempts = session.exec(
        select(CheckpointAttempt)
        .where(col(CheckpointAttempt.project_id).in_(project_ids))
        .where(CheckpointAttempt.status == "decided")
        .order_by(col(CheckpointAttempt.decided_at).desc())
    ).all()
    superseded = {a.supersedes_id for a in attempts if a.supersedes_id is not None}
    latest: dict[uuid.UUID, CheckpointAttempt] = {}
    for attempt in attempts:
        if attempt.id in superseded or attempt.project_id in latest:
            continue
        latest[attempt.project_id] = attempt
    return {
        project_id: {
            "checkpoint_label": a.checkpoint_label,
            "outcome_label": a.outcome_label,
            "effect": a.effect,
            "decision_date": a.decision_date.isoformat() if a.decision_date else None,
        }
        for project_id, a in latest.items()
    }


def _plural(count: int, word: str) -> str:
    return f"{count} {word}" if count == 1 else f"{count} {word}s"


def _summary(rows: list[dict[str, Any]]) -> str:
    if not rows:
        return "No linked projects"
    by_phase: dict[str, int] = defaultdict(int)
    held = completed = stopped = 0
    for row in rows:
        if row["status"] == ProjectStatus.OnHold.value:
            held += 1
        elif row["status"] == ProjectStatus.Completed.value:
            completed += 1
        elif row["status"] == ProjectStatus.Stopped.value:
            stopped += 1
        else:
            by_phase[row["phase_label"]] += 1
    parts = [f"{count} in {label}" for label, count in by_phase.items()]
    if held:
        parts.append(f"{held} on hold")
    if completed:
        parts.append(f"{completed} completed")
    if stopped:
        parts.append(f"{stopped} stopped")
    return f"{_plural(len(rows), 'linked project')}: {', '.join(parts)}"


def technology_evidence(session: Session, technology_id: uuid.UUID) -> dict[str, Any]:
    """Return the linked projects of a technology as read-only evidence for a ring decision.

    Raises
    ------
    ProjectNotFoundError
        When the technology does not exist.
    """
    tech = session.get(Technology, technology_id)
    topic = session.get(Topic, tech.topic_id) if tech is not None else None
    if tech is None or topic is None:
        raise ProjectNotFoundError("Technology not found")
    definitions = Definitions(session)
    linked = sorted(_linked(session, [technology_id]), key=lambda pair: pair[1].identifier)
    decisions = _last_decisions(session, [project.id for _, project in linked])
    rows: list[dict[str, Any]] = []
    for link, project in linked:
        stopped = project.status == ProjectStatus.Stopped.value
        rows.append(
            {
                "identifier": project.identifier,
                "title": project.title,
                "phase_key": project.phase_key,
                "phase_label": svc.phase_label(definitions.of(project), project.phase_key),
                "status": project.status,
                "relevance": link.relevance,
                "last_decision": decisions.get(project.id),
                "stop_reason": project.stop_reason if stopped else None,
                "lesson_learned": project.lesson_learned if stopped else None,
            }
        )
    by_status = {status.value: 0 for status in ProjectStatus}
    for row in rows:
        by_status[row["status"]] += 1
    return {
        "technology_id": tech.id,
        "topic_slug": topic.slug,
        "name": topic.canonical_name,
        "summary": _summary(rows),
        "counts": {
            "total": len(rows),
            "active": sum(by_status[s] for s in ACTIVE_STATUSES),
            "by_status": by_status,
        },
        "projects": rows,
    }


def snapshot_projects(session: Session) -> dict[str, list[dict[str, Any]]]:
    """Return per technology id the linked projects, for the cycle snapshot."""
    definitions = Definitions(session)
    out: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for link, project in sorted(_linked(session), key=lambda pair: pair[1].identifier):
        out[str(link.technology_id)].append(
            {
                "identifier": project.identifier,
                "title": project.title,
                "phase_label": svc.phase_label(definitions.of(project), project.phase_key),
                "status": project.status,
            }
        )
    return out


def attach_snapshot_projects(session: Session, snapshot: dict[str, Any]) -> None:
    """Add a ``projects`` list to every entry of a radar snapshot, in place."""
    by_technology = snapshot_projects(session)
    for entry in snapshot.get("entries", []):
        entry["projects"] = by_technology.get(entry.get("technology_id"), [])


def strip_projects(snapshot_json: str | None) -> str | None:
    """Return a stored snapshot without the per-entry ``projects`` lists."""
    if not snapshot_json or '"projects"' not in snapshot_json:
        return snapshot_json
    try:
        data = json.loads(snapshot_json)
    except json.JSONDecodeError:
        return snapshot_json
    if isinstance(data, dict):
        for entry in data.get("entries", []):
            if isinstance(entry, dict):
                entry.pop("projects", None)
    return json.dumps(data)


def _window(cycle: Cycle) -> tuple[datetime, datetime]:
    start = datetime.combine(cycle.start_date, datetime.min.time(), tzinfo=UTC)
    end = (
        datetime.combine(cycle.end_date, datetime.max.time(), tzinfo=UTC)
        if cycle.end_date is not None
        else datetime.now(UTC)
    )
    return start, end


def _activity_of(
    event: ProjectEvent, project: Project, definitions: Definitions
) -> dict[str, Any] | None:
    detail = svc.loads(event.detail)
    definition = definitions.of(project)
    kind: str | None = None
    lesson: str | None = None
    before = detail.get("phase_before")
    after = detail.get("phase_after")
    if event.kind == "created":
        kind = "started"
    elif event.kind in ("phase_advanced", "admin_correction"):
        kind = "phase_changed"
    elif event.kind == "stopped":
        kind, lesson = "stopped", detail.get("lesson_learned") or project.lesson_learned
    elif event.kind in ("decision_recorded", "decision_superseded"):
        effect = detail.get("effect")
        if effect == "stop":
            kind, lesson = "stopped", project.lesson_learned
        elif effect == "complete":
            kind = "completed"
        elif before != after:
            kind = "phase_changed"
    if kind is None:
        return None
    return {
        "kind": kind,
        "at": svc.aware(event.at),
        "project_identifier": project.identifier,
        "project_title": project.title,
        "phase_before_label": svc.phase_label(definition, before),
        "phase_after_label": svc.phase_label(definition, after),
        "lesson_learned": lesson,
    }


def project_activity(session: Session, cycle: Cycle) -> dict[str, Any]:
    """Return project events of the cycle period for technologies that are on the radar."""
    start, end = _window(cycle)
    rows = session.exec(
        select(ProjectEvent, Project, Technology, Topic)
        .join(Project, col(Project.id) == col(ProjectEvent.project_id))
        .join(ProjectTechnology, col(ProjectTechnology.project_id) == col(Project.id))
        .join(Technology, col(Technology.id) == col(ProjectTechnology.technology_id))
        .join(Topic, col(Topic.id) == col(Technology.topic_id))
        .where(Technology.registry_status == RegistryStatus.OnRadar.value)
        .where(ProjectEvent.at >= start)
        .where(ProjectEvent.at <= end)
        .where(_not_archived())
        .order_by(col(ProjectEvent.at))
    ).all()
    definitions = Definitions(session)
    grouped: dict[uuid.UUID, dict[str, Any]] = {}
    for event, project, tech, topic in rows:
        activity = _activity_of(event, project, definitions)
        if activity is None:
            continue
        item = grouped.setdefault(
            tech.id,
            {
                "technology_id": tech.id,
                "topic_slug": topic.slug,
                "name": topic.canonical_name,
                "ring": tech.current_ring,
                "activity": [],
            },
        )
        item["activity"].append(activity)
    return {
        "cycle_id": cycle.id,
        "period": {
            "start": cycle.start_date.isoformat(),
            "end": cycle.end_date.isoformat() if cycle.end_date else None,
        },
        "items": sorted(grouped.values(), key=lambda i: i["name"].lower()),
    }


_ACTIVITY_VERBS = {
    "started": "started",
    "phase_changed": "changed phase",
    "stopped": "stopped",
    "completed": "completed",
}


def project_activity_markdown(session: Session, cycle: Cycle) -> str:
    """Return the ``## Project activity`` section of the delta document."""
    data = project_activity(session, cycle)
    lines = ["", "---", "", "## Project activity", ""]
    if not data["items"]:
        lines.extend(["*No project activity for technologies on the radar in this cycle.*", ""])
        return "\n".join(lines)
    for item in data["items"]:
        lines.extend([f"### {item['name']}", ""])
        for act in item["activity"]:
            text = f"- **{act['project_identifier']}** {act['project_title']}: "
            text += _ACTIVITY_VERBS[act["kind"]]
            if act["kind"] == "phase_changed" and act["phase_after_label"]:
                before = act["phase_before_label"] or "an earlier phase"
                text += f" from {before} to {act['phase_after_label']}"
            text += f" ({act['at'].strftime('%Y-%m-%d')})"
            if act["lesson_learned"]:
                text += f". Lesson learned: {act['lesson_learned']}"
            lines.append(text)
        lines.append("")
    return "\n".join(lines)


def _is_late(definitions: Definitions, project: Project) -> bool:
    definition = definitions.of(project)
    count = len(definition.phases)
    return count >= 2 and svc.phase_index(definition, project.phase_key) * 2 >= count


def radar_mismatches(session: Session) -> list[dict[str, Any]]:
    """Return advisory ring and project mismatches; nothing is changed."""
    definitions = Definitions(session)
    technologies = {
        tech.id: (tech, topic)
        for tech, topic in session.exec(
            select(Technology, Topic).join(Topic, col(Topic.id) == col(Technology.topic_id))
        ).all()
    }
    projects_by_tech: dict[uuid.UUID, list[Project]] = defaultdict(list)
    for link, project in _linked(session):
        projects_by_tech[link.technology_id].append(project)

    def make(key: str, tech: Technology, topic: Topic, projects: list[Project]) -> dict[str, Any]:
        return {
            "technology_id": tech.id,
            "topic_slug": topic.slug,
            "name": topic.canonical_name,
            "ring": tech.current_ring,
            "registry_status": tech.registry_status,
            "reason_key": key,
            "reason": REASONS[key],
            "projects": [
                {
                    "identifier": p.identifier,
                    "title": p.title,
                    "phase_label": svc.phase_label(definitions.of(p), p.phase_key),
                    "status": p.status,
                }
                for p in sorted(projects, key=lambda p: p.identifier)
            ],
        }

    items: list[dict[str, Any]] = []
    for tech_id, projects in projects_by_tech.items():
        tech, topic = technologies[tech_id]
        active = [p for p in projects if p.status in ACTIVE_STATUSES]
        on_radar = tech.registry_status == RegistryStatus.OnRadar.value
        if on_radar and not active and all(p.status == "stopped" for p in projects):
            items.append(make("all_projects_stopped", tech, topic, projects))
        if tech.registry_status in (RegistryStatus.Backlog.value, RegistryStatus.Archive.value):
            if active:
                items.append(make("inactive_with_active_projects", tech, topic, active))
        elif tech.current_ring == Ring.Monitor.value:
            late = [
                p
                for p in projects
                if p.status == ProjectStatus.Active.value and _is_late(definitions, p)
            ]
            if late:
                items.append(make("monitor_with_late_project", tech, topic, late))
    for tech_id, (tech, topic) in technologies.items():
        if tech.current_ring == Ring.Invest.value and not any(
            p.status in ACTIVE_STATUSES for p in projects_by_tech.get(tech_id, [])
        ):
            items.append(make("invest_without_active_project", tech, topic, []))
    items.sort(key=lambda i: (i["name"].lower(), i["reason_key"]))
    return items


def initiative_projects(
    session: Session, initiative_ids: list[uuid.UUID], user: User | None
) -> dict[uuid.UUID, dict[str, str]]:
    """Return per initiative the first linked, non-archived project; empty without funnel access."""
    if not initiative_ids or not svc.funnel_viewer(session, user):
        return {}
    rows = session.exec(
        select(ProjectInitiative, Project)
        .join(Project, col(Project.id) == col(ProjectInitiative.project_id))
        .where(col(ProjectInitiative.initiative_id).in_(initiative_ids))
        .where(_not_archived())
        .order_by(col(ProjectInitiative.created_at))
    ).all()
    out: dict[uuid.UUID, dict[str, str]] = {}
    for link, project in rows:
        out.setdefault(
            link.initiative_id, {"identifier": project.identifier, "title": project.title}
        )
    return out


def list_project_initiatives(session: Session, project: Project) -> list[dict[str, Any]]:
    """Return the initiatives linked to a project, oldest link first."""
    rows = session.exec(
        select(ProjectInitiative, Initiative, Technology, Topic)
        .join(Initiative, col(Initiative.id) == col(ProjectInitiative.initiative_id))
        .join(Technology, col(Technology.id) == col(Initiative.technology_id))
        .join(Topic, col(Topic.id) == col(Technology.topic_id))
        .where(ProjectInitiative.project_id == project.id)
        .order_by(col(ProjectInitiative.created_at))
    ).all()
    return [
        {
            "initiative_id": initiative.id,
            "title": initiative.title,
            "description": initiative.description,
            "status": initiative.status,
            "technology_id": initiative.technology_id,
            "technology_name": topic.canonical_name,
            "linked_at": svc.aware(link.created_at),
            "linked_by_name": link.created_by_name,
        }
        for link, initiative, _tech, topic in rows
    ]


def link_initiative(
    session: Session, project: Project, actor: User, initiative_id: uuid.UUID
) -> None:
    """Link an existing initiative to a project (project editors)."""
    svc.require_editor(session, project, actor)
    initiative = session.get(Initiative, initiative_id)
    if initiative is None:
        raise ProjectNotFoundError("Initiative not found")
    existing = session.exec(
        select(ProjectInitiative)
        .where(ProjectInitiative.project_id == project.id)
        .where(ProjectInitiative.initiative_id == initiative_id)
    ).first()
    if existing is not None:
        raise ProjectConflictError("This initiative is already linked to the project")
    _add_link(session, project, actor, initiative)
    session.commit()


def _add_link(session: Session, project: Project, actor: User, initiative: Initiative) -> None:
    actor_id, actor_name = actor_snapshot(actor)
    session.add(
        ProjectInitiative(
            project_id=project.id,
            initiative_id=initiative.id,
            created_by_id=actor_id,
            created_by_name=actor_name,
        )
    )
    svc.add_event(
        session,
        project,
        actor,
        "initiative_linked",
        f"Linked initiative {initiative.title}",
        {"initiative_id": str(initiative.id)},
    )


def unlink_initiative(
    session: Session, project: Project, actor: User, initiative_id: uuid.UUID
) -> None:
    """Remove the link between an initiative and a project (project editors)."""
    svc.require_editor(session, project, actor)
    row = session.exec(
        select(ProjectInitiative)
        .where(ProjectInitiative.project_id == project.id)
        .where(ProjectInitiative.initiative_id == initiative_id)
    ).first()
    if row is None:
        raise ProjectNotFoundError("Initiative is not linked to this project")
    initiative = session.get(Initiative, initiative_id)
    session.delete(row)
    svc.add_event(
        session,
        project,
        actor,
        "initiative_unlinked",
        f"Unlinked initiative {initiative.title if initiative else initiative_id}",
        {"initiative_id": str(initiative_id)},
    )
    session.commit()


@dataclass(frozen=True, slots=True)
class ConvertInput:
    """Optional overrides when converting an initiative into a project."""

    method_key: str | None = None
    track_key: str | None = None
    relevance: str | None = None
    title: str | None = None


def convert_initiative(
    session: Session, actor: User, initiative_id: uuid.UUID, data: ConvertInput
) -> Project:
    """Create a project from an initiative and link the two; the initiative stays as it is.

    Raises
    ------
    ProjectNotFoundError
        When the initiative does not exist.
    ProjectConflictError
        When it is already linked to a project.
    """
    if not svc.is_writer(actor):
        raise svc.ProjectForbiddenError("Only writers and admins can create projects")
    initiative = session.get(Initiative, initiative_id)
    if initiative is None:
        raise ProjectNotFoundError("Initiative not found")
    if session.exec(
        select(ProjectInitiative).where(ProjectInitiative.initiative_id == initiative_id)
    ).first():
        raise ProjectConflictError("This initiative has already been converted to a project")
    description = initiative.description.strip()
    relevance = (data.relevance or description or initiative.title).strip()[:500]
    title = (data.title or initiative.title).strip()[:200]
    project = svc.create_project(
        session,
        actor,
        svc.ProjectInput(
            title=title,
            summary=description[:2000],
            method_key=data.method_key,
            track_key=data.track_key,
            technologies=(TechnologyInput(initiative.technology_id, relevance),),
        ),
        commit=False,
    )
    _add_link(session, project, actor, initiative)
    session.commit()
    session.refresh(project)
    return project


def _slug(session: Session, name: str) -> str:
    base = _SLUG_RE.sub("-", name.lower()).strip("-") or "topic"
    candidate, counter = base, 1
    while session.exec(select(Topic).where(Topic.slug == candidate)).first() is not None:
        candidate = f"{base}-{counter}"
        counter += 1
    return candidate


def nominate_technology(
    session: Session,
    project: Project,
    actor: User,
    *,
    name: str,
    summary: str,
    relevance: str,
) -> Technology:
    """Create a Backlog technology on behalf of a project and link the project to it.

    The topic starts as not for external publication, so public callers do not
    see it until a curator publishes it. The ``Added`` movement event only says
    it came from a project; the project's own activity names the technology.

    Raises
    ------
    ProjectConflictError
        When an alias already matches the name, or the project has five links.
    ProjectInputError
        For an empty name or relevance line.
    """
    svc.require_editor(session, project, actor)
    clean = name.strip()
    if not clean:
        raise ProjectInputError("A name is required")
    if not relevance.strip():
        raise ProjectInputError("A line on relevance is required")
    existing = find_exact_alias_match(session, clean)
    if existing is not None:
        raise ProjectConflictError(
            f"'{existing.canonical_name}' is already in the registry; link that topic instead"
        )
    actor_id, _ = actor_snapshot(actor)
    topic = Topic(
        canonical_name=clean, slug=_slug(session, clean), not_for_external_publication=True
    )
    session.add(topic)
    session.flush()
    session.add(
        Alias(
            topic_id=topic.id,
            alias_name=clean,
            alias_name_normalised=normalize_alias(clean),
        )
    )
    tech = Technology(
        topic_id=topic.id, registry_status=RegistryStatus.Backlog.value, created_by_id=actor_id
    )
    session.add(tech)
    session.flush()
    text = summary.strip()
    factsheet = Factsheet(
        technology_id=tech.id,
        version=1,
        summary=text[:120],
        description=text,
        author_id=actor_id,
        last_updated=date.today(),
    )
    session.add(factsheet)
    session.flush()
    tech.current_factsheet_id = factsheet.id
    session.add(tech)
    record_event(
        session,
        tech.id,
        EventType.Added,
        None,
        RegistryStatus.Backlog.value,
        NOMINATED_RATIONALE,
    )
    svc.add_event(
        session,
        project,
        actor,
        "technology_nominated",
        f"Nominated new technology {clean}",
        {"technology_id": str(tech.id), "name": clean},
    )
    svc.link_technology(session, project, actor, TechnologyInput(tech.id, relevance))
    return tech
