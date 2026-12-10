"""Funnel API: innovation projects, their daily loop, my work, the summary and CSV export.

Every route needs an internal account that may view the funnel; admins always
may, also while the funnel is switched off. Public readers and anonymous
callers never receive funnel data. Edit rules are enforced in
:mod:`app.services.projects`; see the contract of each route there.
"""

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field

from app.auth import ReaderDep
from app.db import SessionDep
from app.models.project import Project
from app.models.user import User
from app.services import project_assessments as assessments
from app.services import project_checkpoints as checkpoints
from app.services import project_delete
from app.services import project_views as views
from app.services import projects as svc
from app.services.projects import (
    ActionInput,
    Definitions,
    ProjectConflictError,
    ProjectForbiddenError,
    ProjectInputError,
    ProjectNotFoundError,
    TechnologyInput,
)

router = APIRouter(prefix="/funnel", tags=["funnel"])

Json = dict[str, Any]


def require_funnel_reader(session: SessionDep, user: ReaderDep) -> User:
    """Allow internal accounts that may view the funnel, and admins always; else 403."""
    if svc.funnel_viewer(session, user):
        return user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Funnel access required")


FunnelUser = Annotated[User, Depends(require_funnel_reader)]


_STATUS_OF: tuple[tuple[type[Exception], int], ...] = (
    (ProjectNotFoundError, status.HTTP_404_NOT_FOUND),
    (ProjectForbiddenError, status.HTTP_403_FORBIDDEN),
    (ProjectConflictError, status.HTTP_409_CONFLICT),
    (ProjectInputError, status.HTTP_422_UNPROCESSABLE_CONTENT),
)


@contextmanager
def _errors(session: SessionDep) -> Iterator[None]:
    """Turn service errors into HTTP errors, discarding the failed change."""
    try:
        yield
    except (
        ProjectNotFoundError,
        ProjectForbiddenError,
        ProjectConflictError,
        ProjectInputError,
    ) as exc:
        session.rollback()
        code = next(code for kind, code in _STATUS_OF if isinstance(exc, kind))
        raise HTTPException(status_code=code, detail=str(exc)) from exc


def _project(session: SessionDep, identifier: str) -> Project:
    with _errors(session):
        return svc.get_project(session, identifier)


service_errors = _errors
project_or_404 = _project


def _detail(
    session: SessionDep, project: Project, user: User, warnings: list[str] | None = None
) -> Json:
    return views.project_detail(session, project, user, extra_warnings=warnings or ())


class TechnologyBody(BaseModel):
    """A technology to link, with a line on why it matters to the project."""

    technology_id: uuid.UUID
    relevance: str = Field(min_length=1, max_length=500)


class CreateBody(BaseModel):
    """POST body for a new project."""

    title: str = Field(min_length=1, max_length=200)
    summary: str = Field(default="", max_length=2000)
    ask: str = Field(default="", max_length=2000)
    method_key: str | None = Field(default=None, max_length=64)
    track_key: str | None = Field(default=None, max_length=64)
    division: str | None = Field(default=None, max_length=120)
    business_owner_person_id: uuid.UUID | None = None
    business_owner_name: str | None = Field(default=None, max_length=200)
    maintainer_user_id: uuid.UUID | None = None
    field_values: dict[str, Any] | None = None
    technologies: list[TechnologyBody] = Field(default_factory=list, max_length=5)


class PatchBody(BaseModel):
    """PATCH body; omitted fields stay, null clears where the field is nullable."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    summary: str | None = Field(default=None, max_length=2000)
    ask: str | None = Field(default=None, max_length=2000)
    track_key: str | None = Field(default=None, max_length=64)
    division: str | None = Field(default=None, max_length=120)
    business_owner_person_id: uuid.UUID | None = None
    business_owner_name: str | None = Field(default=None, max_length=200)
    maintainer_user_id: uuid.UUID | None = None
    field_values: dict[str, Any] | None = None
    next_decision_date: date | None = None


class UserBody(BaseModel):
    """A body naming one account."""

    user_id: uuid.UUID


class RoleBody(BaseModel):
    """A person, account or free-text name filling a method role."""

    role_key: str = Field(max_length=64)
    person_id: uuid.UUID | None = None
    user_id: uuid.UUID | None = None
    name: str | None = Field(default=None, max_length=200)


class RelevanceBody(BaseModel):
    """New relevance line of a technology link."""

    relevance: str = Field(min_length=1, max_length=500)


class LinkBody(BaseModel):
    """A link to a record kept elsewhere."""

    label: str = Field(min_length=1, max_length=200)
    url: str = Field(min_length=1, max_length=2000)
    kind: str | None = Field(default=None, max_length=40)


class LinkPatch(BaseModel):
    """Partial update of a link."""

    label: str | None = Field(default=None, min_length=1, max_length=200)
    url: str | None = Field(default=None, min_length=1, max_length=2000)
    kind: str | None = Field(default=None, max_length=40)


class RelationBody(BaseModel):
    """A relation to another project."""

    to_identifier: str = Field(min_length=1, max_length=40)
    kind: Literal["related", "paired", "depends_on", "follows_from"]
    note: str | None = Field(default=None, max_length=500)


ActionKindLiteral = Literal["condition", "follow_up", "barrier"]


class ConditionBody(BaseModel):
    """A condition attached to a decision; becomes an action."""

    text: str = Field(min_length=1, max_length=2000)
    owner_name: str | None = Field(default=None, max_length=200)
    owner_user_id: uuid.UUID | None = None
    due_date: date | None = None


class ActionBody(ConditionBody):
    """A new action."""

    kind: ActionKindLiteral = "follow_up"


class ActionPatch(BaseModel):
    """Partial update of an action; ``status: "open"`` reopens it."""

    kind: ActionKindLiteral | None = None
    text: str | None = Field(default=None, min_length=1, max_length=2000)
    owner_name: str | None = Field(default=None, max_length=200)
    owner_user_id: uuid.UUID | None = None
    due_date: date | None = None
    status: Literal["open"] | None = None


class CloseBody(BaseModel):
    """How an action closes."""

    status: Literal["done", "dropped"]
    note: str | None = Field(default=None, max_length=2000)


class StepBody(BaseModel):
    """Progress on one step: ``done`` toggles the shown state (see ``update_step``)."""

    done: bool | None = None
    deliverables: dict[str, str | None] | None = None


class DecisionBody(BaseModel):
    """A checkpoint outcome to record."""

    outcome_key: str = Field(max_length=64)
    decision_date: date | None = None
    rationale: str | None = Field(default=None, max_length=4000)
    conditions: list[ConditionBody] = Field(default_factory=list, max_length=30)
    stop_reason: str | None = Field(default=None, max_length=2000)
    lesson_learned: str | None = Field(default=None, max_length=2000)
    authority_key: str | None = Field(default=None, max_length=64)
    on_behalf: str | None = Field(default=None, max_length=200)
    supersedes_id: uuid.UUID | None = None
    attempt_id: uuid.UUID | None = None
    follow_ups: list[ConditionBody] = Field(default_factory=list, max_length=30)
    vote_for: int | None = Field(default=None, ge=0, le=10000)
    vote_against: int | None = Field(default=None, ge=0, le=10000)
    veto: bool = False
    session_id: uuid.UUID | None = None
    criteria_ticked: list[str] | None = Field(default=None, max_length=100)


class NoteBody(BaseModel):
    """An optional note."""

    note: str | None = Field(default=None, max_length=2000)


class ReasonBody(BaseModel):
    """A required reason."""

    reason: str = Field(min_length=1, max_length=2000)


class OptionalReasonBody(BaseModel):
    """An optional reason."""

    reason: str | None = Field(default=None, max_length=2000)


class StopBody(BaseModel):
    """Why a project stops and what was learned."""

    reason: str = Field(min_length=1, max_length=2000)
    lesson_learned: str = Field(min_length=1, max_length=2000)
    end_state_key: str | None = Field(default=None, max_length=64)


class PhaseBody(BaseModel):
    """An admin correction of the phase."""

    phase_key: str = Field(max_length=64)
    reason: str = Field(min_length=1, max_length=2000)


def _filters(
    method: str | None = Query(default=None, max_length=64),
    phase: Annotated[list[str] | None, Query()] = None,
    status_: Annotated[list[str] | None, Query(alias="status")] = None,
    track: str | None = Query(default=None, max_length=64),
    division: str | None = Query(default=None, max_length=120),
    technology: uuid.UUID | None = None,
    mine: bool = False,
    owner: uuid.UUID | None = None,
    maintainer: uuid.UUID | None = None,
    stale: bool | None = None,
    q: str | None = Query(default=None, max_length=200),
    include_archived: bool = False,
    sort: str = Query(default="-updated_at", max_length=40),
    priority: Annotated[list[str] | None, Query()] = None,
) -> views.ListFilters:
    return views.ListFilters(
        method=method,
        phases=phase or (),
        statuses=status_ or (),
        track=track,
        division=division,
        technology=technology,
        mine=mine,
        owner=owner,
        maintainer=maintainer,
        stale=stale,
        q=q,
        include_archived=include_archived,
        sort=sort,
        priorities=priority or (),
    )


FiltersDep = Annotated[views.ListFilters, Depends(_filters)]


@router.get("/projects")
def list_projects(
    session: SessionDep,
    user: FunnelUser,
    filters: FiltersDep,
    limit: int = Query(default=200, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
) -> Json:
    """Return the projects matching the filters, sorted and paged."""
    items = views.query_projects(session, user, filters)
    return {"items": items[offset : offset + limit], "total": len(items)}


@router.get("/projects.csv")
def export_projects(session: SessionDep, user: FunnelUser, filters: FiltersDep) -> Response:
    """Download the filtered project list as CSV."""
    document = views.csv_document(views.query_projects(session, user, filters))
    return Response(
        content=document,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="projects.csv"'},
    )


@router.post("/projects", status_code=status.HTTP_201_CREATED)
def create_project(payload: CreateBody, session: SessionDep, user: FunnelUser) -> Json:
    """Create a project in the first phase of a published method (writers and admins)."""
    with _errors(session):
        project = svc.create_project(
            session,
            user,
            svc.ProjectInput(
                title=payload.title,
                summary=payload.summary,
                ask=payload.ask,
                method_key=payload.method_key,
                track_key=payload.track_key,
                division=payload.division,
                business_owner_person_id=payload.business_owner_person_id,
                business_owner_name=payload.business_owner_name,
                maintainer_user_id=payload.maintainer_user_id,
                field_values=payload.field_values,
                technologies=tuple(
                    TechnologyInput(t.technology_id, t.relevance) for t in payload.technologies
                ),
            ),
        )
    return _detail(session, project, user)


@router.get("/projects/{identifier}")
def get_project(identifier: str, session: SessionDep, user: FunnelUser) -> Json:
    """Return everything the project page needs."""
    return _detail(session, _project(session, identifier), user)


@router.patch("/projects/{identifier}")
def patch_project(
    identifier: str, payload: PatchBody, session: SessionDep, user: FunnelUser
) -> Json:
    """Change project fields (editors)."""
    project = _project(session, identifier)
    definitions = Definitions(session)
    changes = {key: getattr(payload, key) for key in payload.model_fields_set}
    with _errors(session):
        svc.update_project(session, project, user, changes, definitions)
    return views.project_detail(session, project, user, definitions)


@router.delete("/projects/{identifier}")
def delete_project(identifier: str, session: SessionDep, user: FunnelUser) -> Json:
    """Remove the project for good, with its history and its proposal (admins)."""
    project = _project(session, identifier)
    with _errors(session):
        return project_delete.delete_project(session, project, user)


@router.get("/projects/{identifier}/events")
def list_events(
    identifier: str,
    session: SessionDep,
    _user: FunnelUser,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> Json:
    """Return a page of the project's activity, newest first."""
    project = _project(session, identifier)
    rows, total = svc.list_events(session, project, limit=limit, offset=offset)
    return {"items": [views.event_dict(row) for row in rows], "total": total}


@router.post("/projects/{identifier}/editors")
def add_editor(identifier: str, payload: UserBody, session: SessionDep, user: FunnelUser) -> Json:
    """Add an editor (owner or admin)."""
    project = _project(session, identifier)
    with _errors(session):
        svc.add_editor(session, project, user, payload.user_id)
    return _detail(session, project, user)


@router.delete("/projects/{identifier}/editors/{user_id}")
def remove_editor(
    identifier: str, user_id: uuid.UUID, session: SessionDep, user: FunnelUser
) -> Json:
    """Remove an editor (owner or admin)."""
    project = _project(session, identifier)
    with _errors(session):
        svc.remove_editor(session, project, user, user_id)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/owner")
def transfer_owner(
    identifier: str, payload: UserBody, session: SessionDep, user: FunnelUser
) -> Json:
    """Transfer ownership; the previous owner stays as editor."""
    project = _project(session, identifier)
    with _errors(session):
        svc.transfer_owner(session, project, user, payload.user_id)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/roles")
def add_role(identifier: str, payload: RoleBody, session: SessionDep, user: FunnelUser) -> Json:
    """Name someone for one of the method's roles."""
    project = _project(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        svc.add_role(
            session,
            project,
            user,
            definitions,
            role_key=payload.role_key,
            person_id=payload.person_id,
            user_id=payload.user_id,
            name=payload.name,
        )
    return views.project_detail(session, project, user, definitions)


@router.put("/projects/{identifier}/roles/{assignment_id}")
def replace_role(
    identifier: str,
    assignment_id: uuid.UUID,
    payload: RoleBody,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Put someone else in a role assignment, keeping its place among the holders."""
    project = _project(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        svc.replace_role(
            session,
            project,
            user,
            definitions,
            assignment_id,
            role_key=payload.role_key,
            person_id=payload.person_id,
            user_id=payload.user_id,
            name=payload.name,
        )
    return views.project_detail(session, project, user, definitions)


@router.delete("/projects/{identifier}/roles/{assignment_id}")
def remove_role(
    identifier: str, assignment_id: uuid.UUID, session: SessionDep, user: FunnelUser
) -> Json:
    """Remove a role assignment."""
    project = _project(session, identifier)
    with _errors(session):
        svc.remove_role(session, project, user, assignment_id)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/technologies")
def link_technology(
    identifier: str, payload: TechnologyBody, session: SessionDep, user: FunnelUser
) -> Json:
    """Link a radar technology with a relevance line (at most five)."""
    project = _project(session, identifier)
    with _errors(session):
        svc.link_technology(
            session, project, user, TechnologyInput(payload.technology_id, payload.relevance)
        )
    return _detail(session, project, user)


@router.patch("/projects/{identifier}/technologies/{link_id}")
def update_technology(
    identifier: str,
    link_id: uuid.UUID,
    payload: RelevanceBody,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Change the relevance line of a technology link."""
    project = _project(session, identifier)
    with _errors(session):
        svc.update_technology(session, project, user, link_id, payload.relevance)
    return _detail(session, project, user)


@router.delete("/projects/{identifier}/technologies/{link_id}")
def unlink_technology(
    identifier: str, link_id: uuid.UUID, session: SessionDep, user: FunnelUser
) -> Json:
    """Remove a technology link."""
    project = _project(session, identifier)
    with _errors(session):
        svc.unlink_technology(session, project, user, link_id)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/links")
def add_link(identifier: str, payload: LinkBody, session: SessionDep, user: FunnelUser) -> Json:
    """Add a link (http or https only)."""
    project = _project(session, identifier)
    with _errors(session):
        svc.add_link(
            session, project, user, label=payload.label, url=payload.url, kind=payload.kind
        )
    return _detail(session, project, user)


@router.patch("/projects/{identifier}/links/{link_id}")
def update_link(
    identifier: str, link_id: uuid.UUID, payload: LinkPatch, session: SessionDep, user: FunnelUser
) -> Json:
    """Change a link."""
    project = _project(session, identifier)
    changes = {key: getattr(payload, key) for key in payload.model_fields_set}
    with _errors(session):
        svc.update_link(session, project, user, link_id, changes)
    return _detail(session, project, user)


@router.delete("/projects/{identifier}/links/{link_id}")
def remove_link(identifier: str, link_id: uuid.UUID, session: SessionDep, user: FunnelUser) -> Json:
    """Remove a link."""
    project = _project(session, identifier)
    with _errors(session):
        svc.remove_link(session, project, user, link_id)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/relations")
def add_relation(
    identifier: str, payload: RelationBody, session: SessionDep, user: FunnelUser
) -> Json:
    """Relate the project to another project."""
    project = _project(session, identifier)
    with _errors(session):
        svc.add_relation(
            session,
            project,
            user,
            to_identifier=payload.to_identifier,
            kind=payload.kind,
            note=payload.note,
        )
    return _detail(session, project, user)


@router.delete("/projects/{identifier}/relations/{relation_id}")
def remove_relation(
    identifier: str, relation_id: uuid.UUID, session: SessionDep, user: FunnelUser
) -> Json:
    """Remove a relation (editors of either project)."""
    project = _project(session, identifier)
    with _errors(session):
        svc.remove_relation(session, project, user, relation_id)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/actions")
def add_action(identifier: str, payload: ActionBody, session: SessionDep, user: FunnelUser) -> Json:
    """Add a condition, follow-up or barrier."""
    project = _project(session, identifier)
    with _errors(session):
        svc.add_action(
            session,
            project,
            user,
            ActionInput(
                text=payload.text,
                kind=payload.kind,
                owner_name=payload.owner_name,
                owner_user_id=payload.owner_user_id,
                due_date=payload.due_date,
            ),
        )
    return _detail(session, project, user)


@router.patch("/projects/{identifier}/actions/{action_id}")
def update_action(
    identifier: str,
    action_id: uuid.UUID,
    payload: ActionPatch,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Edit an action, or reopen it with ``status: "open"``."""
    project = _project(session, identifier)
    changes = {key: getattr(payload, key) for key in payload.model_fields_set}
    with _errors(session):
        svc.update_action(session, project, user, action_id, changes)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/actions/{action_id}/close")
def close_action(
    identifier: str,
    action_id: uuid.UUID,
    payload: CloseBody,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Mark an action done or dropped."""
    project = _project(session, identifier)
    with _errors(session):
        svc.close_action(session, project, user, action_id, payload.status, payload.note)
    return _detail(session, project, user)


@router.put("/projects/{identifier}/steps/{step_key}")
def update_step(
    identifier: str, step_key: str, payload: StepBody, session: SessionDep, user: FunnelUser
) -> Json:
    """Tick a step or fill its deliverables, in any order (warnings, never blocked)."""
    project = _project(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        warnings = svc.update_step(
            session,
            project,
            user,
            definitions,
            step_key,
            done=payload.done,
            deliverables=payload.deliverables,
        )
    return views.project_detail(session, project, user, definitions, warnings)


@router.post(
    "/projects/{identifier}/checkpoints/{checkpoint_key}/decisions",
    status_code=status.HTTP_201_CREATED,
)
def record_decision(
    identifier: str,
    checkpoint_key: str,
    payload: DecisionBody,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Record a checkpoint outcome and apply its effect."""
    project = _project(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        assessments.record(
            session,
            project,
            user,
            definitions,
            checkpoint_key,
            checkpoints.DecisionInput(
                outcome_key=payload.outcome_key,
                decision_date=payload.decision_date,
                rationale=payload.rationale,
                conditions=_action_inputs(payload.conditions, "condition"),
                stop_reason=payload.stop_reason,
                lesson_learned=payload.lesson_learned,
                authority_key=payload.authority_key,
                on_behalf=payload.on_behalf,
                supersedes_id=payload.supersedes_id,
                attempt_id=payload.attempt_id,
                follow_ups=_action_inputs(payload.follow_ups, "follow_up"),
                vote_for=payload.vote_for,
                vote_against=payload.vote_against,
                veto=payload.veto,
                session_id=payload.session_id,
                criteria_ticked=(
                    tuple(payload.criteria_ticked) if payload.criteria_ticked is not None else None
                ),
            ),
        )
    return views.project_detail(session, project, user, definitions)


def _action_inputs(items: list[ConditionBody], kind: str) -> tuple[ActionInput, ...]:
    return tuple(
        ActionInput(
            text=c.text,
            kind=kind,
            owner_name=c.owner_name,
            owner_user_id=c.owner_user_id,
            due_date=c.due_date,
        )
        for c in items
    )


@router.post("/projects/{identifier}/advance")
def advance(
    identifier: str, session: SessionDep, user: FunnelUser, payload: NoteBody | None = None
) -> Json:
    """Advance a phase that has no applicable phase-end checkpoint (editors)."""
    project = _project(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        checkpoints.advance(
            session, project, user, definitions, payload.note if payload is not None else None
        )
    return views.project_detail(session, project, user, definitions)


@router.post("/projects/{identifier}/hold")
def hold(identifier: str, payload: ReasonBody, session: SessionDep, user: FunnelUser) -> Json:
    """Put the project on hold (editors)."""
    project = _project(session, identifier)
    with _errors(session):
        svc.hold(session, project, user, payload.reason)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/resume")
def resume(
    identifier: str, session: SessionDep, user: FunnelUser, payload: NoteBody | None = None
) -> Json:
    """Resume a project on hold (editors)."""
    project = _project(session, identifier)
    with _errors(session):
        svc.resume(session, project, user, payload.note if payload is not None else None)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/stop")
def stop(identifier: str, payload: StopBody, session: SessionDep, user: FunnelUser) -> Json:
    """Stop the project (editors)."""
    project = _project(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        svc.stop(
            session,
            project,
            user,
            definitions,
            reason=payload.reason,
            lesson_learned=payload.lesson_learned,
            end_state_key=payload.end_state_key,
        )
    return views.project_detail(session, project, user, definitions)


@router.post("/projects/{identifier}/reopen")
def reopen(identifier: str, payload: ReasonBody, session: SessionDep, user: FunnelUser) -> Json:
    """Reopen a stopped or completed project (writers and admins)."""
    project = _project(session, identifier)
    with _errors(session):
        svc.reopen(session, project, user, payload.reason)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/phase")
def correct_phase(
    identifier: str, payload: PhaseBody, session: SessionDep, user: FunnelUser
) -> Json:
    """Set the phase directly (admins), with a reason."""
    project = _project(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        svc.correct_phase(
            session, project, user, definitions, phase_key=payload.phase_key, reason=payload.reason
        )
    return views.project_detail(session, project, user, definitions)


@router.post("/projects/{identifier}/review")
def mark_reviewed(identifier: str, session: SessionDep, user: FunnelUser) -> Json:
    """Mark the project as reviewed now (editors)."""
    project = _project(session, identifier)
    with _errors(session):
        svc.mark_reviewed(session, project, user)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/archive")
def archive(
    identifier: str,
    session: SessionDep,
    user: FunnelUser,
    payload: OptionalReasonBody | None = None,
) -> Json:
    """Archive the project (owner or admin)."""
    project = _project(session, identifier)
    with _errors(session):
        svc.archive(session, project, user, payload.reason if payload is not None else None)
    return _detail(session, project, user)


@router.post("/projects/{identifier}/unarchive")
def unarchive(identifier: str, session: SessionDep, user: FunnelUser) -> Json:
    """Bring an archived project back (admins)."""
    project = _project(session, identifier)
    with _errors(session):
        svc.unarchive(session, project, user)
    return _detail(session, project, user)


@router.get("/my-work")
def my_work(session: SessionDep, user: FunnelUser) -> Json:
    """Return the caller's projects, open actions and what needs attention, with counts."""
    return views.my_work(session, user)


@router.get("/summary")
def summary(session: SessionDep, _user: FunnelUser) -> Json:
    """Return project counts per phase and status, per method."""
    return views.summary(session)


@router.get("/technologies/{technology_id}/projects")
def technology_projects(
    technology_id: uuid.UUID, session: SessionDep, user: FunnelUser
) -> list[Json]:
    """Return the projects linked to a technology."""
    return views.linked_projects(session, technology_id, user)


@router.get("/person-options")
def person_options(
    session: SessionDep,
    _user: FunnelUser,
    q: str = Query(default="", max_length=100),
) -> list[Json]:
    """Return up to 20 persons by name, with department only, for business owners and roles."""
    return [
        {
            "person_id": person.id,
            "name": person.full_name,
            "department": person.department,
            "user_id": person.user_id,
        }
        for person in svc.person_options(session, q)
    ]
