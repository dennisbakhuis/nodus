"""Permanent removal of a project, as if it never existed.

Meant for clearing test data before a deployment goes live. Daily use keeps
projects and archives them; see :func:`app.services.projects.archive`.
"""

from typing import Any

from sqlalchemy import delete, or_
from sqlmodel import Session, col, select

from app.models.decision import CheckpointReview, ProjectProposal
from app.models.project import (
    PROJECT_RECORD_TYPE,
    CheckpointAttempt,
    Project,
    ProjectAction,
    ProjectCounter,
    ProjectEvent,
    ProjectLink,
    ProjectRelation,
    ProjectRoleAssignment,
    ProjectTechnology,
)
from app.models.project_initiative import ProjectInitiative
from app.models.record_grant import RecordGrant
from app.models.strategic_priority import ProjectStrategicPriority
from app.models.user import User
from app.services.projects import ProjectForbiddenError, is_admin

_CHILDREN: tuple[Any, ...] = (
    CheckpointReview,
    ProjectAction,
    CheckpointAttempt,
    ProjectRoleAssignment,
    ProjectTechnology,
    ProjectLink,
    ProjectEvent,
    ProjectInitiative,
    ProjectStrategicPriority,
)


def _release_proposals(session: Session, project: Project) -> int:
    """Detach the project from its proposals and drop those left without a project."""
    removed = 0
    rows = session.exec(
        select(ProjectProposal).where(
            or_(
                col(ProjectProposal.project_id) == project.id,
                col(ProjectProposal.second_project_id) == project.id,
            )
        )
    ).all()
    for proposal in rows:
        if proposal.project_id == project.id:
            proposal.project_id = None
        if proposal.second_project_id == project.id:
            proposal.second_project_id = None
        if proposal.project_id is None and proposal.second_project_id is None:
            session.delete(proposal)
            removed += 1
        else:
            session.add(proposal)
    return removed


def _rewind_counter(session: Session, prefix: str) -> None:
    """Set the counter of ``prefix`` to one past the highest number still in use."""
    counter = session.exec(
        select(ProjectCounter).where(ProjectCounter.prefix == prefix).with_for_update()
    ).first()
    if counter is None:
        return
    highest = 0
    identifiers = session.exec(
        select(Project.identifier).where(col(Project.identifier).like(f"{prefix}-%"))
    ).all()
    for identifier in identifiers:
        head, _, tail = identifier.rpartition("-")
        if head == prefix and tail.isdigit():
            highest = max(highest, int(tail))
    counter.next_value = highest + 1
    session.add(counter)


def delete_project(session: Session, project: Project, actor: User) -> dict[str, Any]:
    """Remove a project and everything that belongs to it (admins only).

    Checkpoint attempts and reviews, actions, events, role assignments, edit
    rights and all links go with it. A proposal that led to the project is
    removed too, unless it also led to a paired project that still exists.
    The identifier counter is rewound, so the number is given out again.

    Returns
    -------
    dict
        The identifier and how many proposals were removed.

    Raises
    ------
    ProjectForbiddenError
        When the actor is not an admin.
    """
    if not is_admin(actor):
        raise ProjectForbiddenError("Only admins can delete a project")
    identifier = project.identifier
    prefix = identifier.rpartition("-")[0]
    for model in _CHILDREN:
        session.exec(delete(model).where(col(model.project_id) == project.id))
    session.exec(
        delete(ProjectRelation).where(
            or_(
                col(ProjectRelation.from_project_id) == project.id,
                col(ProjectRelation.to_project_id) == project.id,
            )
        )
    )
    session.exec(
        delete(RecordGrant)
        .where(col(RecordGrant.record_type) == PROJECT_RECORD_TYPE)
        .where(col(RecordGrant.record_id) == str(project.id))
    )
    proposals = _release_proposals(session, project)
    session.flush()
    session.delete(project)
    session.flush()
    if prefix:
        _rewind_counter(session, prefix)
    session.commit()
    return {"identifier": identifier, "proposals_removed": proposals}
