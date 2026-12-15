"""The `method` CLI commands and the stand-alone import script."""

from __future__ import annotations

import importlib.util
import json
from collections.abc import Callable, Iterator
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

import app.models  # noqa: F401
from app import cli
from app import db as db_module
from app.auth import generate_api_key, hash_token
from app.main import application
from app.models.api_key import ApiKey
from app.models.user import User, UserRole
from app.services import methods as svc
from tests.test_methods_service import broken_definition, minimal_definition

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "import-method.py"


@pytest.fixture(name="cli_db")
def cli_db_fixture(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    """Point the CLI at an empty SQLite file with every table created."""
    db_path = tmp_path / "cli.db"
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(db_module, "engine", engine)
    yield db_path
    engine.dispose()


def _write(tmp_path: Path, data: dict[str, Any], name: str = "method.json") -> str:
    path = tmp_path / name
    path.write_text(json.dumps(data))
    return str(path)


def test_validate_prints_issues_and_sets_the_exit_code(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert cli.main(["method", "validate", _write(tmp_path, minimal_definition())]) == 0
    assert "idea-check: 0 error(s)" in capsys.readouterr().out

    assert cli.main(["method", "validate", _write(tmp_path, broken_definition())]) == 1
    assert "no end state" in capsys.readouterr().out.lower()

    bad = minimal_definition()
    bad["surprise"] = 1
    assert cli.main(["method", "validate", _write(tmp_path, bad)]) == 1
    assert "surprise" in capsys.readouterr().out
    assert cli.main(["method", "validate", str(tmp_path / "missing.json")]) == 1


def test_import_list_and_export(
    tmp_path: Path, cli_db: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = _write(tmp_path, minimal_definition())
    assert cli.main(["method", "import", path, "--publish"]) == 0
    assert cli.main(["method", "import", path]) == 0
    assert "version 2 stored as draft" in capsys.readouterr().out

    assert cli.main(["method", "list"]) == 0
    assert "idea-check\tIdea check\tpublished: 1\tdraft: 2" in capsys.readouterr().out

    out = tmp_path / "export.json"
    assert cli.main(["method", "export", "idea-check", "--out", str(out)]) == 0
    exported = json.loads(out.read_text())
    assert exported["format"] == "nodus.method"
    assert exported["meta"]["key"] == "idea-check"
    assert "exported_at" in exported

    capsys.readouterr()
    assert cli.main(["method", "export", "idea-check", "--version", "2"]) == 0
    assert json.loads(capsys.readouterr().out)["meta"]["name"] == "Idea check"
    assert cli.main(["method", "export", "idea-check", "--version", "5"]) == 1
    assert cli.main(["method", "export", "nope"]) == 1


def test_import_with_publish_fails_on_errors(
    tmp_path: Path, cli_db: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert cli.main(["method", "import", _write(tmp_path, broken_definition()), "--publish"]) == 1
    assert "not published" in capsys.readouterr().err
    with Session(db_module.engine) as session:
        method = svc.get_method(session, "idea-check")
        assert svc.published_of(session, method) is None


def _load_script() -> ModuleType:
    spec = importlib.util.spec_from_file_location("import_method_script", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(name="script")
def script_fixture(
    session: Session,
    make_user: Callable[..., tuple[User, str]],
    monkeypatch: pytest.MonkeyPatch,
) -> Iterator[ModuleType]:
    """Load the script with its HTTP client routed into the application."""
    from app.db import get_session

    module = _load_script()
    admin, _ = make_user(role=UserRole.Admin)
    token, prefix = generate_api_key()
    session.add(
        ApiKey(
            token_hash=hash_token(token),
            token_prefix=prefix,
            user_id=admin.id,
            name="import script",
            level="admin",
            created_by_user_id=admin.id,
        )
    )
    session.commit()
    monkeypatch.setenv("NODUS_API_KEY", token)
    application.dependency_overrides[get_session] = lambda: session

    def client(base_url: str, headers: dict[str, str], timeout: float) -> TestClient:
        assert base_url == "https://nodus.example.org/api"
        del timeout
        return TestClient(application, base_url="http://testserver/api", headers=headers)

    monkeypatch.setattr(module.httpx, "Client", client)
    yield module
    application.dependency_overrides.clear()


def test_script_validates_then_imports(
    script: ModuleType, tmp_path: Path, session: Session, capsys: pytest.CaptureFixture[str]
) -> None:
    path = _write(tmp_path, minimal_definition())
    url = "https://nodus.example.org"

    assert script.main(["--url", url, "--file", path, "--publish"]) == 0
    out = capsys.readouterr().out
    assert "warning authorities.1: Team authority 'Board' is not bound" in out
    assert "idea-check: version 1 stored as published" in out
    assert svc.published_of(session, svc.get_method(session, "idea-check")) is not None

    broken = _write(tmp_path, broken_definition(), "broken.json")
    assert script.main(["--url", f"{url}/api/", "--file", broken, "--publish"]) == 1
    assert "error" in capsys.readouterr().out


def test_script_needs_an_api_key(
    script: ModuleType, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("NODUS_API_KEY")
    path = _write(tmp_path, minimal_definition())

    assert script.main(["--url", "https://nodus.example.org", "--file", path]) == 1
    assert script.api_base("https://x.org/") == "https://x.org/api"
    assert script.api_base("https://x.org/api") == "https://x.org/api"
