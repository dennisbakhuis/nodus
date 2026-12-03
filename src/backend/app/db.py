import logging
import os
import sqlite3
from collections.abc import Generator, Sequence
from pathlib import Path
from typing import Annotated
from urllib.parse import urlparse

from fastapi import Depends
from sqlalchemy import RowMapping, event, inspect
from sqlalchemy.engine import Engine
from sqlmodel import Session, SQLModel, create_engine, text

from app import config

_BACKEND_ROOT = Path(__file__).resolve().parent.parent
_DEFAULT_SQLITE_FILE = _BACKEND_ROOT / "radar.db"
_DEFAULT_DATABASE_URL = f"sqlite:///{_DEFAULT_SQLITE_FILE}"


def _resolve_database_url() -> str:
    """Pick the runtime URL: ``NODUS_DATABASE_URL`` if set, else the SQLite default.

    The SQLite default is an *absolute* path under the backend source root
    so the database lives in one place regardless of which directory the
    process was launched from.
    """
    return config.database_url() or _DEFAULT_DATABASE_URL


def _sqlite_file_path(url: str) -> str | None:
    """Return the on-disk path for a SQLite URL, or ``None`` for anything else.

    Returns ``None`` for non-SQLite URLs and for ``:memory:`` databases —
    both cases have no file the operator can delete or back up.
    """
    if not url.startswith("sqlite"):
        return None
    parsed = urlparse(url)
    path = parsed.path or ""
    if path.startswith("/"):
        path = path[1:]
    if not path or path == ":memory:":
        return None
    return path


DATABASE_URL = _resolve_database_url()
IS_SQLITE = DATABASE_URL.startswith("sqlite")
DB_FILE: str | None = _sqlite_file_path(DATABASE_URL)

_engine_connect_args: dict[str, object] = {"check_same_thread": False} if IS_SQLITE else {}

engine = create_engine(DATABASE_URL, connect_args=_engine_connect_args)


_FK_ENFORCEMENT_ENABLED = True


def set_sqlite_fk_enforcement(enabled: bool) -> None:
    """Process-wide override for the SQLite FK pragma.

    Provided for table-rebuild scenarios that need FK enforcement temporarily
    relaxed — SQLite cannot drop a table referenced by inbound FKs while
    enforcement is on. Reset to ``True`` immediately after the operation so
    application code never runs without enforcement.
    """
    global _FK_ENFORCEMENT_ENABLED
    _FK_ENFORCEMENT_ENABLED = enabled


@event.listens_for(Engine, "connect")
def _enable_sqlite_foreign_keys(dbapi_connection: object, _connection_record: object) -> None:
    """Turn on SQLite foreign-key enforcement for every connection.

    Without this PRAGMA, SQLite parses but does not enforce REFERENCES
    constraints — the FK columns work like bare integers. The listener fires
    on every new connection and is a no-op on non-SQLite drivers, so it is
    safe in mixed-driver future setups.

    The runtime flag ``_FK_ENFORCEMENT_ENABLED`` (toggled via
    ``set_sqlite_fk_enforcement``) lets a migration step turn enforcement off
    for the duration of a table rebuild.
    """
    if isinstance(dbapi_connection, sqlite3.Connection):
        cursor = dbapi_connection.cursor()
        cursor.execute(
            "PRAGMA foreign_keys=ON" if _FK_ENFORCEMENT_ENABLED else "PRAGMA foreign_keys=OFF"
        )
        cursor.close()


V2_SENTINEL_TABLE = "topic"

# Re-exported for any caller importing this constant directly. Canonical
# source is :data:`app.config.RESET_DB_VAR`.
NODUS_RESET_DB_ENV = config.RESET_DB_VAR

_log = logging.getLogger("app.db")


def _reset_db_allowed() -> bool:
    """Whether the operator has explicitly opted into destructive DB rebuild."""
    return config.reset_db_allowed()


def _is_v2_schema(conn: Session) -> bool:
    """Return True if the DB already has the v2 sentinel table (topic)."""
    result = conn.execute(
        text("SELECT name FROM sqlite_master WHERE type='table' AND name=:name"),
        {"name": V2_SENTINEL_TABLE},
    ).first()
    return result is not None


def _ensure_column(session: Session, table: str, column: str, ddl: str) -> None:
    """Add `column` to `table` if it isn't already present (SQLite-only)."""
    rows = session.execute(text(f"PRAGMA table_info({table})")).fetchall()
    existing = {r[1] for r in rows}
    if column in existing:
        return
    session.execute(text(f"ALTER TABLE {table} ADD COLUMN {ddl}"))
    session.commit()


def _maybe_rebuild_user_table(engine_to_use: object) -> bool:
    """Recreate the `user` table without the v1 CHECK constraint when needed.

    The v1 `user` table emitted a SQLite CHECK constraint on `role` that only
    permitted reader/writer/admin. We added a fourth value (public_reader) and
    SQLite cannot alter the existing constraint in place, so we rebuild the
    table preserving rows. Returns True if the table was rebuilt.
    """
    with Session(engine_to_use) as session:  # type: ignore[arg-type]
        row = session.execute(
            text("SELECT sql FROM sqlite_master WHERE type='table' AND name='user'")
        ).first()
        if not row or row[0] is None:
            return False
        ddl: str = row[0]
        # Already migrated: either no CHECK at all, or it includes public_reader.
        if "CHECK" not in ddl.upper() or "public_reader" in ddl:
            return False

    user_table = SQLModel.metadata.tables.get("user")
    if user_table is None:
        return False

    # `person`, `api_key`, `auth_session`, `technology.created_by_id` and
    # `factsheet.author_id` all reference `user.id`, so the DROP fails while FK
    # enforcement is on. Same reasoning as _maybe_rebuild_technology_table.
    set_sqlite_fk_enforcement(False)
    engine_to_use.dispose()  # type: ignore[attr-defined]
    try:
        with Session(engine_to_use) as session:  # type: ignore[arg-type]
            existing_rows = session.execute(text("SELECT * FROM user")).mappings().fetchall()
            session.execute(text("DROP TABLE user"))
            session.commit()

        user_table.create(bind=engine_to_use)  # type: ignore[arg-type]

        if existing_rows:
            known = set(user_table.columns.keys())
            with Session(engine_to_use) as session:  # type: ignore[arg-type]
                for r in existing_rows:
                    payload = {k: v for k, v in dict(r).items() if k in known}
                    payload.setdefault("mfa_enabled", False)
                    payload.setdefault("totp_secret", None)
                    cols = ", ".join(payload.keys())
                    placeholders = ", ".join(f":{k}" for k in payload)
                    session.execute(
                        text(f"INSERT INTO user ({cols}) VALUES ({placeholders})"),
                        payload,
                    )
                session.commit()
    finally:
        set_sqlite_fk_enforcement(True)
        engine_to_use.dispose()  # type: ignore[attr-defined]
    return True


def _maybe_rebuild_technology_table(engine_to_use: object) -> bool:
    """Recreate `technology` when its CHECK constraint predates the Adopted status.

    SQLite writes the enum CHECK inline and cannot alter it, so adding a fourth
    registry status means rebuilding the table with its rows preserved. Mirrors
    ``_maybe_rebuild_user_table``. Returns True if the table was rebuilt.

    `factsheet`, `initiative` and `movement_event` all reference `technology.id`,
    so with `PRAGMA foreign_keys=ON` the DROP fails outright on any populated
    database. Enforcement is therefore relaxed for the rebuild and restored
    immediately afterwards, which is the procedure SQLite documents for altering
    a table in place. The pool is disposed on both sides of the toggle because
    the pragma is set per connection, so pooled connections would otherwise keep
    the old setting.
    """
    with Session(engine_to_use) as session:  # type: ignore[arg-type]
        row = session.execute(
            text("SELECT sql FROM sqlite_master WHERE type='table' AND name='technology'")
        ).first()
        if not row or row[0] is None:
            return False
        ddl: str = row[0]
        if "CHECK" not in ddl.upper() or "Adopted" in ddl:
            return False

    technology_table = SQLModel.metadata.tables.get("technology")
    if technology_table is None:
        return False

    set_sqlite_fk_enforcement(False)
    engine_to_use.dispose()  # type: ignore[attr-defined]
    try:
        with Session(engine_to_use) as session:  # type: ignore[arg-type]
            existing_rows = session.execute(text("SELECT * FROM technology")).mappings().fetchall()
            session.execute(text("DROP TABLE technology"))
            session.commit()

        technology_table.create(bind=engine_to_use)  # type: ignore[arg-type]
        _restore_technology_rows(engine_to_use, technology_table, existing_rows)
    finally:
        set_sqlite_fk_enforcement(True)
        engine_to_use.dispose()  # type: ignore[attr-defined]

    with Session(engine_to_use) as session:  # type: ignore[arg-type]
        violations = session.execute(text("PRAGMA foreign_key_check")).fetchall()
    if violations:
        _log.error(
            "Rebuilding technology left %d foreign-key violation(s); the first is %s",
            len(violations),
            violations[0],
        )
    return True


def _restore_technology_rows(
    engine_to_use: object, technology_table: object, existing_rows: Sequence[RowMapping]
) -> None:
    """Re-insert the rows saved before the drop, keeping only known columns."""

    if not existing_rows:
        return
    # A live database can carry columns the model no longer declares —
    # `movement` is one, added by an earlier migration and since dropped from
    # Technology. Copying them into the fresh table fails, so keep only what
    # the model knows and say which columns were left behind.
    known = set(technology_table.columns.keys())  # type: ignore[attr-defined]
    dropped = sorted(set(existing_rows[0].keys()) - known)
    if dropped:
        _log.warning(
            "Rebuilding technology: dropping column(s) not present in the model: %s",
            ", ".join(dropped),
        )
    with Session(engine_to_use) as session:  # type: ignore[arg-type]
        for r in existing_rows:
            payload = {k: v for k, v in dict(r).items() if k in known}
            cols = ", ".join(payload.keys())
            placeholders = ", ".join(f":{k}" for k in payload)
            session.execute(
                text(f"INSERT INTO technology ({cols}) VALUES ({placeholders})"),
                payload,
            )
        session.commit()


def _apply_post_create_migrations(engine_to_use: object) -> None:
    """Hand-rolled idempotent column upgrades for tables that already exist.

    SQLModel.metadata.create_all leaves existing tables alone. When we add
    columns to `User` we need a small ALTER step or live SQLite DBs miss them,
    and when an enum gains a value the table has to be rebuilt because SQLite
    cannot alter an inline CHECK.
    """
    technology_rebuilt = _maybe_rebuild_technology_table(engine_to_use)
    rebuilt = _maybe_rebuild_user_table(engine_to_use)
    if rebuilt and technology_rebuilt:
        # Both tables are fresh — no per-column migration left to do.
        return
    with Session(engine_to_use) as session:  # type: ignore[arg-type]
        rows = session.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='user'")
        ).fetchall()
        if rows:
            _ensure_column(session, "user", "mfa_enabled", "mfa_enabled BOOLEAN DEFAULT 0 NOT NULL")
            _ensure_column(session, "user", "totp_secret", "totp_secret VARCHAR")
            _ensure_column(
                session,
                "user",
                "must_change_password",
                "must_change_password BOOLEAN DEFAULT 0 NOT NULL",
            )

        tech_rows = session.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='technology'")
        ).fetchall()
        if tech_rows and not technology_rebuilt:
            _ensure_column(session, "technology", "movement", "movement VARCHAR")
            _ensure_column(session, "technology", "created_by_id", "created_by_id VARCHAR")

        topic_rows = session.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='topic'")
        ).fetchall()
        if topic_rows:
            _ensure_column(session, "topic", "parent_topic_id", "parent_topic_id VARCHAR")
            _ensure_column(session, "topic", "group_description", "group_description VARCHAR")
            _ensure_column(session, "topic", "group_scope", "group_scope VARCHAR")


def _ensure_person_profiles(engine_to_use: object) -> None:
    """Enforce one-profile-per-account and backfill missing People profiles.

    Runs on every dialect (SQLite + Postgres), unlike `_apply_post_create_migrations`
    which is SQLite-only. Adds the unique `person.user_id` index for databases that
    predate it (no-op when already present) and creates a linked Person for any user
    that lacks one — covering pre-existing local/Entra accounts and restored backups.
    `CREATE UNIQUE INDEX IF NOT EXISTS` is valid on both SQLite and Postgres, and
    both treat NULLs as distinct so account-less People are unaffected.
    """
    from app.services.persons import backfill_person_profiles

    with Session(engine_to_use) as session:  # type: ignore[arg-type]
        try:
            session.execute(
                text("CREATE UNIQUE INDEX IF NOT EXISTS uq_person_user_id ON person (user_id)")
            )
            session.commit()
        except Exception:
            session.rollback()
            _log.warning("Could not create uq_person_user_id index; continuing.", exc_info=True)
        backfill_person_profiles(session)


def application_tables(engine_to_use: Engine) -> set[str]:
    """Return the names of the tables in the database that the models declare."""
    existing = set(inspect(engine_to_use).get_table_names())
    return existing & set(SQLModel.metadata.tables)


def _create_baseline_tables(engine_to_use: Engine) -> None:
    """Run ``create_all`` restricted to the tables the baseline revision owns.

    Tables added by later revisions are left to those revisions, so a
    pre-Alembic database is brought to exactly the baseline before it is
    stamped, and every later revision then runs as it would anywhere else.
    """
    from app.migrations import BASELINE_TABLES

    tables = [table for name, table in SQLModel.metadata.tables.items() if name in BASELINE_TABLES]
    SQLModel.metadata.create_all(engine_to_use, tables=tables)


def migrate_schema(engine_to_use: Engine | None = None) -> None:
    """Bring the database schema to the Alembic head revision.

    Three cases, decided by what the database already holds:

    - an ``alembic_version`` row: ``alembic upgrade head``;
    - application tables but no recorded revision (created before Alembic was
      adopted): the pre-Alembic upgrade steps run as before (``create_all`` for
      the baseline tables, plus the SQLite column and CHECK helpers), the
      database is stamped at the baseline revision, then upgraded to head;
    - no application tables: ``alembic upgrade head`` from nothing, so a new
      database is built by the same revisions as an upgraded one.

    Parameters
    ----------
    engine_to_use : Engine or None
        Engine to migrate; defaults to the current ``app.db.engine``, read at
        call time so a swapped engine is honoured.
    """
    import app.db as _db
    import app.models  # noqa: F401
    from app import migrations

    target = engine_to_use if engine_to_use is not None else _db.engine
    if migrations.current_revision(target) is None and application_tables(target):
        _log.info(
            "Database has no Alembic revision; stamping it at %s.", migrations.BASELINE_REVISION
        )
        _create_baseline_tables(target)
        if target.dialect.name == "sqlite":
            _apply_post_create_migrations(target)
        migrations.stamp(target, migrations.BASELINE_REVISION)
    migrations.upgrade(target, "head")


def create_db_and_tables() -> None:
    """Bring the database schema to the latest revision and backfill People profiles.

    On SQLite, if the existing DB file lacks the v2 schema (no 'topic' table),
    the operator must explicitly opt into a destructive rebuild by setting
    ``NODUS_RESET_DB=1``. Without that flag the function raises ``RuntimeError``
    so the application fails fast instead of silently deleting local data. On
    Postgres and other server databases this destructive rebuild path is
    skipped. The schema itself, on every dialect, is handled by
    :func:`migrate_schema`.
    """
    import app.models  # noqa: F401 — register every SQLModel table on metadata

    if IS_SQLITE and DB_FILE and os.path.exists(DB_FILE):
        with Session(engine) as session:
            if not _is_v2_schema(session):
                if not _reset_db_allowed():
                    raise RuntimeError(
                        f"Database at {os.path.abspath(DB_FILE)} predates the v2 "
                        "schema (no 'topic' table). Refusing to delete it. Set "
                        f"{NODUS_RESET_DB_ENV}=1 to confirm destructive rebuild, "
                        "or run `uv run python -m app.cli db reset --confirm`."
                    )
                _log.warning(
                    "%s=1 set; deleting %s and recreating empty schema. All local data is lost.",
                    NODUS_RESET_DB_ENV,
                    os.path.abspath(DB_FILE),
                )
                session.close()
                engine.dispose()
                os.remove(DB_FILE)
                new_engine = create_engine(DATABASE_URL, connect_args=_engine_connect_args)
                import app.db as _db

                _db.engine = new_engine
                migrate_schema(new_engine)
                _ensure_person_profiles(new_engine)
                return

    migrate_schema(engine)
    _ensure_person_profiles(engine)


def get_session() -> Generator[Session]:
    """Yield a database session for use as a FastAPI dependency."""
    with Session(engine) as session:
        yield session


SessionDep = Annotated[Session, Depends(get_session)]
