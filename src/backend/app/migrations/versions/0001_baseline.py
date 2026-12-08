"""Baseline: the schema as the models defined it in release 0.8.10.

Databases created before Alembic was adopted are stamped at this revision by
``app.db.create_db_and_tables`` instead of running it. Unlike later revisions it
is therefore not idempotent: it only ever runs on an empty database.

Revision ID: 0001_baseline
Revises:
Create Date: 2026-12-03 15:00:35.330247
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001_baseline"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES_IN_CREATE_ORDER = (
    "cycle",
    "party",
    "segment",
    "setting",
    "strategic_innovation_field",
    "topic",
    "user",
    "alias",
    "api_key",
    "auth_session",
    "media_asset",
    "mfa_challenge",
    "person",
    "relation",
    "source",
    "peer_reference",
    "technology",
    "topic_person_link",
    "factsheet",
    "initiative",
    "movement_event",
    "peer_reference_url",
    "assessment",
)

_POSTGRES_ENUM_TYPES = (
    "userrole",
    "relationtype",
    "registrystatus",
    "ring",
    "personlinkrole",
    "tax_credit_candidate",
    "initiative_status",
    "eventtype",
    "score_hml_strategic",
    "score_impact",
    "score_hml_feasibility",
    "time_to_mainstream",
    "score_hml_collaboration",
)


def upgrade() -> None:
    """Create every table, index and constraint of the 0.8.10 schema."""
    op.create_table(
        "cycle",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("snapshot_json", sa.String(), nullable=True),
        sa.Column("color", sa.String(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("name"),
    )
    op.create_index(
        "ux_cycle_one_open",
        "cycle",
        [sa.text("(CASE WHEN end_date IS NULL THEN 0 END)")],
        unique=True,
    )
    op.create_table(
        "party",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("slug", sa.String(), nullable=False),
        sa.Column("url", sa.String(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_party_name"), "party", ["name"], unique=True)
    op.create_index(op.f("ix_party_slug"), "party", ["slug"], unique=True)

    op.create_table(
        "segment",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("slug", sa.String(), nullable=False),
        sa.Column("display_order", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("theme_key", sa.String(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_segment_name"), "segment", ["name"], unique=True)
    op.create_index(op.f("ix_segment_slug"), "segment", ["slug"], unique=True)

    op.create_table(
        "setting",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("key", sa.String(), nullable=False),
        sa.Column("value", sa.String(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_setting_key"), "setting", ["key"], unique=True)

    op.create_table(
        "strategic_innovation_field",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("slug", sa.String(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_strategic_innovation_field_name"),
        "strategic_innovation_field",
        ["name"],
        unique=True,
    )
    op.create_index(
        op.f("ix_strategic_innovation_field_slug"),
        "strategic_innovation_field",
        ["slug"],
        unique=True,
    )

    op.create_table(
        "topic",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("canonical_name", sa.String(), nullable=False),
        sa.Column("slug", sa.String(), nullable=False),
        sa.Column("not_for_external_publication", sa.Boolean(), nullable=False),
        sa.Column("parent_topic_id", sa.Uuid(), nullable=True),
        sa.Column("group_description", sa.String(), nullable=True),
        sa.Column("group_scope", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["parent_topic_id"],
            ["topic.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_topic_canonical_name"), "topic", ["canonical_name"], unique=True)
    op.create_index(op.f("ix_topic_parent_topic_id"), "topic", ["parent_topic_id"], unique=False)
    op.create_index(op.f("ix_topic_slug"), "topic", ["slug"], unique=True)

    op.create_table(
        "user",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("username", sa.String(), nullable=False),
        sa.Column("first_name", sa.String(), nullable=False),
        sa.Column("last_name", sa.String(), nullable=False),
        sa.Column("password_hash", sa.String(), nullable=False),
        sa.Column(
            "role",
            sa.Enum("public_reader", "reader", "writer", "admin", name="userrole"),
            nullable=False,
        ),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("mfa_enabled", sa.Boolean(), nullable=False),
        sa.Column("totp_secret", sa.String(), nullable=True),
        sa.Column("must_change_password", sa.Boolean(), nullable=False),
        sa.Column("entra_oid", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_user_entra_oid"), "user", ["entra_oid"], unique=True)
    op.create_index(op.f("ix_user_username"), "user", ["username"], unique=True)

    op.create_table(
        "alias",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("topic_id", sa.Uuid(), nullable=False),
        sa.Column("party_id", sa.Uuid(), nullable=True),
        sa.Column("alias_name", sa.String(), nullable=False),
        sa.Column("alias_name_normalised", sa.String(), nullable=False),
        sa.Column("source", sa.String(), nullable=True),
        sa.ForeignKeyConstraint(
            ["party_id"],
            ["party.id"],
        ),
        sa.ForeignKeyConstraint(
            ["topic_id"],
            ["topic.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("alias_name_normalised", name="uq_alias_name_normalised"),
    )
    op.create_index(op.f("ix_alias_topic_id"), "alias", ["topic_id"], unique=False)

    op.create_table(
        "api_key",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(), nullable=False),
        sa.Column("token_prefix", sa.String(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("description", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("last_used_at", sa.DateTime(), nullable=True),
        sa.Column("expires_at", sa.DateTime(), nullable=True),
        sa.Column("revoked_at", sa.DateTime(), nullable=True),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["created_by_user_id"],
            ["user.id"],
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["user.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_api_key_token_hash"), "api_key", ["token_hash"], unique=True)
    op.create_index(op.f("ix_api_key_user_id"), "api_key", ["user_id"], unique=False)

    op.create_table(
        "auth_session",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["user.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_auth_session_token_hash"), "auth_session", ["token_hash"], unique=True)
    op.create_index(op.f("ix_auth_session_user_id"), "auth_session", ["user_id"], unique=False)

    op.create_table(
        "media_asset",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("content_type", sa.String(), nullable=False),
        sa.Column("bytes", sa.LargeBinary(), nullable=False),
        sa.Column("width_px", sa.Integer(), nullable=False),
        sa.Column("height_px", sa.Integer(), nullable=False),
        sa.Column("alt_text", sa.String(), nullable=True),
        sa.Column("original_filename", sa.String(), nullable=True),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("uploaded_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["uploaded_by_user_id"],
            ["user.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_media_asset_uploaded_by_user_id"),
        "media_asset",
        ["uploaded_by_user_id"],
        unique=False,
    )

    op.create_table(
        "mfa_challenge",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("challenge_hash", sa.String(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["user.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_mfa_challenge_challenge_hash"), "mfa_challenge", ["challenge_hash"], unique=True
    )
    op.create_index(op.f("ix_mfa_challenge_user_id"), "mfa_challenge", ["user_id"], unique=False)

    op.create_table(
        "person",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("full_name", sa.String(), nullable=False),
        sa.Column("email", sa.String(), nullable=True),
        sa.Column("company", sa.String(), nullable=False),
        sa.Column("department", sa.String(), nullable=True),
        sa.Column("role", sa.String(), nullable=True),
        sa.Column("notes", sa.String(), nullable=True),
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["user.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_person_user_id"), "person", ["user_id"], unique=True)
    op.create_index("uq_person_user_id", "person", ["user_id"], unique=True)

    op.create_table(
        "relation",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("from_topic_id", sa.Uuid(), nullable=False),
        sa.Column("to_topic_id", sa.Uuid(), nullable=False),
        sa.Column(
            "relation_type",
            sa.Enum(
                "drives",
                "driven_by",
                "hinders",
                "hindered_by",
                "relates_to",
                name="relationtype",
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("from_topic_id != to_topic_id", name="ck_relation_no_self_loop"),
        sa.ForeignKeyConstraint(
            ["from_topic_id"],
            ["topic.id"],
        ),
        sa.ForeignKeyConstraint(
            ["to_topic_id"],
            ["topic.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "from_topic_id", "to_topic_id", "relation_type", name="uq_relation_triple"
        ),
    )
    op.create_index(op.f("ix_relation_from_topic_id"), "relation", ["from_topic_id"], unique=False)
    op.create_index(op.f("ix_relation_to_topic_id"), "relation", ["to_topic_id"], unique=False)

    op.create_table(
        "source",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("party_id", sa.Uuid(), nullable=True),
        sa.Column("source_name", sa.String(), nullable=False),
        sa.Column("source_url", sa.String(), nullable=True),
        sa.Column("external_id", sa.String(), nullable=True),
        sa.Column("scraped_at", sa.DateTime(), nullable=True),
        sa.Column("raw_json", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["party_id"],
            ["party.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "peer_reference",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("topic_id", sa.Uuid(), nullable=False),
        sa.Column("party_id", sa.Uuid(), nullable=False),
        sa.Column("source_id", sa.Uuid(), nullable=True),
        sa.Column("peer_title", sa.String(), nullable=False),
        sa.Column("peer_ring_label", sa.String(), nullable=True),
        sa.Column("peer_segment_label", sa.String(), nullable=True),
        sa.Column("peer_time_to_mainstream_label", sa.String(), nullable=True),
        sa.Column("summary", sa.String(), nullable=True),
        sa.Column("notes", sa.String(), nullable=True),
        sa.Column("last_imported_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["party_id"],
            ["party.id"],
        ),
        sa.ForeignKeyConstraint(
            ["source_id"],
            ["source.id"],
        ),
        sa.ForeignKeyConstraint(
            ["topic_id"],
            ["topic.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("topic_id", "party_id", name="uq_peer_reference_topic_party"),
    )
    op.create_index(
        op.f("ix_peer_reference_party_id"), "peer_reference", ["party_id"], unique=False
    )
    op.create_index(
        op.f("ix_peer_reference_topic_id"), "peer_reference", ["topic_id"], unique=False
    )

    op.create_table(
        "technology",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("topic_id", sa.Uuid(), nullable=False),
        sa.Column(
            "registry_status",
            sa.Enum(
                "On Radar",
                "Backlog",
                "Adopted",
                "Archive",
                name="registrystatus",
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("current_segment_id", sa.Uuid(), nullable=True),
        sa.Column(
            "current_ring",
            sa.Enum("Invest", "Pilot", "Explore", "Monitor", name="ring", create_constraint=True),
            nullable=True,
        ),
        sa.Column("current_factsheet_id", sa.UUID(), nullable=True),
        sa.Column("hero_image_id", sa.Uuid(), nullable=True),
        sa.Column("last_assessed_at", sa.DateTime(), nullable=True),
        sa.Column("created_by_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "(registry_status = 'On Radar' AND current_ring IS NOT NULL "
            "AND current_segment_id IS NOT NULL) OR "
            "(registry_status != 'On Radar' AND current_ring IS NULL "
            "AND current_segment_id IS NULL)",
            name="ck_technology_status_ring_segment",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_id"],
            ["user.id"],
        ),
        sa.ForeignKeyConstraint(
            ["current_segment_id"],
            ["segment.id"],
        ),
        sa.ForeignKeyConstraint(
            ["hero_image_id"],
            ["media_asset.id"],
        ),
        sa.ForeignKeyConstraint(
            ["topic_id"],
            ["topic.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_technology_topic_id"), "technology", ["topic_id"], unique=True)

    op.create_table(
        "topic_person_link",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("topic_id", sa.Uuid(), nullable=False),
        sa.Column("person_id", sa.Uuid(), nullable=False),
        sa.Column(
            "link_role",
            sa.Enum(
                "Author",
                "Owner",
                "SubjectMatterExpert",
                "Contact",
                "ProjectLead",
                name="personlinkrole",
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("notes", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["person_id"],
            ["person.id"],
        ),
        sa.ForeignKeyConstraint(
            ["topic_id"],
            ["topic.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("topic_id", "person_id", "link_role", name="uq_topic_person_link"),
    )
    op.create_index(
        op.f("ix_topic_person_link_person_id"), "topic_person_link", ["person_id"], unique=False
    )
    op.create_index(
        op.f("ix_topic_person_link_topic_id"), "topic_person_link", ["topic_id"], unique=False
    )

    op.create_table(
        "factsheet",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("technology_id", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("summary", sa.String(length=120), nullable=False),
        sa.Column("description", sa.String(), nullable=False),
        sa.Column("key_players", sa.String(), nullable=False),
        sa.Column(
            "tax_credit_candidate",
            sa.Enum("Yes", "No", "Potential", name="tax_credit_candidate", create_constraint=True),
            nullable=False,
        ),
        sa.Column("recommended_next_steps", sa.String(), nullable=False),
        sa.Column("current_challenges", sa.String(), nullable=False),
        sa.Column("publication_links", sa.String(), nullable=False),
        sa.Column("strategic_innovation_field_id", sa.Uuid(), nullable=True),
        sa.Column("author_id", sa.Uuid(), nullable=True),
        sa.Column("last_updated", sa.Date(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["author_id"],
            ["user.id"],
        ),
        sa.ForeignKeyConstraint(
            ["strategic_innovation_field_id"],
            ["strategic_innovation_field.id"],
        ),
        sa.ForeignKeyConstraint(
            ["technology_id"],
            ["technology.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("technology_id", "version", name="uq_factsheet_technology_version"),
    )
    op.create_index(op.f("ix_factsheet_author_id"), "factsheet", ["author_id"], unique=False)
    op.create_index(
        op.f("ix_factsheet_technology_id"), "factsheet", ["technology_id"], unique=False
    )

    op.create_table(
        "initiative",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("technology_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("description", sa.String(), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "Idea",
                "Scoping",
                "Pilot",
                "InProduction",
                "Paused",
                "Dropped",
                name="initiative_status",
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("contact_person_id", sa.Uuid(), nullable=True),
        sa.Column("display_order", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["contact_person_id"],
            ["person.id"],
        ),
        sa.ForeignKeyConstraint(
            ["technology_id"],
            ["technology.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_initiative_contact_person_id"), "initiative", ["contact_person_id"], unique=False
    )
    op.create_index(
        op.f("ix_initiative_technology_id"), "initiative", ["technology_id"], unique=False
    )

    op.create_table(
        "movement_event",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("technology_id", sa.Uuid(), nullable=False),
        sa.Column("cycle_id", sa.Uuid(), nullable=True),
        sa.Column("author_id", sa.Uuid(), nullable=True),
        sa.Column(
            "event_type",
            sa.Enum(
                "Added",
                "Promoted",
                "Demoted",
                "Removed",
                "StatusChanged",
                "Reactivated",
                "RingChanged",
                "SegmentChanged",
                "FactsheetEdited",
                name="eventtype",
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("from_value", sa.String(), nullable=True),
        sa.Column("to_value", sa.String(), nullable=True),
        sa.Column("rationale", sa.String(), nullable=False),
        sa.Column("timestamp", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["author_id"],
            ["user.id"],
        ),
        sa.ForeignKeyConstraint(
            ["cycle_id"],
            ["cycle.id"],
        ),
        sa.ForeignKeyConstraint(
            ["technology_id"],
            ["technology.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_movement_event_author_id"), "movement_event", ["author_id"], unique=False
    )
    op.create_index(
        op.f("ix_movement_event_cycle_id"), "movement_event", ["cycle_id"], unique=False
    )
    op.create_index(
        op.f("ix_movement_event_technology_id"), "movement_event", ["technology_id"], unique=False
    )

    op.create_table(
        "peer_reference_url",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("peer_reference_id", sa.Uuid(), nullable=False),
        sa.Column("url", sa.String(), nullable=False),
        sa.Column("label", sa.String(), nullable=True),
        sa.Column("display_order", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["peer_reference_id"],
            ["peer_reference.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("peer_reference_id", "url", name="uq_peer_reference_url"),
    )
    op.create_index(
        op.f("ix_peer_reference_url_peer_reference_id"),
        "peer_reference_url",
        ["peer_reference_id"],
        unique=False,
    )

    op.create_table(
        "assessment",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("factsheet_id", sa.Uuid(), nullable=False),
        sa.Column(
            "strategic_relevance",
            sa.Enum("High", "Medium", "Low", name="score_hml_strategic", create_constraint=True),
            nullable=True,
        ),
        sa.Column("strategic_relevance_notes", sa.String(), nullable=True),
        sa.Column(
            "impact_potential",
            sa.Enum(
                "Transformational",
                "High",
                "Medium",
                "Low",
                name="score_impact",
                create_constraint=True,
            ),
            nullable=True,
        ),
        sa.Column("impact_potential_notes", sa.String(), nullable=True),
        sa.Column(
            "implementation_feasibility",
            sa.Enum("High", "Medium", "Low", name="score_hml_feasibility", create_constraint=True),
            nullable=True,
        ),
        sa.Column("implementation_feasibility_notes", sa.String(), nullable=True),
        sa.Column(
            "time_to_mainstream",
            sa.Enum(
                "0-2 yr",
                "2-5 yr",
                "5-7 yr",
                "7-10 yr",
                name="time_to_mainstream",
                create_constraint=True,
            ),
            nullable=True,
        ),
        sa.Column("time_to_mainstream_notes", sa.String(), nullable=True),
        sa.Column(
            "collaboration_potential",
            sa.Enum(
                "High", "Medium", "Low", name="score_hml_collaboration", create_constraint=True
            ),
            nullable=True,
        ),
        sa.Column("collaboration_potential_notes", sa.String(), nullable=True),
        sa.Column("trl", sa.Integer(), nullable=True),
        sa.Column("trl_notes", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("trl IS NULL OR (trl >= 1 AND trl <= 12)", name="ck_trl_range"),
        sa.ForeignKeyConstraint(
            ["factsheet_id"],
            ["factsheet.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("factsheet_id", name="uq_assessment_factsheet"),
        sa.UniqueConstraint("factsheet_id"),
    )


def downgrade() -> None:
    """Drop every baseline table, and on Postgres the enum types they created."""
    for table_name in reversed(_TABLES_IN_CREATE_ORDER):
        op.drop_table(table_name)
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        for type_name in _POSTGRES_ENUM_TYPES:
            postgresql.ENUM(name=type_name).drop(bind, checkfirst=True)
