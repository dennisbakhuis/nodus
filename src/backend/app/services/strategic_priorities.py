"""Strategic priorities: the admin-kept list and the links from projects to it.

Admins manage the list. A priority in use cannot be deleted; it is archived
instead, which keeps its links but refuses new ones. Project editors link and
unlink their project, each change writing a project event.
"""

import re
import uuid
from collections import defaultdict
from collections.abc import Mapping, Sequence
from typing import Any

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.models.project import Project
from app.models.strategic_priority import ProjectStrategicPriority, StrategicPriority
from app.models.user import User
from app.services.projects import (
    ProjectConflictError,
    ProjectForbiddenError,
    ProjectInputError,
    ProjectNotFoundError,
    add_event,
    is_admin,
    require_editor,
)
from app.time_utils import now_utc

MAX_NAME = 120
MAX_DESCRIPTION = 2000
MAX_CONTRIBUTION = 500
_SLUG_RE = re.compile(r"[^a-z0-9]+")


def _require_admin(actor: User | None) -> None:
    if not is_admin(actor):
        raise ProjectForbiddenError("Only admins can manage strategic priorities")


def _order(row: StrategicPriority) -> tuple[int, str]:
    return row.sort_order, row.name.lower()


def _clean_name(name: str) -> str:
    value = name.strip()
    if not value:
        raise ProjectInputError("A name is required")
    if len(value) > MAX_NAME:
        raise ProjectInputError(f"The name is longer than {MAX_NAME} characters")
    return value


def _name_taken(session: Session, name: str, own_id: uuid.UUID | None = None) -> bool:
    rows = session.exec(
        select(StrategicPriority).where(func.lower(StrategicPriority.name) == name.lower())
    ).all()
    return any(row.id != own_id for row in rows)


def _unique_key(session: Session, name: str) -> str:
    base = _SLUG_RE.sub("-", name.lower()).strip("-")[:60] or "priority"
    candidate, counter = base, 2
    while session.exec(
        select(StrategicPriority.id).where(StrategicPriority.key == candidate)
    ).first():
        candidate = f"{base}-{counter}"
        counter += 1
    return candidate


def get_priority(session: Session, priority_id: uuid.UUID) -> StrategicPriority:
    """Return the priority with ``priority_id``.

    Raises
    ------
    ProjectNotFoundError
        When there is none.
    """
    row = session.get(StrategicPriority, priority_id)
    if row is None:
        raise ProjectNotFoundError("Strategic priority not found")
    return row


def project_counts(session: Session) -> dict[uuid.UUID, int]:
    """Return the number of non-archived projects linked to each priority."""
    rows = session.exec(
        select(ProjectStrategicPriority.priority_id, func.count())
        .join(Project, col(Project.id) == col(ProjectStrategicPriority.project_id))
        .where(col(Project.archived_at).is_(None))
        .group_by(col(ProjectStrategicPriority.priority_id))
    ).all()
    return dict(rows)


def priority_dict(row: StrategicPriority, project_count: int) -> dict[str, Any]:
    """Return a priority as the API shows it."""
    return {
        "id": row.id,
        "key": row.key,
        "name": row.name,
        "description": row.description,
        "sort_order": row.sort_order,
        "archived": row.archived_at is not None,
        "project_count": project_count,
    }


def list_priorities(session: Session, *, include_archived: bool = False) -> list[dict[str, Any]]:
    """Return the priorities ordered by sort order, then name."""
    stmt = select(StrategicPriority)
    if not include_archived:
        stmt = stmt.where(col(StrategicPriority.archived_at).is_(None))
    counts = project_counts(session)
    return [
        priority_dict(row, counts.get(row.id, 0))
        for row in sorted(session.exec(stmt).all(), key=_order)
    ]


def one_dict(session: Session, row: StrategicPriority) -> dict[str, Any]:
    """Return one priority with its project count."""
    return priority_dict(row, project_counts(session).get(row.id, 0))


def create_priority(
    session: Session, actor: User | None, *, name: str, description: str | None = None
) -> StrategicPriority:
    """Add a priority at the end of the list (admins).

    Raises
    ------
    ProjectForbiddenError
        The caller is not an admin.
    ProjectConflictError
        Another priority has the same name.
    """
    _require_admin(actor)
    clean = _clean_name(name)
    if _name_taken(session, clean):
        raise ProjectConflictError(f"A strategic priority named '{clean}' already exists")
    last = session.exec(select(func.max(StrategicPriority.sort_order))).one()
    row = StrategicPriority(
        key=_unique_key(session, clean),
        name=clean,
        description=(description or "").strip()[:MAX_DESCRIPTION],
        sort_order=(last if last is not None else -1) + 1,
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def update_priority(
    session: Session, actor: User | None, row: StrategicPriority, changes: Mapping[str, Any]
) -> StrategicPriority:
    """Change the name, description, sort order or archived state (admins).

    The key stays as it was created, so links and backups keep matching.

    Raises
    ------
    ProjectForbiddenError
        The caller is not an admin.
    ProjectConflictError
        The new name belongs to another priority.
    """
    _require_admin(actor)
    if changes.get("name") is not None:
        clean = _clean_name(changes["name"])
        if _name_taken(session, clean, row.id):
            raise ProjectConflictError(f"A strategic priority named '{clean}' already exists")
        row.name = clean
    if "description" in changes:
        row.description = (changes["description"] or "").strip()[:MAX_DESCRIPTION]
    if changes.get("sort_order") is not None:
        row.sort_order = int(changes["sort_order"])
    if changes.get("archived") is not None:
        if changes["archived"] and row.archived_at is None:
            row.archived_at = now_utc()
        elif not changes["archived"]:
            row.archived_at = None
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def delete_priority(session: Session, actor: User | None, row: StrategicPriority) -> None:
    """Delete a priority no project links to (admins).

    Raises
    ------
    ProjectConflictError
        Projects link to it; archive it instead.
    """
    _require_admin(actor)
    linked = session.exec(
        select(ProjectStrategicPriority.id).where(ProjectStrategicPriority.priority_id == row.id)
    ).first()
    if linked is not None:
        raise ProjectConflictError("Projects are linked to this priority; archive it instead")
    session.delete(row)
    session.commit()


def _contribution(text: str | None) -> str:
    value = (text or "").strip()
    if len(value) > MAX_CONTRIBUTION:
        raise ProjectInputError(f"The contribution is longer than {MAX_CONTRIBUTION} characters")
    return value


def _link(
    session: Session, project: Project, priority_id: uuid.UUID
) -> ProjectStrategicPriority | None:
    return session.exec(
        select(ProjectStrategicPriority)
        .where(ProjectStrategicPriority.project_id == project.id)
        .where(ProjectStrategicPriority.priority_id == priority_id)
    ).first()


def link_project(
    session: Session,
    project: Project,
    actor: User,
    priority_id: uuid.UUID,
    contribution: str | None,
) -> ProjectStrategicPriority:
    """Link the project to a priority, or change the contribution line of the link.

    Raises
    ------
    ProjectNotFoundError
        Unknown priority.
    ProjectInputError
        The priority is archived, or the contribution is too long.
    """
    require_editor(session, project, actor)
    priority = get_priority(session, priority_id)
    if priority.archived_at is not None:
        raise ProjectInputError(f"Strategic priority '{priority.name}' is archived")
    text = _contribution(contribution)
    row = _link(session, project, priority.id)
    if row is None:
        row = ProjectStrategicPriority(
            project_id=project.id, priority_id=priority.id, contribution=text
        )
        kind, summary = "priority_linked", f"Linked to strategic priority {priority.name}"
    elif row.contribution != text:
        row.contribution = text
        kind, summary = "priority_updated", f"Updated contribution to {priority.name}"
    else:
        return row
    session.add(row)
    add_event(
        session,
        project,
        actor,
        kind,
        summary,
        {"priority_id": str(priority.id), "contribution": text},
    )
    session.commit()
    return row


def unlink_project(session: Session, project: Project, actor: User, priority_id: uuid.UUID) -> None:
    """Remove the project's link to a priority.

    Raises
    ------
    ProjectNotFoundError
        The project does not link to that priority.
    """
    require_editor(session, project, actor)
    row = _link(session, project, priority_id)
    if row is None:
        raise ProjectNotFoundError("The project is not linked to this strategic priority")
    priority = session.get(StrategicPriority, priority_id)
    session.delete(row)
    add_event(
        session,
        project,
        actor,
        "priority_unlinked",
        f"Unlinked strategic priority {priority.name if priority else ''}".strip(),
        {"priority_id": str(priority_id)},
    )
    session.commit()


def links_of(
    session: Session, project_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, list[tuple[ProjectStrategicPriority, StrategicPriority]]]:
    """Return each project's priority links with their priority, in list order."""
    if not project_ids:
        return {}
    rows = session.exec(
        select(ProjectStrategicPriority, StrategicPriority)
        .join(
            StrategicPriority,
            col(StrategicPriority.id) == col(ProjectStrategicPriority.priority_id),
        )
        .where(col(ProjectStrategicPriority.project_id).in_(list(project_ids)))
    ).all()
    result: dict[uuid.UUID, list[tuple[ProjectStrategicPriority, StrategicPriority]]] = defaultdict(
        list
    )
    for link, priority in sorted(rows, key=lambda r: _order(r[1])):
        result[link.project_id].append((link, priority))
    return dict(result)


def detail_entries(session: Session, project: Project) -> list[dict[str, Any]]:
    """Return the ``strategic_priorities`` value of the project detail."""
    return [
        {
            "id": priority.id,
            "key": priority.key,
            "name": priority.name,
            "contribution": link.contribution,
            "archived": priority.archived_at is not None,
        }
        for link, priority in links_of(session, [project.id]).get(project.id, [])
    ]
