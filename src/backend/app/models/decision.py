"""Proposals, decision sessions and per-authority reviews of checkpoint attempts.

A proposal is a project idea a funnel reader registers; a writer or admin
accepts it (creating the project) or declines it. A checkpoint review is one
authority's result on one attempt; an attempt with several authorities closes
when one does not pass or all have recorded. A decision session groups the
attempts a team decides in one meeting. JSON (intake answers, triage results,
session item order) is stored as text; "who did it" columns are nullable user
keys with a name snapshot.
"""

import enum
import uuid
from datetime import UTC, date, datetime
from typing import ClassVar

from sqlalchemy import Text, UniqueConstraint
from sqlmodel import Field, SQLModel


def _now() -> datetime:
    return datetime.now(UTC)


class ProposalStatus(enum.StrEnum):
    """Life cycle of a proposal."""

    Draft = "draft"
    Submitted = "submitted"
    Accepted = "accepted"
    Declined = "declined"
    Withdrawn = "withdrawn"


class ReviewStatus(enum.StrEnum):
    """Result of one authority on one attempt."""

    Pending = "pending"
    Passed = "passed"
    NotPassed = "not_passed"
    MoreInfo = "more_info"


class ProjectProposal(SQLModel, table=True):
    """A proposed project, validated by a writer or admin before it exists."""

    __tablename__: ClassVar[str] = "project_proposal"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    status: str = Field(default=ProposalStatus.Draft.value, index=True)
    method_id: uuid.UUID = Field(foreign_key="method.id", index=True, ondelete="CASCADE")
    title: str
    summary: str = Field(default="", sa_type=Text)
    division: str | None = Field(default=None)
    business_owner_person_id: uuid.UUID | None = Field(
        default=None, foreign_key="person.id", ondelete="SET NULL"
    )
    business_owner_name: str | None = Field(default=None)
    suggested_track_key: str | None = Field(default=None)
    intake_answers: str = Field(default="{}", sa_type=Text)
    computed_result: str | None = Field(default=None, sa_type=Text)
    justification: str | None = Field(default=None, sa_type=Text)
    final_result: str | None = Field(default=None, sa_type=Text)
    override_reason: str | None = Field(default=None, sa_type=Text)
    proposer_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", index=True, ondelete="SET NULL"
    )
    proposer_name: str | None = Field(default=None)
    technology_id: uuid.UUID | None = Field(
        default=None, foreign_key="technology.id", index=True, ondelete="SET NULL"
    )
    relevance: str | None = Field(default=None)
    submitted_at: datetime | None = Field(default=None, index=True)
    edited_at: datetime | None = Field(default=None)
    decided_at: datetime | None = Field(default=None)
    decided_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    decided_by_name: str | None = Field(default=None)
    decline_reason: str | None = Field(default=None, sa_type=Text)
    withdraw_reason: str | None = Field(default=None, sa_type=Text)
    project_id: uuid.UUID | None = Field(
        default=None, foreign_key="project.id", index=True, ondelete="SET NULL"
    )
    second_project_id: uuid.UUID | None = Field(
        default=None, foreign_key="project.id", ondelete="SET NULL"
    )
    previous_id: uuid.UUID | None = Field(
        default=None, foreign_key="project_proposal.id", index=True, ondelete="SET NULL"
    )
    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime = Field(default_factory=_now, index=True)


class DecisionSession(SQLModel, table=True):
    """A meeting in which a team decides a list of open attempts in order."""

    __tablename__: ClassVar[str] = "decision_session"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    title: str
    held_on: date = Field(index=True)
    team_id: uuid.UUID | None = Field(
        default=None, foreign_key="team.id", index=True, ondelete="SET NULL"
    )
    team_name: str | None = Field(default=None)
    notes: str | None = Field(default=None, sa_type=Text)
    items: str = Field(default="[]", sa_type=Text)
    created_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    created_by_name: str | None = Field(default=None)
    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime = Field(default_factory=_now)
    closed_at: datetime | None = Field(default=None, index=True)


class CheckpointReview(SQLModel, table=True):
    """One authority's result on one checkpoint attempt."""

    __tablename__: ClassVar[str] = "checkpoint_review"
    __table_args__ = (UniqueConstraint("attempt_id", "authority_key", name="uq_checkpoint_review"),)

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    attempt_id: uuid.UUID = Field(
        foreign_key="checkpoint_attempt.id", index=True, ondelete="CASCADE"
    )
    project_id: uuid.UUID = Field(foreign_key="project.id", index=True, ondelete="CASCADE")
    authority_key: str
    authority_label: str | None = Field(default=None)
    status: str = Field(default=ReviewStatus.Pending.value, index=True)
    outcome_key: str | None = Field(default=None)
    outcome_label: str | None = Field(default=None)
    effect: str | None = Field(default=None)
    decision_date: date | None = Field(default=None)
    decided_at: datetime | None = Field(default=None)
    decided_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    decided_by_name: str | None = Field(default=None)
    rationale: str | None = Field(default=None, sa_type=Text)
    on_behalf: str | None = Field(default=None)
    admin_override: bool = Field(default=False)
    vote_for: int | None = Field(default=None)
    vote_against: int | None = Field(default=None)
    veto: bool = Field(default=False)
    stop_reason: str | None = Field(default=None, sa_type=Text)
    lesson_learned: str | None = Field(default=None, sa_type=Text)
    session_id: uuid.UUID | None = Field(
        default=None, foreign_key="decision_session.id", index=True, ondelete="SET NULL"
    )
    created_at: datetime = Field(default_factory=_now)
