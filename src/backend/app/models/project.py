"""Innovation projects: the project record, its links, decisions, actions and activity.

A project runs on one method version (pinned) and sits in exactly one phase.
Everything the method defines (field values, step progress, chosen paths) is
stored as JSON text keyed by the method's keys; everything filtered or sorted
on is a real indexed column. "Who did it" columns are nullable user foreign
keys paired with a name snapshot, because auth mode ``disabled`` has no user
row and accounts can be removed. Edit rights live in ``record_grant`` with
record type ``"project"``.
"""

import enum
import uuid
from datetime import UTC, date, datetime
from typing import ClassVar

from sqlalchemy import Index, Text, UniqueConstraint, text
from sqlmodel import Field, SQLModel

PROJECT_RECORD_TYPE = "project"


def _now() -> datetime:
    return datetime.now(UTC)


class ProjectStatus(enum.StrEnum):
    """Stored status of a project."""

    Planned = "planned"
    Active = "active"
    OnHold = "on_hold"
    Stopped = "stopped"
    Completed = "completed"


class ActionKind(enum.StrEnum):
    """Kind of a project action."""

    Condition = "condition"
    FollowUp = "follow_up"
    Barrier = "barrier"


class ActionStatus(enum.StrEnum):
    """Status of a project action."""

    Open = "open"
    Done = "done"
    Dropped = "dropped"


class RelationKind(enum.StrEnum):
    """Kind of a relation between two projects."""

    Related = "related"
    Paired = "paired"
    DependsOn = "depends_on"
    FollowsFrom = "follows_from"


class AttemptStatus(enum.StrEnum):
    """Life cycle of a checkpoint attempt."""

    Draft = "draft"
    Open = "open"
    Decided = "decided"
    Withdrawn = "withdrawn"


class AttemptKind(enum.StrEnum):
    """Whether an attempt belongs to a checkpoint or records a phase advanced without one."""

    Checkpoint = "checkpoint"
    Advance = "advance"


class ProjectCounter(SQLModel, table=True):
    """Next free number per identifier prefix (``INN`` gives ``INN-0001``, ``INN-0002``, ...)."""

    __tablename__: ClassVar[str] = "project_counter"

    prefix: str = Field(primary_key=True)
    next_value: int = Field(default=1)


class Project(SQLModel, table=True):
    """One item moving through a method."""

    __tablename__: ClassVar[str] = "project"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    identifier: str = Field(unique=True, index=True)
    title: str = Field(index=True)
    summary: str = Field(default="", sa_type=Text)
    ask: str = Field(default="", sa_type=Text)
    method_id: uuid.UUID = Field(foreign_key="method.id", index=True)
    method_version_id: uuid.UUID = Field(foreign_key="method_version.id", index=True)
    track_key: str | None = Field(default=None, index=True)
    paths: str = Field(default="{}", sa_type=Text)
    phase_key: str = Field(index=True)
    phase_entered_at: datetime = Field(default_factory=_now)
    status: str = Field(default=ProjectStatus.Active.value, index=True)
    status_reason: str | None = Field(default=None, sa_type=Text)
    end_state_key: str | None = Field(default=None)
    division: str | None = Field(default=None, index=True)
    business_owner_person_id: uuid.UUID | None = Field(
        default=None, foreign_key="person.id", index=True, ondelete="SET NULL"
    )
    business_owner_name: str | None = Field(default=None)
    maintainer_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", index=True, ondelete="SET NULL"
    )
    maintainer_name: str | None = Field(default=None)
    last_reviewed_at: datetime | None = Field(default=None, index=True)
    next_decision_date: date | None = Field(default=None, index=True)
    field_values: str = Field(default="{}", sa_type=Text)
    progress: str = Field(default="{}", sa_type=Text)
    stop_reason: str | None = Field(default=None, sa_type=Text)
    lesson_learned: str | None = Field(default=None, sa_type=Text)
    created_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    created_by_name: str | None = Field(default=None)
    created_at: datetime = Field(default_factory=_now, index=True)
    updated_at: datetime = Field(default_factory=_now, index=True)
    archived_at: datetime | None = Field(default=None, index=True)


class ProjectRoleAssignment(SQLModel, table=True):
    """A person or account filling one of the method's roles on a project."""

    __tablename__: ClassVar[str] = "project_role_assignment"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    project_id: uuid.UUID = Field(foreign_key="project.id", index=True, ondelete="CASCADE")
    role_key: str
    person_id: uuid.UUID | None = Field(
        default=None, foreign_key="person.id", index=True, ondelete="SET NULL"
    )
    user_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", index=True, ondelete="SET NULL"
    )
    name: str
    created_at: datetime = Field(default_factory=_now)


class ProjectTechnology(SQLModel, table=True):
    """Link from a project to a radar technology, with a line on why it is relevant."""

    __tablename__: ClassVar[str] = "project_technology"
    __table_args__ = (
        UniqueConstraint("project_id", "technology_id", name="uq_project_technology"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    project_id: uuid.UUID = Field(foreign_key="project.id", index=True, ondelete="CASCADE")
    technology_id: uuid.UUID = Field(foreign_key="technology.id", index=True, ondelete="CASCADE")
    relevance: str
    created_at: datetime = Field(default_factory=_now)
    created_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    created_by_name: str | None = Field(default=None)


class ProjectLink(SQLModel, table=True):
    """A record kept elsewhere, by reference (http or https only)."""

    __tablename__: ClassVar[str] = "project_link"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    project_id: uuid.UUID = Field(foreign_key="project.id", index=True, ondelete="CASCADE")
    label: str
    url: str
    kind: str = Field(default="link")
    created_at: datetime = Field(default_factory=_now)
    created_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    created_by_name: str | None = Field(default=None)


class ProjectRelation(SQLModel, table=True):
    """A directed relation between two projects."""

    __tablename__: ClassVar[str] = "project_relation"
    __table_args__ = (
        UniqueConstraint("from_project_id", "to_project_id", "kind", name="uq_project_relation"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    from_project_id: uuid.UUID = Field(foreign_key="project.id", index=True, ondelete="CASCADE")
    to_project_id: uuid.UUID = Field(foreign_key="project.id", index=True, ondelete="CASCADE")
    kind: str
    note: str | None = Field(default=None)
    created_at: datetime = Field(default_factory=_now)
    created_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    created_by_name: str | None = Field(default=None)


class CheckpointAttempt(SQLModel, table=True):
    """One attempt at a checkpoint, and the decision taken on it.

    Decisions are never edited or deleted through the API; a correction is a
    new attempt whose ``supersedes_id`` points at the one it replaces. JSON
    snapshots (questions, answers, evidence, paths) are stored as text.
    ``session_id`` refers to a decision session; it carries no foreign key
    because the column predates that table. The partial unique index allows
    one open attempt per checkpoint per project.
    """

    __tablename__: ClassVar[str] = "checkpoint_attempt"
    __table_args__ = (
        Index("ix_checkpoint_attempt_project_checkpoint", "project_id", "checkpoint_key"),
        Index(
            "ux_checkpoint_attempt_one_open",
            "project_id",
            "checkpoint_key",
            text("(CASE WHEN status = 'open' THEN status END)"),
            unique=True,
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    project_id: uuid.UUID = Field(foreign_key="project.id", index=True, ondelete="CASCADE")
    kind: str = Field(default=AttemptKind.Checkpoint.value)
    checkpoint_key: str | None = Field(default=None)
    method_version_id: uuid.UUID = Field(foreign_key="method_version.id", index=True)
    attempt_no: int = Field(default=1)
    status: str = Field(default=AttemptStatus.Draft.value, index=True)
    questions_snapshot: str | None = Field(default=None, sa_type=Text)
    answers: str | None = Field(default=None, sa_type=Text)
    recommendation: str | None = Field(default=None, sa_type=Text)
    evidence: str | None = Field(default=None, sa_type=Text)
    target_date: date | None = Field(default=None)
    submitted_at: datetime | None = Field(default=None)
    submitted_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    submitted_by_name: str | None = Field(default=None)
    due_at: datetime | None = Field(default=None, index=True)
    paused_at: datetime | None = Field(default=None)
    result: str | None = Field(default=None)
    outcome_key: str | None = Field(default=None)
    effect: str | None = Field(default=None)
    checkpoint_label: str | None = Field(default=None)
    outcome_label: str | None = Field(default=None)
    authority_key: str | None = Field(default=None)
    authority_label: str | None = Field(default=None)
    decision_date: date | None = Field(default=None)
    decided_at: datetime | None = Field(default=None, index=True)
    decided_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    decided_by_name: str | None = Field(default=None)
    on_behalf: str | None = Field(default=None)
    rationale: str | None = Field(default=None, sa_type=Text)
    vote_for: int | None = Field(default=None)
    vote_against: int | None = Field(default=None)
    veto: bool = Field(default=False)
    admin_override: bool = Field(default=False)
    supersedes_id: uuid.UUID | None = Field(
        default=None, foreign_key="checkpoint_attempt.id", index=True, ondelete="SET NULL"
    )
    session_id: uuid.UUID | None = Field(default=None, index=True)
    phase_before: str | None = Field(default=None)
    phase_before_label: str | None = Field(default=None)
    phase_after: str | None = Field(default=None)
    phase_after_label: str | None = Field(default=None)
    status_after: str | None = Field(default=None)
    paths_after: str | None = Field(default=None, sa_type=Text)
    created_at: datetime = Field(default_factory=_now)


class ProjectAction(SQLModel, table=True):
    """A condition, follow-up or barrier with an owner and a due date."""

    __tablename__: ClassVar[str] = "project_action"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    project_id: uuid.UUID = Field(foreign_key="project.id", index=True, ondelete="CASCADE")
    kind: str
    text: str = Field(sa_type=Text)
    owner_name: str | None = Field(default=None)
    owner_user_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", index=True, ondelete="SET NULL"
    )
    due_date: date | None = Field(default=None, index=True)
    status: str = Field(default=ActionStatus.Open.value, index=True)
    source_attempt_id: uuid.UUID | None = Field(
        default=None, foreign_key="checkpoint_attempt.id", index=True, ondelete="SET NULL"
    )
    created_at: datetime = Field(default_factory=_now)
    created_by_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="SET NULL"
    )
    created_by_name: str | None = Field(default=None)
    closed_at: datetime | None = Field(default=None)
    closed_by_id: uuid.UUID | None = Field(default=None, foreign_key="user.id", ondelete="SET NULL")
    closed_by_name: str | None = Field(default=None)
    close_note: str | None = Field(default=None, sa_type=Text)


class ProjectEvent(SQLModel, table=True):
    """Append-only activity record of a project."""

    __tablename__: ClassVar[str] = "project_event"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    project_id: uuid.UUID = Field(foreign_key="project.id", index=True, ondelete="CASCADE")
    at: datetime = Field(default_factory=_now, index=True)
    actor_id: uuid.UUID | None = Field(default=None, foreign_key="user.id", ondelete="SET NULL")
    actor_name: str | None = Field(default=None)
    kind: str = Field(index=True)
    summary: str
    detail: str = Field(default="{}", sa_type=Text)
