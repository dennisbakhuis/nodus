"""Add project tables: projects, their links, decisions, actions and activity.

``project`` is pinned to a method version and sits in one phase; JSON (paths,
field values, step progress) is stored as text. ``project_counter`` hands out
identifiers per prefix. ``checkpoint_attempt`` holds decisions (append-only
through the API), ``project_event`` the activity. Every table is guarded,
because ``create_all`` may already have built it (see ``app/migrations/README.md``).

Revision ID: 0004_projects
Revises: 0003_methods
Create Date: 2026-12-03 16:02:37.854895
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from app.migrations.helpers import drop_table_if_exists, table_exists

revision: str = "0004_projects"
down_revision: str | Sequence[str] | None = "0003_methods"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create the project tables and their indexes when they do not exist yet."""
    if not table_exists("project_counter"):
        op.create_table(
            "project_counter",
            sa.Column("prefix", sa.String(), nullable=False),
            sa.Column("next_value", sa.Integer(), nullable=False),
            sa.PrimaryKeyConstraint("prefix"),
        )

    if not table_exists("project"):
        op.create_table(
            "project",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("identifier", sa.String(), nullable=False),
            sa.Column("title", sa.String(), nullable=False),
            sa.Column("summary", sa.Text(), nullable=False),
            sa.Column("ask", sa.Text(), nullable=False),
            sa.Column("method_id", sa.Uuid(), nullable=False),
            sa.Column("method_version_id", sa.Uuid(), nullable=False),
            sa.Column("track_key", sa.String(), nullable=True),
            sa.Column("paths", sa.Text(), nullable=False),
            sa.Column("phase_key", sa.String(), nullable=False),
            sa.Column("phase_entered_at", sa.DateTime(), nullable=False),
            sa.Column("status", sa.String(), nullable=False),
            sa.Column("status_reason", sa.Text(), nullable=True),
            sa.Column("end_state_key", sa.String(), nullable=True),
            sa.Column("division", sa.String(), nullable=True),
            sa.Column("business_owner_person_id", sa.Uuid(), nullable=True),
            sa.Column("business_owner_name", sa.String(), nullable=True),
            sa.Column("maintainer_id", sa.Uuid(), nullable=True),
            sa.Column("maintainer_name", sa.String(), nullable=True),
            sa.Column("last_reviewed_at", sa.DateTime(), nullable=True),
            sa.Column("field_values", sa.Text(), nullable=False),
            sa.Column("progress", sa.Text(), nullable=False),
            sa.Column("stop_reason", sa.Text(), nullable=True),
            sa.Column("lesson_learned", sa.Text(), nullable=True),
            sa.Column("created_by_id", sa.Uuid(), nullable=True),
            sa.Column("created_by_name", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("archived_at", sa.DateTime(), nullable=True),
            sa.ForeignKeyConstraint(
                ["business_owner_person_id"], ["person.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(["created_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["maintainer_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(
                ["method_id"],
                ["method.id"],
            ),
            sa.ForeignKeyConstraint(
                ["method_version_id"],
                ["method_version.id"],
            ),
            sa.PrimaryKeyConstraint("id"),
        )
        with op.batch_alter_table("project", schema=None) as batch_op:
            batch_op.create_index(
                batch_op.f("ix_project_archived_at"), ["archived_at"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_project_business_owner_person_id"),
                ["business_owner_person_id"],
                unique=False,
            )
            batch_op.create_index(batch_op.f("ix_project_created_at"), ["created_at"], unique=False)
            batch_op.create_index(batch_op.f("ix_project_division"), ["division"], unique=False)
            batch_op.create_index(batch_op.f("ix_project_identifier"), ["identifier"], unique=True)
            batch_op.create_index(
                batch_op.f("ix_project_last_reviewed_at"), ["last_reviewed_at"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_project_maintainer_id"), ["maintainer_id"], unique=False
            )
            batch_op.create_index(batch_op.f("ix_project_method_id"), ["method_id"], unique=False)
            batch_op.create_index(
                batch_op.f("ix_project_method_version_id"), ["method_version_id"], unique=False
            )
            batch_op.create_index(batch_op.f("ix_project_phase_key"), ["phase_key"], unique=False)
            batch_op.create_index(batch_op.f("ix_project_status"), ["status"], unique=False)
            batch_op.create_index(batch_op.f("ix_project_title"), ["title"], unique=False)
            batch_op.create_index(batch_op.f("ix_project_track_key"), ["track_key"], unique=False)
            batch_op.create_index(batch_op.f("ix_project_updated_at"), ["updated_at"], unique=False)

    if not table_exists("checkpoint_attempt"):
        op.create_table(
            "checkpoint_attempt",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("project_id", sa.Uuid(), nullable=False),
            sa.Column("kind", sa.String(), nullable=False),
            sa.Column("checkpoint_key", sa.String(), nullable=True),
            sa.Column("method_version_id", sa.Uuid(), nullable=False),
            sa.Column("attempt_no", sa.Integer(), nullable=False),
            sa.Column("status", sa.String(), nullable=False),
            sa.Column("questions_snapshot", sa.Text(), nullable=True),
            sa.Column("answers", sa.Text(), nullable=True),
            sa.Column("recommendation", sa.Text(), nullable=True),
            sa.Column("evidence", sa.Text(), nullable=True),
            sa.Column("target_date", sa.Date(), nullable=True),
            sa.Column("submitted_at", sa.DateTime(), nullable=True),
            sa.Column("submitted_by_id", sa.Uuid(), nullable=True),
            sa.Column("submitted_by_name", sa.String(), nullable=True),
            sa.Column("due_at", sa.DateTime(), nullable=True),
            sa.Column("paused_at", sa.DateTime(), nullable=True),
            sa.Column("result", sa.String(), nullable=True),
            sa.Column("outcome_key", sa.String(), nullable=True),
            sa.Column("effect", sa.String(), nullable=True),
            sa.Column("checkpoint_label", sa.String(), nullable=True),
            sa.Column("outcome_label", sa.String(), nullable=True),
            sa.Column("authority_key", sa.String(), nullable=True),
            sa.Column("authority_label", sa.String(), nullable=True),
            sa.Column("decision_date", sa.Date(), nullable=True),
            sa.Column("decided_at", sa.DateTime(), nullable=True),
            sa.Column("decided_by_id", sa.Uuid(), nullable=True),
            sa.Column("decided_by_name", sa.String(), nullable=True),
            sa.Column("on_behalf", sa.String(), nullable=True),
            sa.Column("rationale", sa.Text(), nullable=True),
            sa.Column("vote_for", sa.Integer(), nullable=True),
            sa.Column("vote_against", sa.Integer(), nullable=True),
            sa.Column("veto", sa.Boolean(), nullable=False),
            sa.Column("admin_override", sa.Boolean(), nullable=False),
            sa.Column("supersedes_id", sa.Uuid(), nullable=True),
            sa.Column("session_id", sa.Uuid(), nullable=True),
            sa.Column("phase_before", sa.String(), nullable=True),
            sa.Column("phase_before_label", sa.String(), nullable=True),
            sa.Column("phase_after", sa.String(), nullable=True),
            sa.Column("phase_after_label", sa.String(), nullable=True),
            sa.Column("status_after", sa.String(), nullable=True),
            sa.Column("paths_after", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(["decided_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(
                ["method_version_id"],
                ["method_version.id"],
            ),
            sa.ForeignKeyConstraint(["project_id"], ["project.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["submitted_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(
                ["supersedes_id"], ["checkpoint_attempt.id"], ondelete="SET NULL"
            ),
            sa.PrimaryKeyConstraint("id"),
        )
        with op.batch_alter_table("checkpoint_attempt", schema=None) as batch_op:
            batch_op.create_index(
                batch_op.f("ix_checkpoint_attempt_decided_at"), ["decided_at"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_checkpoint_attempt_due_at"), ["due_at"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_checkpoint_attempt_method_version_id"),
                ["method_version_id"],
                unique=False,
            )
            batch_op.create_index(
                "ix_checkpoint_attempt_project_checkpoint",
                ["project_id", "checkpoint_key"],
                unique=False,
            )
            batch_op.create_index(
                batch_op.f("ix_checkpoint_attempt_project_id"), ["project_id"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_checkpoint_attempt_session_id"), ["session_id"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_checkpoint_attempt_status"), ["status"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_checkpoint_attempt_supersedes_id"), ["supersedes_id"], unique=False
            )

    if not table_exists("project_event"):
        op.create_table(
            "project_event",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("project_id", sa.Uuid(), nullable=False),
            sa.Column("at", sa.DateTime(), nullable=False),
            sa.Column("actor_id", sa.Uuid(), nullable=True),
            sa.Column("actor_name", sa.String(), nullable=True),
            sa.Column("kind", sa.String(), nullable=False),
            sa.Column("summary", sa.String(), nullable=False),
            sa.Column("detail", sa.Text(), nullable=False),
            sa.ForeignKeyConstraint(["actor_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["project_id"], ["project.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        with op.batch_alter_table("project_event", schema=None) as batch_op:
            batch_op.create_index(batch_op.f("ix_project_event_at"), ["at"], unique=False)
            batch_op.create_index(batch_op.f("ix_project_event_kind"), ["kind"], unique=False)
            batch_op.create_index(
                batch_op.f("ix_project_event_project_id"), ["project_id"], unique=False
            )

    if not table_exists("project_link"):
        op.create_table(
            "project_link",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("project_id", sa.Uuid(), nullable=False),
            sa.Column("label", sa.String(), nullable=False),
            sa.Column("url", sa.String(), nullable=False),
            sa.Column("kind", sa.String(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("created_by_id", sa.Uuid(), nullable=True),
            sa.Column("created_by_name", sa.String(), nullable=True),
            sa.ForeignKeyConstraint(["created_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["project_id"], ["project.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        with op.batch_alter_table("project_link", schema=None) as batch_op:
            batch_op.create_index(
                batch_op.f("ix_project_link_project_id"), ["project_id"], unique=False
            )

    if not table_exists("project_relation"):
        op.create_table(
            "project_relation",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("from_project_id", sa.Uuid(), nullable=False),
            sa.Column("to_project_id", sa.Uuid(), nullable=False),
            sa.Column("kind", sa.String(), nullable=False),
            sa.Column("note", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("created_by_id", sa.Uuid(), nullable=True),
            sa.Column("created_by_name", sa.String(), nullable=True),
            sa.ForeignKeyConstraint(["created_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["from_project_id"], ["project.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["to_project_id"], ["project.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "from_project_id", "to_project_id", "kind", name="uq_project_relation"
            ),
        )
        with op.batch_alter_table("project_relation", schema=None) as batch_op:
            batch_op.create_index(
                batch_op.f("ix_project_relation_from_project_id"), ["from_project_id"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_project_relation_to_project_id"), ["to_project_id"], unique=False
            )

    if not table_exists("project_role_assignment"):
        op.create_table(
            "project_role_assignment",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("project_id", sa.Uuid(), nullable=False),
            sa.Column("role_key", sa.String(), nullable=False),
            sa.Column("person_id", sa.Uuid(), nullable=True),
            sa.Column("user_id", sa.Uuid(), nullable=True),
            sa.Column("name", sa.String(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(["person_id"], ["person.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["project_id"], ["project.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["user_id"], ["user.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
        )
        with op.batch_alter_table("project_role_assignment", schema=None) as batch_op:
            batch_op.create_index(
                batch_op.f("ix_project_role_assignment_person_id"), ["person_id"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_project_role_assignment_project_id"), ["project_id"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_project_role_assignment_user_id"), ["user_id"], unique=False
            )

    if not table_exists("project_technology"):
        op.create_table(
            "project_technology",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("project_id", sa.Uuid(), nullable=False),
            sa.Column("technology_id", sa.Uuid(), nullable=False),
            sa.Column("relevance", sa.String(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("created_by_id", sa.Uuid(), nullable=True),
            sa.Column("created_by_name", sa.String(), nullable=True),
            sa.ForeignKeyConstraint(["created_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["project_id"], ["project.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["technology_id"], ["technology.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("project_id", "technology_id", name="uq_project_technology"),
        )
        with op.batch_alter_table("project_technology", schema=None) as batch_op:
            batch_op.create_index(
                batch_op.f("ix_project_technology_project_id"), ["project_id"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_project_technology_technology_id"), ["technology_id"], unique=False
            )

    if not table_exists("project_action"):
        op.create_table(
            "project_action",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("project_id", sa.Uuid(), nullable=False),
            sa.Column("kind", sa.String(), nullable=False),
            sa.Column("text", sa.Text(), nullable=False),
            sa.Column("owner_name", sa.String(), nullable=True),
            sa.Column("owner_user_id", sa.Uuid(), nullable=True),
            sa.Column("due_date", sa.Date(), nullable=True),
            sa.Column("status", sa.String(), nullable=False),
            sa.Column("source_attempt_id", sa.Uuid(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("created_by_id", sa.Uuid(), nullable=True),
            sa.Column("created_by_name", sa.String(), nullable=True),
            sa.Column("closed_at", sa.DateTime(), nullable=True),
            sa.Column("closed_by_id", sa.Uuid(), nullable=True),
            sa.Column("closed_by_name", sa.String(), nullable=True),
            sa.Column("close_note", sa.Text(), nullable=True),
            sa.ForeignKeyConstraint(["closed_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["created_by_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["owner_user_id"], ["user.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["project_id"], ["project.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["source_attempt_id"], ["checkpoint_attempt.id"], ondelete="SET NULL"
            ),
            sa.PrimaryKeyConstraint("id"),
        )
        with op.batch_alter_table("project_action", schema=None) as batch_op:
            batch_op.create_index(
                batch_op.f("ix_project_action_due_date"), ["due_date"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_project_action_owner_user_id"), ["owner_user_id"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_project_action_project_id"), ["project_id"], unique=False
            )
            batch_op.create_index(
                batch_op.f("ix_project_action_source_attempt_id"),
                ["source_attempt_id"],
                unique=False,
            )
            batch_op.create_index(batch_op.f("ix_project_action_status"), ["status"], unique=False)


def downgrade() -> None:
    """Drop the project tables, children first; their indexes go with them."""
    drop_table_if_exists("project_action")
    drop_table_if_exists("project_technology")
    drop_table_if_exists("project_role_assignment")
    drop_table_if_exists("project_relation")
    drop_table_if_exists("project_link")
    drop_table_if_exists("project_event")
    drop_table_if_exists("checkpoint_attempt")
    drop_table_if_exists("project")
    drop_table_if_exists("project_counter")
