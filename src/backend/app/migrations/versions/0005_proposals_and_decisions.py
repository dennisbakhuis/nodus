"""Add proposals, decision sessions and per-authority checkpoint reviews.

``project_proposal`` holds proposed projects and their triage; ``decision_session``
groups the attempts a team decides in one meeting; ``checkpoint_review`` is one
authority's result on one attempt. ``checkpoint_attempt`` gets a partial unique
index that allows one open attempt per checkpoint per project. Every table and
index is guarded, because ``create_all`` may already have built it (see
``app/migrations/README.md``).

Revision ID: 0005_proposals_and_decisions
Revises: 0004_projects
Create Date: 2026-12-03 16:24:48.754913
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from app.migrations.helpers import drop_table_if_exists, index_exists, table_exists

revision: str = "0005_proposals_and_decisions"
down_revision: str | Sequence[str] | None = "0004_projects"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ONE_OPEN_INDEX = "ux_checkpoint_attempt_one_open"


def _indexes(table: str, columns: Sequence[str]) -> None:
    for column in columns:
        op.create_index(op.f(f"ix_{table}_{column}"), table, [column], unique=False)


def upgrade() -> None:
    """Create the new tables, their indexes and the one-open-attempt index."""
    if not table_exists("decision_session"):
        op.create_table(
            "decision_session",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("title", sa.String(), nullable=False),
            sa.Column("held_on", sa.Date(), nullable=False),
            sa.Column("team_id", sa.Uuid(), nullable=True),
            sa.Column("team_name", sa.String(), nullable=True),
            sa.Column("notes", sa.Text(), nullable=True),
            sa.Column("items", sa.Text(), nullable=False),
            sa.Column("created_by_id", sa.Uuid(), nullable=True),
            sa.Column("created_by_name", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("closed_at", sa.DateTime(), nullable=True),
            sa.ForeignKeyConstraint(["created_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["team_id"], ["team.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
        )
        _indexes("decision_session", ["closed_at", "held_on", "team_id"])

    if not table_exists("project_proposal"):
        op.create_table(
            "project_proposal",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("status", sa.String(), nullable=False),
            sa.Column("method_id", sa.Uuid(), nullable=False),
            sa.Column("title", sa.String(), nullable=False),
            sa.Column("summary", sa.Text(), nullable=False),
            sa.Column("division", sa.String(), nullable=True),
            sa.Column("business_owner_person_id", sa.Uuid(), nullable=True),
            sa.Column("business_owner_name", sa.String(), nullable=True),
            sa.Column("suggested_track_key", sa.String(), nullable=True),
            sa.Column("intake_answers", sa.Text(), nullable=False),
            sa.Column("computed_result", sa.Text(), nullable=True),
            sa.Column("justification", sa.Text(), nullable=True),
            sa.Column("final_result", sa.Text(), nullable=True),
            sa.Column("override_reason", sa.Text(), nullable=True),
            sa.Column("proposer_id", sa.Uuid(), nullable=True),
            sa.Column("proposer_name", sa.String(), nullable=True),
            sa.Column("technology_id", sa.Uuid(), nullable=True),
            sa.Column("relevance", sa.String(), nullable=True),
            sa.Column("submitted_at", sa.DateTime(), nullable=True),
            sa.Column("decided_at", sa.DateTime(), nullable=True),
            sa.Column("decided_by_id", sa.Uuid(), nullable=True),
            sa.Column("decided_by_name", sa.String(), nullable=True),
            sa.Column("decline_reason", sa.Text(), nullable=True),
            sa.Column("withdraw_reason", sa.Text(), nullable=True),
            sa.Column("project_id", sa.Uuid(), nullable=True),
            sa.Column("second_project_id", sa.Uuid(), nullable=True),
            sa.Column("previous_id", sa.Uuid(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(
                ["business_owner_person_id"], ["person.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(["decided_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["method_id"], ["method.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["previous_id"], ["project_proposal.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["project_id"], ["project.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["proposer_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["second_project_id"], ["project.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["technology_id"], ["technology.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
        )
        _indexes(
            "project_proposal",
            [
                "method_id",
                "previous_id",
                "project_id",
                "proposer_id",
                "status",
                "submitted_at",
                "technology_id",
                "updated_at",
            ],
        )

    if not table_exists("checkpoint_review"):
        op.create_table(
            "checkpoint_review",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("attempt_id", sa.Uuid(), nullable=False),
            sa.Column("project_id", sa.Uuid(), nullable=False),
            sa.Column("authority_key", sa.String(), nullable=False),
            sa.Column("authority_label", sa.String(), nullable=True),
            sa.Column("status", sa.String(), nullable=False),
            sa.Column("outcome_key", sa.String(), nullable=True),
            sa.Column("outcome_label", sa.String(), nullable=True),
            sa.Column("effect", sa.String(), nullable=True),
            sa.Column("decision_date", sa.Date(), nullable=True),
            sa.Column("decided_at", sa.DateTime(), nullable=True),
            sa.Column("decided_by_id", sa.Uuid(), nullable=True),
            sa.Column("decided_by_name", sa.String(), nullable=True),
            sa.Column("rationale", sa.Text(), nullable=True),
            sa.Column("on_behalf", sa.String(), nullable=True),
            sa.Column("admin_override", sa.Boolean(), nullable=False),
            sa.Column("vote_for", sa.Integer(), nullable=True),
            sa.Column("vote_against", sa.Integer(), nullable=True),
            sa.Column("veto", sa.Boolean(), nullable=False),
            sa.Column("stop_reason", sa.Text(), nullable=True),
            sa.Column("lesson_learned", sa.Text(), nullable=True),
            sa.Column("session_id", sa.Uuid(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(["attempt_id"], ["checkpoint_attempt.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["decided_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["project_id"], ["project.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["session_id"], ["decision_session.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("attempt_id", "authority_key", name="uq_checkpoint_review"),
        )
        _indexes("checkpoint_review", ["attempt_id", "project_id", "session_id", "status"])

    if not index_exists("checkpoint_attempt", ONE_OPEN_INDEX):
        op.create_index(
            ONE_OPEN_INDEX,
            "checkpoint_attempt",
            [
                "project_id",
                "checkpoint_key",
                sa.text("(CASE WHEN status = 'open' THEN status END)"),
            ],
            unique=True,
        )


def downgrade() -> None:
    """Drop the one-open-attempt index and the new tables."""
    if index_exists("checkpoint_attempt", ONE_OPEN_INDEX):
        op.drop_index(ONE_OPEN_INDEX, table_name="checkpoint_attempt")
    drop_table_if_exists("checkpoint_review")
    drop_table_if_exists("project_proposal")
    drop_table_if_exists("decision_session")
