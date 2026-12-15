"""Alembic schema migrations for the Nodus backend.

The package ships inside the ``app`` wheel so start-up, the ``nodus`` CLI and
tests can run migrations without an ``alembic.ini`` on disk. ``alembic.ini`` in
``src/backend`` exists only so developers can call the ``alembic`` command
(``revision --autogenerate``, ``history``, ``check``) from a checkout.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal

import sqlalchemy as sa
from alembic import command
from alembic.autogenerate.api import AutogenContext
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from sqlalchemy import Engine, UniqueConstraint
from sqlalchemy.engine import Connection
from sqlalchemy.types import TypeEngine
from sqlmodel import SQLModel
from sqlmodel.sql.sqltypes import AutoString

MIGRATIONS_DIR = Path(__file__).resolve().parent

BASELINE_REVISION = "0001_baseline"

BASELINE_TABLES: frozenset[str] = frozenset(
    {
        "alias",
        "api_key",
        "assessment",
        "auth_session",
        "cycle",
        "factsheet",
        "initiative",
        "media_asset",
        "mfa_challenge",
        "movement_event",
        "party",
        "peer_reference",
        "peer_reference_url",
        "person",
        "relation",
        "segment",
        "setting",
        "source",
        "strategic_innovation_field",
        "technology",
        "topic",
        "topic_person_link",
        "user",
    }
)

POST_BASELINE_COLUMNS: frozenset[tuple[str, str]] = frozenset(
    {
        ("api_key", "level"),
        ("api_key", "suspended_at"),
        ("api_key", "suspended_reason"),
        ("user", "totp_last_step"),
    }
)
"""Columns that later revisions add to baseline tables; the baseline does not create them."""

UNMANAGED_INDEXES: frozenset[str] = frozenset({"uq_person_user_id"})

UNMANAGED_COLUMNS: frozenset[tuple[str, str]] = frozenset({("technology", "movement")})


def include_object(
    obj: Any, name: str | None, type_: str, reflected: bool, compare_to: Any
) -> bool:
    """Keep schema objects that exist in databases but not on the models out of autogenerate.

    ``uq_person_user_id`` is created by the baseline revision and by
    ``app.db._ensure_person_profiles``; the models declare the equivalent
    ``ix_person_user_id`` instead. ``technology.movement`` is a retired column
    that ``app.db._apply_post_create_migrations`` still adds to older SQLite
    databases; autogenerate must not propose dropping it.
    """
    if type_ == "index" and name in UNMANAGED_INDEXES:
        return False
    if type_ == "column" and reflected:
        return (obj.table.name, name) not in UNMANAGED_COLUMNS
    return True


def _duplicates_another_unique(constraint: UniqueConstraint) -> bool:
    """Whether the table declares a second unique constraint on the same columns."""
    columns = [column.name for column in constraint.columns]
    return any(
        isinstance(other, UniqueConstraint)
        and other is not constraint
        and [column.name for column in other.columns] == columns
        for other in constraint.table.constraints
    )


def _include_object_sqlite(
    obj: Any, name: str | None, type_: str, reflected: bool, compare_to: Any
) -> bool:
    """SQLite variant of :func:`include_object`.

    SQLite reflection folds two unique constraints on the same columns into
    one (``assessment.factsheet_id`` has both ``unique=True`` and
    ``uq_assessment_factsheet``), so the unmatched twin is not a difference.
    """
    if (
        type_ == "unique_constraint"
        and not reflected
        and compare_to is None
        and isinstance(obj, UniqueConstraint)
        and _duplicates_another_unique(obj)
    ):
        return False
    return include_object(obj, name, type_, reflected, compare_to)


def _compare_type_sqlite(
    context: MigrationContext,
    inspected_column: Any,
    metadata_column: Any,
    inspected_type: TypeEngine[Any],
    metadata_type: TypeEngine[Any],
) -> bool | None:
    """Treat ``sa.UUID`` as unchanged on SQLite, which reflects its ``UUID`` DDL as NUMERIC."""
    if isinstance(metadata_type, sa.UUID) and isinstance(inspected_type, sa.NUMERIC):
        return False
    return None


def render_item(type_: str, obj: Any, autogen_context: AutogenContext) -> str | Literal[False]:
    """Render SQLModel's ``AutoString`` as plain ``sa.String`` in generated revisions."""
    if type_ == "type" and isinstance(obj, AutoString):
        return f"sa.String(length={obj.length})" if obj.length else "sa.String()"
    return False


def context_options(dialect_name: str) -> dict[str, Any]:
    """Options shared by ``env.py`` and tests for ``context.configure``/``MigrationContext``.

    Parameters
    ----------
    dialect_name : str
        SQLAlchemy dialect name of the target database, e.g. ``sqlite``.

    Returns
    -------
    dict[str, Any]
        Keyword arguments for ``EnvironmentContext.configure``.
    """
    is_sqlite = dialect_name == "sqlite"
    return {
        "target_metadata": SQLModel.metadata,
        "render_as_batch": is_sqlite,
        "include_object": _include_object_sqlite if is_sqlite else include_object,
        "render_item": render_item,
        "compare_type": _compare_type_sqlite if is_sqlite else True,
    }


def alembic_config(connection: Connection | None = None) -> Config:
    """Build an Alembic ``Config`` pointing at this package, optionally bound to a connection.

    Parameters
    ----------
    connection : Connection or None
        When given, ``env.py`` runs on this connection instead of ``app.db.engine``.

    Returns
    -------
    Config
        Configuration usable with ``alembic.command``.
    """
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR).replace("%", "%%"))
    if connection is not None:
        cfg.attributes["connection"] = connection
    return cfg


def current_revision(engine: Engine) -> str | None:
    """Return the revision recorded in ``alembic_version``, or ``None`` if there is none."""
    with engine.connect() as connection:
        return MigrationContext.configure(connection).get_current_revision()


def upgrade(engine: Engine, revision: str = "head") -> None:
    """Run ``alembic upgrade`` on ``engine`` up to ``revision``."""
    with engine.begin() as connection:
        command.upgrade(alembic_config(connection), revision)


def stamp(engine: Engine, revision: str) -> None:
    """Record ``revision`` in ``alembic_version`` without running any migration."""
    with engine.begin() as connection:
        command.stamp(alembic_config(connection), revision)
