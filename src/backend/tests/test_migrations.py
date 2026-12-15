"""Alembic migrations: baseline parity, start-up stamping and drift detection.

- Upgrading an empty database to head yields the schema ``create_all`` (plus
  the ``uq_person_user_id`` index start-up adds) produces.
- A database created before Alembic is stamped at the baseline, upgraded to
  head, and keeps its rows.
- Running start-up twice issues no DDL the second time.
- Autogenerate finds no difference between head and the models, so a model
  change without a revision fails this suite.
"""

from __future__ import annotations

import io
import re
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import Engine, create_mock_engine, event, inspect
from sqlmodel import Session, SQLModel, create_engine, text
from sqlmodel.pool import StaticPool

import app.models  # noqa: F401
from app import cli, migrations
from app import db as db_module
from app.models.topic import Topic
from app.models.user import User, UserRole

pytestmark = [
    pytest.mark.filterwarnings("ignore:autogenerate skipping:UserWarning"),
    pytest.mark.filterwarnings("ignore:Skipped unsupported reflection of expression-based index"),
]


def _file_engine(path: Path) -> Engine:
    return create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False})


def _head() -> str:
    head = ScriptDirectory.from_config(migrations.alembic_config()).get_current_head()
    assert head is not None
    return head


def _normalise(sql: str) -> str:
    return " ".join(sql.split())


def _schema(engine: Engine) -> dict[str, Any]:
    """Order-independent description of every application table, via the inspector."""
    insp = inspect(engine)
    tables: dict[str, Any] = {}
    for name in sorted(set(insp.get_table_names()) - {"alembic_version"}):
        tables[name] = {
            "columns": sorted(
                (c["name"], str(c["type"]), c["nullable"], str(c["default"]))
                for c in insp.get_columns(name)
            ),
            "pk": sorted(insp.get_pk_constraint(name)["constrained_columns"]),
            "fks": sorted(
                (
                    tuple(fk["constrained_columns"]),
                    fk["referred_table"],
                    tuple(fk["referred_columns"]),
                )
                for fk in insp.get_foreign_keys(name)
            ),
            "uniques": sorted(
                (str(uc["name"]), tuple(uc["column_names"]))
                for uc in insp.get_unique_constraints(name)
            ),
            "checks": sorted(
                (str(ck["name"]), _normalise(ck["sqltext"]))
                for ck in insp.get_check_constraints(name)
            ),
            "indexes": sorted(
                (ix["name"], bool(ix["unique"]), tuple(str(c) for c in ix["column_names"]))
                for ix in insp.get_indexes(name)
            ),
        }
    with engine.connect() as conn:
        index_sql = {
            row[0]: _normalise(row[1])
            for row in conn.execute(
                text("SELECT name, sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL")
            )
        }
    return {"tables": tables, "index_sql": index_sql}


def _create_all_schema(engine: Engine) -> None:
    """The schema start-up produced before Alembic: create_all plus the profile index."""
    SQLModel.metadata.create_all(engine)
    db_module._ensure_person_profiles(engine)


def _create_pre_alembic_database(engine: Engine) -> None:
    """What release 0.8.10 left behind: the baseline tables, no ``alembic_version``."""
    tables = [
        table
        for name, table in SQLModel.metadata.tables.items()
        if name in migrations.BASELINE_TABLES
    ]
    SQLModel.metadata.create_all(engine, tables=tables)
    db_module._ensure_person_profiles(engine)


@pytest.fixture(name="app_db")
def app_db_fixture(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Point ``app.db`` at a not-yet-existing SQLite file, as start-up would see it."""
    db_path = tmp_path / "radar.db"
    monkeypatch.setattr(db_module, "DB_FILE", str(db_path))
    monkeypatch.setattr(db_module, "DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.setattr(db_module, "engine", _file_engine(db_path))
    monkeypatch.delenv(db_module.NODUS_RESET_DB_ENV, raising=False)
    return db_path


def test_there_is_exactly_one_head() -> None:
    """Two revisions branching from the same parent would make `upgrade head` fail."""
    heads = ScriptDirectory.from_config(migrations.alembic_config()).get_heads()
    assert len(heads) == 1, f"multiple Alembic heads: {heads}"


def test_baseline_tables_match_the_baseline_revision(tmp_path: Path) -> None:
    """BASELINE_TABLES, used to restrict create_all, lists exactly what 0001 creates."""
    engine = _file_engine(tmp_path / "baseline.db")
    migrations.upgrade(engine, migrations.BASELINE_REVISION)
    created = set(inspect(engine).get_table_names()) - {"alembic_version"}
    assert created == set(migrations.BASELINE_TABLES)
    engine.dispose()


def test_upgrade_from_empty_matches_create_all(tmp_path: Path) -> None:
    """Head built by the revisions equals the schema create_all builds from the models."""
    migrated = _file_engine(tmp_path / "migrated.db")
    reference = _file_engine(tmp_path / "reference.db")

    migrations.upgrade(migrated)
    _create_all_schema(reference)

    assert migrations.current_revision(migrated) == _head()
    migrated_schema = _schema(migrated)
    assert migrated_schema == _schema(reference)
    assert "ux_cycle_one_open" in migrated_schema["index_sql"]
    assert "uq_person_user_id" in migrated_schema["index_sql"]
    migrated.dispose()
    reference.dispose()


def test_downgrade_to_base_removes_every_table(tmp_path: Path) -> None:
    """The baseline downgrade drops everything it created."""
    engine = _file_engine(tmp_path / "down.db")
    migrations.upgrade(engine)
    with engine.begin() as connection:
        command.downgrade(migrations.alembic_config(connection), "base")
    assert set(inspect(engine).get_table_names()) <= {"alembic_version"}
    engine.dispose()


def _autogenerate_diffs(engine: Engine) -> list[Any]:
    with engine.connect() as connection:
        context = MigrationContext.configure(
            connection, opts=migrations.context_options(connection.dialect.name)
        )
        return list(compare_metadata(context, SQLModel.metadata))


def test_head_has_no_autogenerate_differences() -> None:
    """`alembic check`: a model change without a matching revision fails here."""
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    migrations.upgrade(engine)
    diffs = _autogenerate_diffs(engine)
    assert diffs == [], f"models and migrations disagree; add a revision: {diffs}"
    engine.dispose()


def _postgres_statements(
    sql: str, drop_columns: frozenset[tuple[str, str]] = frozenset()
) -> set[str]:
    statements = set()
    for raw in sql.split(";"):
        statement = _normalise(re.sub(r"--[^\n]*", "", raw))
        if not statement.startswith(("CREATE", "ALTER")) or "alembic_version" in statement:
            continue
        if statement.startswith("CREATE TABLE"):
            head, body = statement.split("(", 1)
            table = head.removeprefix("CREATE TABLE").strip().strip('"')
            dropped = {column for owner, column in drop_columns if owner == table}
            parts = [
                p.strip()
                for p in re.split(r",\s(?![^()]*\))", body.rsplit(")", 1)[0])
                if p.strip().split(" ", 1)[0] not in dropped
            ]
            statement = head + "(" + ", ".join(sorted(parts)) + ")"
        statements.add(statement)
    return statements


def test_baseline_renders_the_create_all_ddl_on_postgres() -> None:
    """Offline PostgreSQL SQL of the baseline equals create_all's, plus uq_person_user_id."""
    buffer = io.StringIO()
    cfg = migrations.alembic_config()
    cfg.set_main_option("sqlalchemy.url", "postgresql://nodus@localhost/nodus")
    cfg.output_buffer = buffer
    command.upgrade(cfg, migrations.BASELINE_REVISION, sql=True)
    migration_sql = buffer.getvalue()

    reference: list[str] = []

    def _record(statement: Any, *_args: Any, **_kwargs: Any) -> None:
        reference.append(str(statement.compile(dialect=mock.dialect)) + ";")

    mock = create_mock_engine("postgresql://", _record)
    baseline_tables = [
        table
        for name, table in SQLModel.metadata.tables.items()
        if name in migrations.BASELINE_TABLES
    ]
    SQLModel.metadata.create_all(mock, tables=baseline_tables, checkfirst=False)

    assert "PRAGMA" not in migration_sql.upper()
    assert "CREATE TYPE registrystatus AS ENUM" in migration_sql
    expected = _postgres_statements("\n".join(reference), migrations.POST_BASELINE_COLUMNS)
    expected.add("CREATE UNIQUE INDEX uq_person_user_id ON person (user_id)")
    assert _postgres_statements(migration_sql) == expected


def test_startup_on_empty_database_reaches_head(app_db: Path) -> None:
    db_module.create_db_and_tables()

    assert migrations.current_revision(db_module.engine) == _head()
    tables = set(inspect(db_module.engine).get_table_names())
    assert set(SQLModel.metadata.tables) <= tables


def _seed_rows(engine: Engine) -> tuple[uuid.UUID, uuid.UUID]:
    with Session(engine) as session:
        user = User(
            username="legacy",
            first_name="Legacy",
            last_name="User",
            role=UserRole.Admin.value,
            password_hash="x",
        )
        topic = Topic(
            canonical_name="Legacy topic",
            slug="legacy-topic",
            created_at=datetime(2026, 1, 1, tzinfo=UTC),
        )
        session.add(user)
        session.add(topic)
        session.commit()
        return user.id, topic.id


def test_pre_alembic_database_is_stamped_and_keeps_rows(app_db: Path) -> None:
    """An 0.8.10 database gets alembic_version, reaches head and loses nothing."""
    _create_pre_alembic_database(db_module.engine)
    user_id, topic_id = _seed_rows(db_module.engine)
    assert migrations.current_revision(db_module.engine) is None

    db_module.create_db_and_tables()

    assert migrations.current_revision(db_module.engine) == _head()
    with Session(db_module.engine) as session:
        assert session.get(User, user_id) is not None
        assert session.get(Topic, topic_id) is not None
        assert session.execute(text("SELECT COUNT(*) FROM user")).scalar_one() == 1
        assert session.execute(text("SELECT COUNT(*) FROM topic")).scalar_one() == 1

    fresh = _file_engine(app_db.parent / "fresh.db")
    migrations.upgrade(fresh)
    upgraded = _schema(db_module.engine)
    technology_columns = upgraded["tables"]["technology"]["columns"]
    leftover = [c for c in technology_columns if c[0] == "movement"]
    assert len(leftover) == 1, "the pre-Alembic helper still adds the retired `movement` column"
    technology_columns.remove(leftover[0])
    assert upgraded == _schema(fresh)
    fresh.dispose()


def test_pre_alembic_database_still_gets_the_sqlite_column_upgrades(app_db: Path) -> None:
    """The hand-rolled helpers run before stamping, so an older file is completed first."""
    _create_pre_alembic_database(db_module.engine)
    _seed_rows(db_module.engine)
    with db_module.engine.begin() as conn:
        conn.execute(text("ALTER TABLE topic DROP COLUMN group_scope"))

    db_module.create_db_and_tables()

    columns = {c["name"] for c in inspect(db_module.engine).get_columns("topic")}
    assert "group_scope" in columns
    assert migrations.current_revision(db_module.engine) == _head()
    with db_module.engine.connect() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM topic")).scalar_one() == 1
    assert _autogenerate_diffs(db_module.engine) == []


def test_startup_twice_is_a_no_op(app_db: Path) -> None:
    """The second start-up issues no DDL and changes neither schema nor revision."""
    db_module.create_db_and_tables()
    schema_before = _schema(db_module.engine)
    revision_before = migrations.current_revision(db_module.engine)

    statements: list[str] = []

    def _record(_conn: Any, _cursor: Any, statement: str, *_args: Any) -> None:
        statements.append(statement)

    event.listen(db_module.engine, "before_cursor_execute", _record)
    try:
        db_module.create_db_and_tables()
    finally:
        event.remove(db_module.engine, "before_cursor_execute", _record)

    ddl = [
        s
        for s in statements
        if re.match(r"\s*(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE)\b", s, re.IGNORECASE)
        and "IF NOT EXISTS" not in s.upper()
    ]
    assert ddl == []
    assert migrations.current_revision(db_module.engine) == revision_before
    assert _schema(db_module.engine) == schema_before


def test_cli_db_migrate_upgrades_to_head(app_db: Path) -> None:
    _create_pre_alembic_database(db_module.engine)

    assert cli.main(["db", "migrate"]) == 0
    assert migrations.current_revision(db_module.engine) == _head()


def test_cli_db_migrate_refuses_a_pre_v2_database(app_db: Path) -> None:
    with db_module.engine.begin() as conn:
        conn.execute(text("CREATE TABLE user (id INTEGER PRIMARY KEY)"))

    assert cli.main(["db", "migrate"]) == 2
    assert migrations.current_revision(db_module.engine) is None


def test_api_key_level_revision_keeps_existing_keys_working(tmp_path: Path) -> None:
    """0010 gives old keys their owner's level and an expiry, so they keep working."""
    engine = _file_engine(tmp_path / "keys.db")
    migrations.upgrade(engine, "0009_proposal_edited_at")
    writer_id, public_id = uuid.uuid4(), uuid.uuid4()
    with engine.begin() as conn:
        for user_id, role in ((writer_id, "writer"), (public_id, "public_reader")):
            conn.execute(
                text(
                    'INSERT INTO "user" (id, username, first_name, last_name, password_hash, '
                    "role, is_active, mfa_enabled, must_change_password, created_at, updated_at) "
                    "VALUES (:id, :u, 'A', 'B', 'x', :role, 1, 0, 0, :now, :now)"
                ),
                {"id": user_id.hex, "u": role, "role": role, "now": "2026-01-01 00:00:00"},
            )
            conn.execute(
                text(
                    "INSERT INTO api_key (id, token_hash, token_prefix, user_id, name, "
                    "created_at, created_by_user_id) "
                    "VALUES (:id, :h, 'ntr_', :uid, 'k', :now, :uid)"
                ),
                {
                    "id": uuid.uuid4().hex,
                    "h": role,
                    "uid": user_id.hex,
                    "now": "2026-01-01 00:00:00",
                },
            )

    migrations.upgrade(engine)

    with engine.connect() as conn:
        rows = conn.execute(text("SELECT user_id, level, expires_at FROM api_key")).all()
    levels = {uuid.UUID(str(row[0])): row[1] for row in rows}
    assert levels == {writer_id: "writer", public_id: "reader"}
    assert all(row[2] is not None for row in rows)
