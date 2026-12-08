"""Adding a second stream: a new project on another track, paired with an existing one.

The new project follows the rules of a normal create (published method
version, first phase, the caller as owner) and copies summary, division and
business owner from the source. A project has at most one paired partner.
"""

from typing import Any

from sqlalchemy import or_
from sqlmodel import Session, col, select

from app.models.method import Method, MethodVersion
from app.models.project import Project, ProjectRelation, RelationKind
from app.models.user import User
from app.schemas.method import Track
from app.services.grants import actor_snapshot
from app.services.methods import published_of, stored_definition
from app.services.projects import (
    ProjectConflictError,
    ProjectForbiddenError,
    ProjectInput,
    add_event,
    can_edit,
    create_project,
    is_writer,
    require_editor,
)

MAX_TITLE = 200


def has_pair(session: Session, project: Project) -> bool:
    """Whether the project already has a ``paired`` relation, in either direction."""
    return (
        session.exec(
            select(ProjectRelation.id)
            .where(ProjectRelation.kind == RelationKind.Paired.value)
            .where(
                or_(
                    col(ProjectRelation.from_project_id) == project.id,
                    col(ProjectRelation.to_project_id) == project.id,
                )
            )
        ).first()
        is not None
    )


def _usable_version(method: Method | None, version: MethodVersion | None) -> bool:
    return method is not None and method.archived_at is None and version is not None


def other_tracks(project: Project, version: MethodVersion | None) -> list[Track]:
    """Return the tracks of the published version other than the project's own."""
    if version is None:
        return []
    return [t for t in stored_definition(version).tracks if t.key != project.track_key]


def pair_options(
    session: Session,
    project: Project,
    user: User | None,
    method: Method | None,
    version: MethodVersion | None,
) -> list[dict[str, Any]]:
    """Return the tracks the caller may add a second stream on; empty when not allowed."""
    if (
        not is_writer(user)
        or project.archived_at is not None
        or not can_edit(session, project, user)
        or not _usable_version(method, version)
        or has_pair(session, project)
    ):
        return []
    return [{"key": t.key, "label": t.label} for t in other_tracks(project, version)]


def add_pair(
    session: Session,
    project: Project,
    actor: User,
    *,
    track_key: str,
    title: str | None = None,
) -> Project:
    """Create the second stream of ``project`` on ``track_key`` and pair the two.

    Raises
    ------
    ProjectForbiddenError
        The caller may not edit the project or may not create projects.
    ProjectConflictError
        The project is archived or already paired, the method has no
        published version or no other track, or ``track_key`` is the source
        track or unknown.
    """
    require_editor(session, project, actor)
    if not is_writer(actor):
        raise ProjectForbiddenError("Only writers and admins can create projects")
    method = session.get(Method, project.method_id)
    version = published_of(session, method) if method is not None else None
    if method is None or not _usable_version(method, version):
        raise ProjectConflictError("The process has no published version to start a project in")
    tracks = other_tracks(project, version)
    if not tracks:
        raise ProjectConflictError("The process has no other track for a second project")
    track = next((t for t in tracks if t.key == track_key), None)
    if track is None:
        if track_key == project.track_key:
            raise ProjectConflictError(
                "The second track must differ from the track of this project"
            )
        raise ProjectConflictError(f"The process has no track '{track_key}'")
    if has_pair(session, project):
        raise ProjectConflictError("This project already has a paired project")
    chosen = (title or "").strip() or f"{project.title} ({track.label})"
    partner = create_project(
        session,
        actor,
        ProjectInput(
            title=chosen[:MAX_TITLE],
            summary=project.summary,
            method_key=method.key,
            track_key=track.key,
            division=project.division,
            business_owner_person_id=project.business_owner_person_id,
            business_owner_name=project.business_owner_name,
        ),
        commit=False,
    )
    actor_id, actor_name = actor_snapshot(actor)
    session.add(
        ProjectRelation(
            from_project_id=project.id,
            to_project_id=partner.id,
            kind=RelationKind.Paired.value,
            note=f"Second track: {track.label}",
            created_by_id=actor_id,
            created_by_name=actor_name,
        )
    )
    add_event(
        session,
        project,
        actor,
        "pair_added",
        f"Added {partner.identifier} as the second track ({track.label})",
        {"to": partner.identifier, "kind": RelationKind.Paired.value, "track": track.key},
    )
    add_event(
        session,
        partner,
        actor,
        "paired_from",
        f"Started as the second track of {project.identifier}",
        {"from": project.identifier, "kind": RelationKind.Paired.value, "track": track.key},
    )
    session.commit()
    session.refresh(partner)
    return partner
