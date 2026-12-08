"""Methods API for running projects: publish strategies, previews, later migration, access."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import config
from app.models.project import Project
from app.models.user import User, UserRole
from app.services import methods as method_service
from app.services.method_migration import Strategy
from tests.project_helpers import LOOP_KEY, loop_definition, new_project, publish_loop
from tests.test_method_migration import _breaking, _draft, _in_build_on_buy, _relabel
from tests.test_methods_router import CALLERS, READ_EXPECTED, _headers, _write_expected

MakeUser = Callable[..., tuple[User, str]]
BASE = f"/api/methods/{LOOP_KEY}"
FULL = {"phases": {"build": "make"}, "tracks": {"beta": "gamma"}, "paths": {"buy": "lease"}}


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def writer(session: Session, make_user: MakeUser) -> User:
    publish_loop(session)
    return make_user(role=UserRole.Writer, first_name="Wanda", last_name="Writer")[0]


def _version_of(session: Session, project: Project) -> int:
    session.refresh(project)
    row = method_service.get_method(session, LOOP_KEY)
    versions = {v.id: v.version for v in method_service.versions_of(session, row)}
    return versions[project.method_version_id]


def _left_behind(session: Session, writer: User) -> Project:
    """A project on version 1 after a breaking version 2 for new projects only, and draft 3."""
    project = _in_build_on_buy(session, writer)
    method = method_service.get_method(session, LOOP_KEY)
    method_service.publish_with_migration(
        session, method, _draft(session, _breaking), strategy=Strategy.NewProjectsOnly
    )
    _draft(session, lambda data: data["meta"].update({"name": "Loop, third"}))
    return project


ENDPOINTS: list[tuple[str, str, str, Any]] = [
    ("read", "GET", f"{BASE}/project-versions", None),
    ("read", "GET", f"{BASE}/versions/1", None),
    ("read", "GET", BASE, None),
    ("write", "GET", f"{BASE}/versions/3/publish-preview", None),
    ("write", "GET", f"{BASE}/versions/1/migration-preview", None),
    ("write", "POST", f"{BASE}/versions/1/migrate", {"mapping": FULL}),
    ("write", "POST", f"{BASE}/projects/{{identifier}}/migrate", {"mapping": FULL}),
]


@pytest.mark.parametrize("caller", CALLERS)
@pytest.mark.parametrize(
    ("kind", "verb", "path", "body"),
    ENDPOINTS,
    ids=[f"{verb} {path}" for _, verb, path, _ in ENDPOINTS],
)
def test_authorisation_matrix(
    caller: str,
    kind: str,
    verb: str,
    path: str,
    body: Any,
    anon_client: TestClient,
    session: Session,
    make_user: MakeUser,
    writer: User,
) -> None:
    project = _left_behind(session, writer)
    headers = _headers(caller, session, make_user)

    url = path.replace("{identifier}", project.identifier)
    resp = anon_client.request(verb, url, json=body, headers=headers)

    expected = READ_EXPECTED if kind == "read" else _write_expected(200)
    assert resp.status_code == expected[caller], resp.text


def test_breaking_publish_without_strategy_returns_409_with_preview(
    client: TestClient, session: Session, writer: User
) -> None:
    project = _in_build_on_buy(session, writer)
    number = _draft(session, _breaking)

    resp = client.post(f"{BASE}/versions/{number}/publish", json={"change_summary": "Redo"})

    assert resp.status_code == 409
    body = resp.json()
    assert body["code"] == "strategy_required"
    preview = body["preview"]
    assert (preview["from_version"], preview["to_version"]) == (1, 2)
    assert preview["compatible"] is False and preview["strategy_required"] is True
    assert preview["would_move"] == [project.identifier]
    assert preview["needs"]["phases"] == [
        {"key": "build", "label": "Build", "group_key": None, "projects": [project.identifier]}
    ]
    assert preview["needs"]["paths"][0]["group_key"] == "way"
    assert preview["running_by_version"] == [{"version": 1, "count": 1}]
    assert client.get(f"{BASE}/published").json()["version"] == 1


def test_publish_preview_endpoint(client: TestClient, session: Session, writer: User) -> None:
    project = new_project(session, writer)
    number = _draft(session, _relabel)

    body = client.get(f"{BASE}/versions/{number}/publish-preview").json()

    assert body["compatible"] is True and body["strategy_required"] is False
    assert (body["candidates"], body["would_move"]) == (1, [project.identifier])
    assert client.get(f"{BASE}/versions/1/publish-preview").status_code == 409
    assert client.get(f"{BASE}/versions/9/publish-preview").status_code == 404


def test_migrate_strategy_with_gaps_returns_422(
    client: TestClient, session: Session, writer: User
) -> None:
    project = _in_build_on_buy(session, writer)
    number = _draft(session, _breaking)

    resp = client.post(
        f"{BASE}/versions/{number}/publish",
        json={"strategy": "migrate", "mapping": {"tracks": {"beta": "nope"}}},
    )

    assert resp.status_code == 422
    body = resp.json()
    assert body["code"] == "mapping_incomplete"
    assert [n["key"] for n in body["missing"]["phases"]] == ["build"]
    assert body["missing"]["paths"][0]["projects"] == [project.identifier]
    assert body["missing"]["tracks"] == []
    assert any("nope" in text for text in body["invalid"])
    assert client.get(f"{BASE}/published").json()["version"] == 1


def test_publish_with_migrate_moves_projects_and_reports_it(
    client: TestClient, session: Session, writer: User
) -> None:
    project = _in_build_on_buy(session, writer)
    number = _draft(session, _breaking)

    resp = client.post(
        f"{BASE}/versions/{number}/publish",
        json={"change_summary": "Leaner flow", "strategy": "migrate", "mapping": FULL},
    )

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert (body["version"], body["status"]) == (2, "published")
    assert body["migration"] == {
        "to_version": 2,
        "strategy": "migrate",
        "upgraded": [],
        "migrated": [project.identifier],
        "waiting": [],
    }
    assert body["change_summary"] == "Leaner flow\n\nRunning projects: 1 migrated."
    assert _version_of(session, project) == 2


def test_compatible_publish_without_body_still_works(
    client: TestClient, session: Session, writer: User
) -> None:
    project = new_project(session, writer)
    number = _draft(session, _relabel)

    body = client.post(f"{BASE}/versions/{number}/publish").json()

    assert body["migration"]["upgraded"] == [project.identifier]
    assert body["migration"]["strategy"] == "upgrade"


def test_import_with_publish_refuses_a_breaking_change_for_running_projects(
    client: TestClient, session: Session, writer: User
) -> None:
    new_project(session, writer)
    data = loop_definition()
    _breaking(data)

    resp = client.post("/api/methods/import", json={"definition": data, "publish": True})

    assert resp.status_code == 409
    assert resp.json()["code"] == "strategy_required"
    detail = client.get(BASE).json()
    assert (detail["published_version"]["version"], detail["draft_version"]["version"]) == (1, 2)


def test_summaries_and_project_versions(client: TestClient, session: Session, writer: User) -> None:
    project = _left_behind(session, writer)

    listed = next(m for m in client.get("/api/methods").json() if m["key"] == LOOP_KEY)
    assert listed["projects_by_version"] == [{"version": 1, "count": 1, "running": 1}]
    assert client.get(BASE).json()["projects_by_version"] == listed["projects_by_version"]

    rows = client.get(f"{BASE}/project-versions").json()
    assert [(r["version"], r["status"], r["current"], r["running"]) for r in rows] == [
        (1, "retired", False, 1)
    ]
    ref = rows[0]["projects"][0]
    assert (ref["identifier"], ref["phase_key"], ref["phase_label"]) == (
        project.identifier,
        "build",
        "Build",
    )
    retired = client.get(f"{BASE}/versions/1").json()
    assert retired["status"] == "retired"
    assert retired["definition"]["phases"][1]["key"] == "build"


def test_later_migration_endpoints(client: TestClient, session: Session, writer: User) -> None:
    other = _in_build_on_buy(session, writer, "Other")
    project = _left_behind(session, writer)

    preview = client.get(f"{BASE}/versions/1/migration-preview").json()
    assert preview["candidates"] == 2 and preview["to_version"] == 2
    assert client.get(f"{BASE}/versions/2/migration-preview").status_code == 409
    assert client.post(f"{BASE}/versions/1/migrate", json={}).status_code == 422

    one = client.post(f"{BASE}/projects/{project.identifier}/migrate", json={"mapping": FULL})
    assert one.status_code == 200, one.text
    assert one.json()["migrated"] == [project.identifier]
    again = client.post(f"{BASE}/projects/{project.identifier}/migrate", json={"mapping": FULL})
    assert again.status_code == 409
    assert client.post(f"{BASE}/projects/NOPE-0001/migrate", json={}).status_code == 404

    rest = client.post(f"{BASE}/versions/1/migrate", json={"mapping": FULL})
    assert rest.status_code == 200
    assert rest.json()["migrated"] == [other.identifier]
    assert _version_of(session, other) == 2
    rows = client.get(f"{BASE}/project-versions").json()
    assert [(r["version"], r["current"], r["running"]) for r in rows] == [(2, True, 2)]
