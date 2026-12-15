"""Funnel API for proposals: triage, the proposer's drafts and their validation.

Same access gate as :mod:`app.routers.funnel`. Proposals someone may not see
(another person's draft, or any other person's proposal for a reader) give 404.
"""

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, Field

from app.db import SessionDep
from app.models.decision import ProjectProposal
from app.routers.funnel import FunnelUser, service_errors
from app.services import proposals as svc
from app.services.proposals import UNSET, AcceptInput, ProposalInput

router = APIRouter(prefix="/funnel/proposals", tags=["funnel"])

Json = dict[str, Any]
StatusLiteral = Literal["draft", "submitted", "accepted", "declined", "withdrawn"]


class TriageBody(BaseModel):
    """Intake answers to evaluate."""

    method_key: str | None = Field(default=None, max_length=64)
    answers: dict[str, bool | None] = Field(default_factory=dict, max_length=50)


class _ProposalFields(BaseModel):
    """Fields every proposal body shares, apart from the title."""

    method_key: str | None = Field(default=None, max_length=64)
    summary: str | None = Field(default=None, max_length=2000)
    division: str | None = Field(default=None, max_length=120)
    business_owner_person_id: uuid.UUID | None = None
    business_owner_name: str | None = Field(default=None, max_length=200)
    suggested_track_key: str | None = Field(default=None, max_length=64)
    intake_answers: dict[str, bool | None] | None = Field(default=None, max_length=50)
    technology_id: uuid.UUID | None = None
    relevance: str | None = Field(default=None, max_length=500)


class ProposalPatch(_ProposalFields):
    """Fields of a proposal; omitted fields stay as they are."""

    title: str | None = Field(default=None, min_length=1, max_length=200)


class ProposalEdit(ProposalPatch):
    """Changes to a draft or submitted proposal; ``justification`` applies once submitted."""

    justification: str | None = Field(default=None, max_length=2000)


class ProposalBody(_ProposalFields):
    """A new proposal; a title is required."""

    title: str = Field(min_length=1, max_length=200)


class ResubmitBody(ProposalPatch):
    """Changes for the resubmission of a declined proposal."""

    justification: str | None = Field(default=None, max_length=2000)
    draft: bool = False


class SubmitBody(BaseModel):
    """Why a proposal is submitted despite a "stop" triage result."""

    justification: str | None = Field(default=None, max_length=2000)


class WithdrawBody(BaseModel):
    """An optional reason to withdraw."""

    reason: str | None = Field(default=None, max_length=2000)


class AcceptBody(BaseModel):
    """What to create; omitted fields follow the triage result."""

    kind: Literal["proceed", "track", "paired"] | None = None
    method_key: str | None = Field(default=None, max_length=64)
    track_key: str | None = Field(default=None, max_length=64)
    tracks: list[str] | None = Field(default=None, max_length=2)
    override_reason: str | None = Field(default=None, max_length=2000)
    seen_updated_at: datetime | None = None


class DeclineBody(BaseModel):
    """Why a proposal is declined."""

    reason: str = Field(min_length=1, max_length=2000)


_FIELDS = (
    "method_key",
    "title",
    "summary",
    "division",
    "business_owner_person_id",
    "business_owner_name",
    "suggested_track_key",
    "intake_answers",
    "technology_id",
    "relevance",
)


def _input(payload: ProposalPatch | ProposalBody) -> ProposalInput:
    given = payload.model_fields_set
    values = {key: getattr(payload, key) if key in given else UNSET for key in _FIELDS}
    return ProposalInput(**values)


def _proposal(session: SessionDep, proposal_id: uuid.UUID, user: FunnelUser) -> ProjectProposal:
    with service_errors(session):
        return svc.get_proposal(session, proposal_id, user)


@router.get("/intake")
def intake(session: SessionDep, user: FunnelUser) -> Json:
    """Return the published methods with their tracks, intake questions and intake settings."""
    return {"methods": svc.intake_methods(session, user)}


@router.post("/triage")
def triage(payload: TriageBody, session: SessionDep, _user: FunnelUser) -> Json:
    """Evaluate intake answers against a method's published intake; nothing is stored."""
    with service_errors(session):
        method = svc.pick_method(session, payload.method_key)
        return svc.triage(session, method, payload.answers)


@router.get("")
def list_proposals(
    session: SessionDep,
    user: FunnelUser,
    status_: Annotated[list[StatusLiteral] | None, Query(alias="status")] = None,
    mine: bool = False,
    q: str | None = Query(default=None, max_length=200),
) -> Json:
    """Return the proposals the caller may see, newest first."""
    rows = svc.visible_proposals(session, user, statuses=status_ or (), mine=mine, q=q)
    return {"items": svc.proposal_dicts(session, rows, user), "total": len(rows)}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_proposal(payload: ProposalBody, session: SessionDep, user: FunnelUser) -> Json:
    """Create a draft proposal (any funnel reader)."""
    with service_errors(session):
        row = svc.create(session, user, _input(payload))
    return svc.proposal_dict(session, row, user)


@router.get("/{proposal_id}")
def get_proposal(proposal_id: uuid.UUID, session: SessionDep, user: FunnelUser) -> Json:
    """Return one proposal the caller may see."""
    return svc.proposal_dict(session, _proposal(session, proposal_id, user), user)


@router.patch("/{proposal_id}")
def update_proposal(
    proposal_id: uuid.UUID, payload: ProposalEdit, session: SessionDep, user: FunnelUser
) -> Json:
    """Edit the caller's own draft or submitted proposal."""
    row = _proposal(session, proposal_id, user)
    justification = payload.justification if "justification" in payload.model_fields_set else UNSET
    with service_errors(session):
        svc.update(session, row, user, _input(payload), justification=justification)
    return svc.proposal_dict(session, row, user)


@router.delete("/{proposal_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_proposal(proposal_id: uuid.UUID, session: SessionDep, user: FunnelUser) -> None:
    """Delete the caller's own draft, submitted or withdrawn proposal."""
    row = _proposal(session, proposal_id, user)
    with service_errors(session):
        svc.delete(session, row, user)


@router.post("/{proposal_id}/submit")
def submit_proposal(
    proposal_id: uuid.UUID,
    session: SessionDep,
    user: FunnelUser,
    payload: SubmitBody | None = None,
) -> Json:
    """Submit the caller's draft; with direct intake this starts its project(s)."""
    row = _proposal(session, proposal_id, user)
    with service_errors(session):
        svc.submit(session, row, user, payload.justification if payload else None)
    return svc.proposal_dict(session, row, user)


@router.post("/{proposal_id}/withdraw")
def withdraw_proposal(
    proposal_id: uuid.UUID,
    session: SessionDep,
    user: FunnelUser,
    payload: WithdrawBody | None = None,
) -> Json:
    """Withdraw the caller's draft or submitted proposal."""
    row = _proposal(session, proposal_id, user)
    with service_errors(session):
        svc.withdraw(session, row, user, payload.reason if payload else None)
    return svc.proposal_dict(session, row, user)


@router.post("/{proposal_id}/resubmit", status_code=status.HTTP_201_CREATED)
def resubmit_proposal(
    proposal_id: uuid.UUID,
    session: SessionDep,
    user: FunnelUser,
    payload: ResubmitBody | None = None,
) -> Json:
    """Start a new proposal from a declined one, submitted unless ``draft`` is true."""
    row = _proposal(session, proposal_id, user)
    body = payload or ResubmitBody()
    with service_errors(session):
        fresh = svc.resubmit(
            session,
            row,
            user,
            _input(body),
            justification=body.justification,
            as_draft=body.draft,
        )
    return svc.proposal_dict(session, fresh, user)


@router.post("/{proposal_id}/accept")
def accept_proposal(
    proposal_id: uuid.UUID,
    session: SessionDep,
    user: FunnelUser,
    payload: AcceptBody | None = None,
) -> Json:
    """Accept a submitted proposal and create its project(s) (writers and admins)."""
    row = _proposal(session, proposal_id, user)
    body = payload or AcceptBody()
    with service_errors(session):
        svc.accept(
            session,
            row,
            user,
            AcceptInput(
                kind=body.kind,
                method_key=body.method_key,
                track_key=body.track_key if "track_key" in body.model_fields_set else UNSET,
                tracks=body.tracks,
                override_reason=body.override_reason,
                seen_updated_at=body.seen_updated_at,
            ),
        )
    return svc.proposal_dict(session, row, user)


@router.post("/{proposal_id}/decline")
def decline_proposal(
    proposal_id: uuid.UUID, payload: DeclineBody, session: SessionDep, user: FunnelUser
) -> Json:
    """Decline a submitted proposal with a reason (writers and admins)."""
    row = _proposal(session, proposal_id, user)
    with service_errors(session):
        svc.decline(session, row, user, payload.reason)
    return svc.proposal_dict(session, row, user)
