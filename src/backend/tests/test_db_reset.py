"""`db reset` leaves a database that start-up and later seeding can migrate."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlmodel import create_engine, text

from app import cli, migrations
from app import db as db_module


@pytest.fixture(name="reset_engine")
def reset_engine_fixture(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[object]:
    """Point app.db at an empty SQLite file."""
    path = tmp_path / "reset.db"
    engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False})
    monkeypatch.setattr(db_module, "engine", engine)
    monkeypatch.setattr(db_module, "DB_FILE", str(path))
    monkeypatch.setattr(db_module, "IS_SQLITE", True)
    yield engine
    engine.dispose()


def test_reset_stamps_head_and_startup_migrates_cleanly(reset_engine: object) -> None:
    """A reset database is at head, so the migrations that follow do not re-create anything."""
    assert cli.main(["db", "reset", "--confirm"]) == 0
    assert migrations.current_revision(reset_engine) is not None
    with reset_engine.connect() as connection:  # type: ignore[attr-defined]
        found = connection.execute(
            text("SELECT name FROM sqlite_master WHERE name='ux_checkpoint_attempt_one_open'")
        ).first()
    assert found is not None
    db_module.create_db_and_tables()


def test_reset_twice_on_an_existing_database(reset_engine: object) -> None:
    """Reset works on a database that already holds a revision and tables."""
    assert cli.main(["db", "reset", "--confirm"]) == 0
    assert cli.main(["db", "reset", "--confirm"]) == 0
    db_module.create_db_and_tables()
