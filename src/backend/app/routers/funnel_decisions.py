"""Funnel API for authority decisions: submissions, up for decision, sessions, e-mail text.

Same access gate as :mod:`app.routers.funnel`; who may submit, withdraw and
decide is enforced in :mod:`app.services.project_decisions`.
"""

import uuid
from datetime import date
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.db import SessionDep
from app.models.decision import DecisionSession
from app.models.project import AttemptStatus, CheckpointAttempt, Project
from app.routers.funnel import FunnelUser, project_or_404, service_errors
from app.services import decision_views
from app.services import project_assessments as assessments
from app.services import project_decisions as decisions
from app.services import project_views as views
from app.services.projects import Definitions

router = APIRouter(prefix="/funnel", tags=["funnel"])

Json = dict[str, Any]


class EvidenceBody(BaseModel):
    """A link to evidence for a submission."""

    label: str = Field(min_length=1, max_length=200)
    url: str = Field(min_length=1, max_length=2000)


class SubmitBody(BaseModel):
    """A checkpoint submitted for decision."""

    recommendation: str = Field(min_length=1, max_length=4000)
    evidence: list[EvidenceBody] = Field(default_factory=list, max_length=decisions.MAX_EVIDENCE)
    target_date: date | None = None


class WithdrawBody(BaseModel):
    """Why a submission is withdrawn."""

    reason: str = Field(min_length=1, max_length=2000)


class SessionBody(BaseModel):
    """A new decision session."""

    title: str = Field(min_length=1, max_length=200)
    held_on: date
    team_id: uuid.UUID
    notes: str | None = Field(default=None, max_length=4000)
    attempt_ids: list[uuid.UUID] = Field(default_factory=list, max_length=200)


class SessionPatch(BaseModel):
    """Changes to an open session."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    held_on: date | None = None
    notes: str | None = Field(default=None, max_length=4000)


class SessionItemsBody(BaseModel):
    """The complete ordered list of attempts in a session."""

    attempt_ids: list[uuid.UUID] = Field(max_length=200)


def _attempt(session: SessionDep, attempt_id: uuid.UUID) -> CheckpointAttempt:
    row = session.get(CheckpointAttempt, attempt_id)
    if row is None or row.checkpoint_key is None or row.status == AttemptStatus.Draft.value:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found")
    return row


def _session(session: SessionDep, session_id: uuid.UUID) -> DecisionSession:
    row = session.get(DecisionSession, session_id)
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Decision session not found"
        )
    return row


@router.post(
    "/projects/{identifier}/checkpoints/{checkpoint_key}/submit",
    status_code=status.HTTP_201_CREATED,
)
def submit_checkpoint(
    identifier: str,
    checkpoint_key: str,
    payload: SubmitBody,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Submit a checkpoint for decision by its authority (editors)."""
    project = project_or_404(session, identifier)
    definitions = Definitions(session)
    with service_errors(session):
        decisions.submit(
            session,
            project,
            user,
            definitions,
            checkpoint_key,
            recommendation=payload.recommendation,
            evidence=[decisions.EvidenceLink(e.label, e.url) for e in payload.evidence],
            target_date=payload.target_date,
        )
    return views.project_detail(session, project, user, definitions)


@router.post("/projects/{identifier}/checkpoints/{checkpoint_key}/withdraw")
def withdraw_checkpoint(
    identifier: str,
    checkpoint_key: str,
    payload: WithdrawBody,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Withdraw the open submission of a checkpoint (editors)."""
    project = project_or_404(session, identifier)
    definitions = Definitions(session)
    with service_errors(session):
        decisions.withdraw(session, project, user, definitions, checkpoint_key, payload.reason)
    return views.project_detail(session, project, user, definitions)


@router.get("/attempts/{attempt_id}")
def get_attempt(attempt_id: uuid.UUID, session: SessionDep, user: FunnelUser) -> Json:
    """Return a submission with its frozen evidence, authorities and the caller's rights."""
    assessments.sweep(session)
    attempt = _attempt(session, attempt_id)
    session.refresh(attempt)
    project = session.get(Project, attempt.project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    return views.attempt_views(session, [(attempt, project)], user, Definitions(session))[0]


@router.get("/attempts/{attempt_id}/email")
def attempt_email(attempt_id: uuid.UUID, session: SessionDep, user: FunnelUser) -> Json:
    """Return a ready-made plain-text subject and body for a submission (no addresses)."""
    return decision_views.email_text(session, _attempt(session, attempt_id), user)


@router.get("/up-for-decision")
def up_for_decision(
    session: SessionDep,
    user: FunnelUser,
    scope: Literal["mine", "all"] = "mine",
) -> Json:
    """Return open submissions the caller may decide (``mine``) or all of them (``all``)."""
    items = views.up_for_decision(session, user, scope=scope)
    return {"items": items, "total": len(items)}


@router.post("/sessions", status_code=status.HTTP_201_CREATED)
def create_session(payload: SessionBody, session: SessionDep, user: FunnelUser) -> Json:
    """Create a decision session for a team (members and admins)."""
    with service_errors(session):
        ds = decisions.create_session(
            session,
            user,
            Definitions(session),
            title=payload.title,
            held_on=payload.held_on,
            team_id=payload.team_id,
            notes=payload.notes,
            attempt_ids=payload.attempt_ids,
        )
    return decision_views.session_detail(session, ds, user)


@router.get("/sessions")
def list_sessions(
    session: SessionDep,
    user: FunnelUser,
    team_id: uuid.UUID | None = None,
    open_: bool | None = Query(default=None, alias="open"),
) -> Json:
    """Return decision sessions, newest meeting first."""
    return {"items": decision_views.list_sessions(session, user, team_id=team_id, open_only=open_)}


@router.get("/sessions/{session_id}")
def get_session(session_id: uuid.UUID, session: SessionDep, user: FunnelUser) -> Json:
    """Return a session with its items and their frozen evidence."""
    return decision_views.session_detail(session, _session(session, session_id), user)


@router.patch("/sessions/{session_id}")
def update_session(
    session_id: uuid.UUID, payload: SessionPatch, session: SessionDep, user: FunnelUser
) -> Json:
    """Change the title, date or notes of an open session."""
    ds = _session(session, session_id)
    changes = {key: getattr(payload, key) for key in payload.model_fields_set}
    with service_errors(session):
        decisions.update_session(session, user, ds, changes)
    return decision_views.session_detail(session, ds, user)


@router.put("/sessions/{session_id}/items")
def set_session_items(
    session_id: uuid.UUID, payload: SessionItemsBody, session: SessionDep, user: FunnelUser
) -> Json:
    """Replace the ordered list of submissions in an open session."""
    ds = _session(session, session_id)
    with service_errors(session):
        decisions.set_session_items(session, user, Definitions(session), ds, payload.attempt_ids)
    return decision_views.session_detail(session, ds, user)


@router.post("/sessions/{session_id}/close")
def close_session(session_id: uuid.UUID, session: SessionDep, user: FunnelUser) -> Json:
    """Close a session."""
    ds = _session(session, session_id)
    with service_errors(session):
        decisions.close_session(session, user, ds)
    return decision_views.session_detail(session, ds, user)
