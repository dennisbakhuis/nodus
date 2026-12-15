"""The CLI never logs the database password."""

from __future__ import annotations

import pytest

from app import cli
from app import db as db_module


def test_db_path_masks_the_password_of_a_server_url(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(db_module, "DB_FILE", None)
    monkeypatch.setattr(
        db_module, "DATABASE_URL", "postgresql+psycopg://nodus:s3cret-pw@db.example.com/nodus"
    )
    described = cli._db_path()
    assert "s3cret-pw" not in described
    assert "db.example.com" in described
