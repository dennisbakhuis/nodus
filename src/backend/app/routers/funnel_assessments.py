"""Funnel API for self-assessments, specialist reviews and the objection window.

Same access gate as :mod:`app.routers.funnel`; who may fill in, submit, reply
and review is enforced in :mod:`app.services.project_assessments`.
"""

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field

from app.db import SessionDep
from app.models.project import AttemptStatus, CheckpointAttempt, Project
from app.routers.funnel import FunnelUser, project_or_404, service_errors
from app.services import project_assessments as assessments
from app.services import project_decisions as decisions
from app.services import project_views as views
from app.services.projects import ActionInput, Definitions

router = APIRouter(prefix="/funnel", tags=["funnel"])

Json = dict[str, Any]
AnswerValue = bool | int | float | str | list[str] | None


class AnswersBody(BaseModel):
    """Answers and notes per questionnaire key, then per question key; merged into the draft."""

    answers: dict[str, dict[str, AnswerValue]] | None = None
    notes: dict[str, dict[str, str | None]] | None = None


class EvidenceBody(BaseModel):
    """A link to evidence for a submission."""

    label: str = Field(min_length=1, max_length=200)
    url: str = Field(min_length=1, max_length=2000)


class AssessmentSubmitBody(BaseModel):
    """Optional recommendation and evidence sent with a self-assessment."""

    recommendation: str | None = Field(default=None, max_length=4000)
    evidence: list[EvidenceBody] = Field(default_factory=list, max_length=decisions.MAX_EVIDENCE)


class ReplyBody(AnswersBody):
    """The team's answer to a reviewer's question, optionally with changed answers."""

    text: str = Field(min_length=1, max_length=4000)


class RiskBody(BaseModel):
    """Why the team continues while the review is open."""

    reason: str = Field(min_length=1, max_length=2000)


class ConditionBody(BaseModel):
    """A condition attached to an approval; becomes an action."""

    text: str = Field(min_length=1, max_length=2000)
    owner_name: str | None = Field(default=None, max_length=200)
    owner_user_id: uuid.UUID | None = None
    due_date: date | None = None


class ReviewBody(BaseModel):
    """One authority's review result."""

    result: Literal["approve", "approve_with_conditions", "reject", "more_info"]
    authority_key: str | None = Field(default=None, max_length=64)
    outcome_key: str | None = Field(default=None, max_length=64)
    rationale: str | None = Field(default=None, max_length=4000)
    conditions: list[ConditionBody] = Field(default_factory=list, max_length=30)
    stop_reason: str | None = Field(default=None, max_length=2000)
    lesson_learned: str | None = Field(default=None, max_length=2000)
    on_behalf: str | None = Field(default=None, max_length=200)


@contextmanager
def _errors(session: SessionDep) -> Iterator[None]:
    """Like the funnel's service errors, with the list of missing answers on a blocked submit."""
    try:
        with service_errors(session):
            yield
    except HTTPException as exc:
        cause = exc.__cause__
        if isinstance(cause, assessments.AssessmentIncompleteError):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail={"message": str(cause), "missing": cause.missing},
            ) from cause
        raise


def _base(identifier: str, checkpoint_key: str) -> str:
    return f"/projects/{identifier}/checkpoints/{checkpoint_key}"


@router.get(_base("{identifier}", "{checkpoint_key}") + "/assessment")
def get_assessment(
    identifier: str, checkpoint_key: str, session: SessionDep, user: FunnelUser
) -> Json:
    """Return the self-assessment with answers and the live evaluation of each answer."""
    project = project_or_404(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        return assessments.assessment_view(session, project, user, definitions, checkpoint_key)


@router.post(
    _base("{identifier}", "{checkpoint_key}") + "/assessment/start",
    status_code=status.HTTP_201_CREATED,
)
def start_assessment(
    identifier: str, checkpoint_key: str, session: SessionDep, user: FunnelUser
) -> Json:
    """Create the draft (questions snapshot, answers prefilled), or return the existing one."""
    project = project_or_404(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        assessments.ensure_draft(session, project, user, definitions, checkpoint_key)
        return assessments.assessment_view(session, project, user, definitions, checkpoint_key)


@router.put(_base("{identifier}", "{checkpoint_key}") + "/assessment")
def save_assessment(
    identifier: str,
    checkpoint_key: str,
    payload: AnswersBody,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Autosave answers and notes on the draft; partial answers are allowed."""
    project = project_or_404(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        assessments.save_answers(
            session, project, user, definitions, checkpoint_key, payload.answers, payload.notes
        )
        return assessments.assessment_view(session, project, user, definitions, checkpoint_key)


@router.delete(_base("{identifier}", "{checkpoint_key}") + "/assessment")
def discard_assessment(
    identifier: str, checkpoint_key: str, session: SessionDep, user: FunnelUser
) -> Json:
    """Discard the draft; returns the form as a new one."""
    project = project_or_404(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        assessments.discard_draft(session, project, user, definitions, checkpoint_key)
        return assessments.assessment_view(session, project, user, definitions, checkpoint_key)


@router.post(
    _base("{identifier}", "{checkpoint_key}") + "/assessment/submit",
    status_code=status.HTTP_201_CREATED,
)
def submit_assessment(
    identifier: str,
    checkpoint_key: str,
    payload: AssessmentSubmitBody,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Submit the self-assessment: it passes, opens a window, or goes to the reviewing teams."""
    project = project_or_404(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        assessments.submit_assessment(
            session,
            project,
            user,
            definitions,
            checkpoint_key,
            recommendation=payload.recommendation,
            evidence=[decisions.EvidenceLink(e.label, e.url) for e in payload.evidence],
        )
    return views.project_detail(session, project, user, definitions)


@router.post(_base("{identifier}", "{checkpoint_key}") + "/assessment/reply")
def reply_assessment(
    identifier: str,
    checkpoint_key: str,
    payload: ReplyBody,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Answer a reviewer's question; changed answers are evaluated again and the clock resumes."""
    project = project_or_404(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        assessments.reply(
            session,
            project,
            user,
            definitions,
            checkpoint_key,
            payload.text,
            payload.answers,
            payload.notes,
        )
    return views.project_detail(session, project, user, definitions)


@router.post(_base("{identifier}", "{checkpoint_key}") + "/continue-at-risk")
def continue_at_risk(
    identifier: str,
    checkpoint_key: str,
    payload: RiskBody,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Record that the team continues at its own risk while an after-step review is open."""
    project = project_or_404(session, identifier)
    definitions = Definitions(session)
    with _errors(session):
        assessments.continue_at_risk(
            session, project, user, definitions, checkpoint_key, payload.reason
        )
    return views.project_detail(session, project, user, definitions)


def _attempt(session: SessionDep, attempt_id: uuid.UUID) -> CheckpointAttempt:
    row = session.get(CheckpointAttempt, attempt_id)
    if row is None or row.checkpoint_key is None or row.status == AttemptStatus.Draft.value:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found")
    return row


@router.post("/attempts/{attempt_id}/reviews", status_code=status.HTTP_201_CREATED)
def record_review(
    attempt_id: uuid.UUID, payload: ReviewBody, session: SessionDep, user: FunnelUser
) -> Json:
    """Record a review: approve, approve with conditions, reject (object) or ask for more."""
    attempt = _attempt(session, attempt_id)
    definitions = Definitions(session)
    with _errors(session):
        assessments.record_review(
            session,
            attempt,
            user,
            definitions,
            assessments.ReviewInput(
                result=payload.result,
                authority_key=payload.authority_key,
                outcome_key=payload.outcome_key,
                rationale=payload.rationale,
                conditions=tuple(
                    ActionInput(
                        text=c.text,
                        kind="condition",
                        owner_name=c.owner_name,
                        owner_user_id=c.owner_user_id,
                        due_date=c.due_date,
                    )
                    for c in payload.conditions
                ),
                stop_reason=payload.stop_reason,
                lesson_learned=payload.lesson_learned,
                on_behalf=payload.on_behalf,
            ),
        )
    project = session.get(Project, attempt.project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    session.refresh(attempt)
    return views.attempt_views(session, [(attempt, project)], user, definitions)[0]


@router.get("/reviews-waiting")
def reviews_waiting(
    session: SessionDep,
    user: FunnelUser,
    scope: Literal["mine", "all"] = "mine",
) -> Json:
    """Return open reviews the caller may record (``mine``) or all of them, by due date."""
    items = views.reviews_waiting(session, user, scope=scope)
    return {"items": items, "total": len(items)}
