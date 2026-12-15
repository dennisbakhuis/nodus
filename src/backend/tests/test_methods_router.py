"""Methods API: authorisation matrix and the import, draft, publish, export and binding flows."""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.setting import Setting
from app.models.user import User, UserRole
from app.services import methods as svc
from app.services.teams import create_team
from app.services.visibility import FUNNEL_ENABLED_SETTING_KEY
from tests.test_methods_service import BUNDLED_KEY, broken_definition, minimal_definition

MakeUser = Callable[..., tuple[User, str]]

CALLERS = ["anonymous", "public_reader", "reader_funnel_off", "reader", "writer", "admin"]

READ_EXPECTED = {
    "anonymous": 401,
    "public_reader": 403,
    "reader_funnel_off": 403,
    "reader": 200,
    "writer": 200,
    "admin": 200,
}

DRAFT_EXPECTED = {
    "anonymous": 401,
    "public_reader": 403,
    "reader_funnel_off": 403,
    "reader": 404,
    "writer": 404,
    "admin": 200,
}


def _write_expected(success: int) -> dict[str, int]:
    return {
        "anonymous": 401,
        "public_reader": 403,
        "reader_funnel_off": 403,
        "reader": 403,
        "writer": 403,
        "admin": success,
    }


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


def _set_funnel(session: Session, enabled: bool) -> None:
    row = session.exec(select(Setting).where(Setting.key == FUNNEL_ENABLED_SETTING_KEY)).first()
    if row is None:
        row = Setting(key=FUNNEL_ENABLED_SETTING_KEY, value="")
    row.value = "true" if enabled else "false"
    session.add(row)
    session.commit()


def _headers(caller: str, session: Session, make_user: MakeUser) -> dict[str, str]:
    _set_funnel(session, caller not in ("reader_funnel_off", "admin"))
    if caller == "anonymous":
        return {}
    role = "reader" if caller == "reader_funnel_off" else caller
    _, token = make_user(role=UserRole(role))
    return {"Authorization": f"Bearer {token}"}


def _seed_with_draft(session: Session) -> None:
    svc.seed_bundled_method(session)
    method = svc.get_method(session, BUNDLED_KEY)
    data = svc.definition_json(svc.get_version(session, method, 1))
    data["meta"]["name"] = "Five-phase funnel, revised"
    svc.save_draft(session, method, svc.parse_document(data))


def _bundled() -> dict[str, Any]:
    data: dict[str, Any] = json.loads(svc.BUNDLED_METHOD_FILE.read_text())
    return data


BASE = f"/api/methods/{BUNDLED_KEY}"

ENDPOINTS: list[tuple[str, str, str, Any, int]] = [
    ("read", "GET", "/api/methods", None, 200),
    ("read", "GET", BASE, None, 200),
    ("read", "GET", f"{BASE}/published", None, 200),
    ("read", "GET", f"{BASE}/versions/1", None, 200),
    ("read", "GET", f"{BASE}/versions/1/export", None, 200),
    ("draft", "GET", f"{BASE}/versions/2", None, 200),
    ("draft", "GET", f"{BASE}/versions/2/export", None, 200),
    ("read", "GET", f"{BASE}/bindings", None, 200),
    ("write", "POST", "/api/methods/validate", "bundled", 200),
    ("write", "POST", "/api/methods/import", "minimal", 201),
    ("write", "PUT", f"{BASE}/draft", "bundled", 200),
    ("write", "DELETE", f"{BASE}/draft", None, 204),
    ("write", "POST", f"{BASE}/versions/2/publish", {"change_summary": "Renamed"}, 200),
    ("write", "PUT", f"{BASE}/bindings", {"bindings": []}, 200),
]


@pytest.mark.parametrize("caller", CALLERS)
@pytest.mark.parametrize(
    ("kind", "verb", "path", "body", "success"),
    ENDPOINTS,
    ids=[f"{verb} {path}" for _, verb, path, _, _ in ENDPOINTS],
)
def test_authorisation_matrix(
    caller: str,
    kind: str,
    verb: str,
    path: str,
    body: Any,
    success: int,
    anon_client: TestClient,
    session: Session,
    make_user: MakeUser,
) -> None:
    _seed_with_draft(session)
    headers = _headers(caller, session, make_user)
    if body == "bundled":
        body = {"definition": _bundled()}
    elif body == "minimal":
        body = {"definition": minimal_definition()}

    resp = anon_client.request(verb, path, json=body, headers=headers)

    expected = {"read": READ_EXPECTED, "draft": DRAFT_EXPECTED}.get(kind) or _write_expected(
        success
    )
    assert resp.status_code == expected[caller], resp.text


def test_import_list_and_read(client: TestClient) -> None:
    resp = client.post("/api/methods/import", json={"definition": minimal_definition()})
    assert resp.status_code == 201
    body = resp.json()
    assert (body["method_key"], body["version"], body["status"]) == ("idea-check", 1, "draft")
    assert body["created_by_name"] == "Test User"
    assert body["definition"]["meta"]["key"] == "idea-check"
    assert {"severity", "code", "message", "path"} == set(body["issues"][0])

    listed = client.get("/api/methods").json()
    assert [(m["key"], m["version_count"], m["project_count"]) for m in listed] == [
        ("idea-check", 1, 0)
    ]
    assert listed[0]["published_version"] is None
    assert listed[0]["draft_version"]["version"] == 1
    assert client.get("/api/methods/idea-check/published").status_code == 404
    assert client.get("/api/methods/missing").status_code == 404
    assert client.get("/api/methods/idea-check/versions/7").status_code == 404


def test_import_with_publish_and_then_a_draft_over_it(client: TestClient) -> None:
    published = client.post(
        "/api/methods/import", json={"definition": minimal_definition(), "publish": True}
    ).json()
    assert published["status"] == "published"
    assert published["published_by_name"] == "Test User"

    first = client.post(
        "/api/methods/import", json={"definition": minimal_definition(name="Second")}
    ).json()
    second = client.post(
        "/api/methods/import", json={"definition": minimal_definition(name="Third")}
    ).json()

    assert (first["version"], second["version"], second["status"]) == (2, 2, "draft")
    detail = client.get("/api/methods/idea-check").json()
    assert [(v["version"], v["status"]) for v in detail["versions"]] == [
        (2, "draft"),
        (1, "published"),
    ]
    assert detail["name"] == "Idea check"
    assert client.get("/api/methods/idea-check/published").json()["version"] == 1


def test_import_with_publish_refuses_errors(client: TestClient) -> None:
    resp = client.post(
        "/api/methods/import", json={"definition": broken_definition(), "publish": True}
    )

    assert resp.status_code == 409
    body = resp.json()
    assert "detail" in body
    assert any(issue["code"] == "no_end_states" for issue in body["issues"])
    detail = client.get("/api/methods/idea-check").json()
    assert detail["published_version"] is None
    assert detail["draft_version"]["version"] == 1


def test_publish_refuses_errors(client: TestClient) -> None:
    client.post("/api/methods/import", json={"definition": broken_definition()})

    resp = client.post("/api/methods/idea-check/versions/1/publish", json={})

    assert resp.status_code == 409
    assert any(issue["severity"] == "error" for issue in resp.json()["issues"])


def test_draft_publish_cycle_keeps_published_versions_immutable(client: TestClient) -> None:
    client.post("/api/methods/import", json={"definition": minimal_definition(), "publish": True})
    v1 = client.get("/api/methods/idea-check/versions/1").json()["definition"]

    renamed = minimal_definition(name="Idea check two")
    put = client.put("/api/methods/idea-check/draft", json={"definition": renamed})
    assert (put.status_code, put.json()["version"]) == (200, 2)
    assert client.get("/api/methods/idea-check/versions/1").json()["definition"] == v1

    resp = client.post("/api/methods/idea-check/versions/2/publish", json={"change_summary": "x"})
    assert resp.status_code == 200
    assert resp.json()["change_summary"] == "x"
    assert client.get("/api/methods/idea-check/versions/1").json()["status"] == "retired"
    assert client.get("/api/methods").json()[0]["name"] == "Idea check two"
    assert client.post("/api/methods/idea-check/versions/1/publish").status_code == 409
    assert client.post("/api/methods/idea-check/versions/2/publish").status_code == 409

    third = client.put("/api/methods/idea-check/draft", json={"definition": renamed}).json()
    assert third["version"] == 3
    assert client.delete("/api/methods/idea-check/draft").status_code == 204
    assert client.delete("/api/methods/idea-check/draft").status_code == 404


def test_put_draft_refuses_another_key_and_schema_errors(client: TestClient) -> None:
    client.post("/api/methods/import", json={"definition": minimal_definition()})

    mismatch = client.put(
        "/api/methods/idea-check/draft", json={"definition": minimal_definition("other")}
    )
    bad = minimal_definition()
    bad["phases"][0]["unknown"] = 1
    invalid = client.put("/api/methods/idea-check/draft", json={"definition": bad})

    assert mismatch.status_code == 422
    assert mismatch.json()["detail"][0]["path"] == "meta.key"
    assert invalid.status_code == 422
    assert invalid.json()["detail"] == [
        {"path": "phases.0.unknown", "message": "Extra inputs are not permitted"}
    ]
    assert client.put("/api/methods/nope/draft", json={"definition": bad}).status_code == 404


def test_validate_returns_issues_and_comparison(client: TestClient) -> None:
    fresh = client.post("/api/methods/validate", json={"definition": minimal_definition()})
    assert fresh.status_code == 200
    assert fresh.json()["method_exists"] is False
    assert fresh.json()["comparison"] is None
    assert any(i["code"] == "authority_unbound" for i in fresh.json()["issues"])

    client.post("/api/methods/import", json={"definition": minimal_definition(), "publish": True})
    changed = minimal_definition()
    changed["end_states"].pop()
    changed["phases"][0]["checkpoints"][0]["outcomes"].pop()
    resp = client.post("/api/methods/validate", json={"definition": changed}).json()

    assert resp["method_exists"] is True
    assert resp["comparison"]["compatible"] is False
    assert any(c["breaking"] for c in resp["comparison"]["changes"])
    assert set(resp["comparison"]["changes"][0]) == {"kind", "path", "breaking", "message"}


def test_validate_schema_error_is_422_with_paths(client: TestClient) -> None:
    resp = client.post("/api/methods/validate", json={"definition": {"schema_version": 1}})

    assert resp.status_code == 422
    assert {"path": "meta", "message": "Field required"} in resp.json()["detail"]


def test_export_round_trips_through_import(client: TestClient) -> None:
    client.post("/api/methods/import", json={"definition": minimal_definition(), "publish": True})

    resp = client.get("/api/methods/idea-check/versions/1/export")

    assert resp.status_code == 200
    assert (
        resp.headers["content-disposition"]
        == 'attachment; filename="idea-check-v1.nodus-method.json"'
    )
    document = resp.json()
    assert document["format"] == "nodus.method"
    assert document["exported_at"]
    assert document["nodus_version"]
    imported = client.post("/api/methods/import", json={"definition": document})
    assert imported.status_code == 201
    v1 = client.get("/api/methods/idea-check/versions/1").json()["definition"]
    assert imported.json()["definition"] == v1


def test_bindings(client: TestClient, session: Session) -> None:
    assert client.get("/api/methods/idea-check/bindings").status_code == 404
    client.post("/api/methods/import", json={"definition": minimal_definition()})
    team = create_team(session, "Decision board")

    listed = client.get("/api/methods/idea-check/bindings").json()
    assert listed == [
        {
            "authority_key": "owner",
            "label": "Owner",
            "kind": "role",
            "team_id": None,
            "team_name": None,
        },
        {
            "authority_key": "board",
            "label": "Board",
            "kind": "team",
            "team_id": None,
            "team_name": None,
        },
    ]

    bound = client.put(
        "/api/methods/idea-check/bindings",
        json={"bindings": [{"authority_key": "board", "team_id": str(team.id)}]},
    )
    assert bound.status_code == 200
    assert bound.json()[1]["team_name"] == "Decision board"
    issues = client.get("/api/methods/idea-check/versions/1").json()["issues"]
    assert not [i for i in issues if i["code"] == "authority_unbound"]

    role = client.put(
        "/api/methods/idea-check/bindings",
        json={"bindings": [{"authority_key": "owner", "team_id": str(team.id)}]},
    )
    assert role.status_code == 422

    refused = client.delete(f"/api/teams/{team.id}")
    assert refused.status_code == 409
    assert "Team is bound to authority 'Board' of method 'Idea check'" in refused.json()["detail"]

    cleared = client.put(
        "/api/methods/idea-check/bindings",
        json={"bindings": [{"authority_key": "board", "team_id": None}]},
    )
    assert cleared.json()[1]["team_id"] is None
    assert client.delete(f"/api/teams/{team.id}").status_code == 204


NOTES = {
    "meta": "Note on the method",
    "phase": "Note on the phase",
    "step": "Note on the step",
    "checkpoint": "Note on the checkpoint",
    "questionnaire": "Note on the self-assessment",
}


def _publish_with_notes(session: Session) -> None:
    data = _bundled()
    data["meta"]["editor_note"] = NOTES["meta"]
    exploration = data["phases"][1]
    exploration["editor_note"] = NOTES["phase"]
    exploration["steps"][0]["editor_note"] = NOTES["step"]
    exploration["checkpoints"][0]["editor_note"] = NOTES["checkpoint"]
    data["questionnaires"][0]["editor_note"] = NOTES["questionnaire"]
    svc.import_definition(session, svc.parse_document(data), publish=True)


@pytest.mark.parametrize("caller", ["reader", "writer", "admin"])
def test_editor_notes_reach_admins_only(
    caller: str, anon_client: TestClient, session: Session, make_user: MakeUser
) -> None:
    _publish_with_notes(session)
    headers = _headers(caller, session, make_user)

    published = anon_client.get(f"{BASE}/published", headers=headers)
    version = anon_client.get(f"{BASE}/versions/1", headers=headers)
    export = anon_client.get(f"{BASE}/versions/1/export", headers=headers)

    for resp in (published, version, export):
        assert resp.status_code == 200
        assert all((note in resp.text) is (caller == "admin") for note in NOTES.values())
        assert ("editor_note" in resp.text) is (caller == "admin")
    definition = version.json()["definition"]
    assert definition["meta"]["overview"]
    assert definition["phases"][1]["help"]
    assert svc.parse_document(export.json()).meta.overview == definition["meta"]["overview"]


def test_editor_notes_stay_off_project_screens(
    anon_client: TestClient, session: Session, make_user: MakeUser
) -> None:
    from app.services import projects as project_service

    _publish_with_notes(session)
    headers = _headers("reader", session, make_user)
    owner, _ = make_user(role=UserRole.Writer)
    project = project_service.create_project(
        session, owner, project_service.ProjectInput(title="Sensor pilot", method_key=BUNDLED_KEY)
    )

    paths = [
        "/api/funnel/projects",
        f"/api/funnel/projects/{project.identifier}",
        f"/api/funnel/projects/{project.identifier}/events",
        "/api/funnel/proposals/intake",
    ]
    for path in paths:
        resp = anon_client.get(path, headers=headers)
        assert resp.status_code == 200, (path, resp.text)
        assert "editor_note" not in resp.text
        assert not any(note in resp.text for note in NOTES.values())


def test_reader_sees_published_and_retired_versions_but_not_the_draft(
    anon_client: TestClient, session: Session, make_user: MakeUser
) -> None:
    _seed_with_draft(session)
    svc.publish_version(session, svc.get_method(session, BUNDLED_KEY), 2)
    data = _bundled()
    data["meta"]["name"] = "Third"
    svc.save_draft(session, svc.get_method(session, BUNDLED_KEY), svc.parse_document(data))
    headers = _headers("reader", session, make_user)

    statuses = {
        n: anon_client.get(f"{BASE}/versions/{n}", headers=headers).status_code for n in (1, 2, 3)
    }

    assert statuses == {1: 200, 2: 200, 3: 404}
    assert anon_client.get(f"{BASE}/versions/3/export", headers=headers).status_code == 404
    detail = anon_client.get(BASE, headers=headers).json()
    assert detail["draft_version"] is None
    assert [v["version"] for v in detail["versions"]] == [2, 1]
    summary = next(m for m in anon_client.get("/api/methods", headers=headers).json())
    assert summary["draft_version"] is None
    assert summary["version_count"] == 2
    admin_headers = _headers("admin", session, make_user)
    admin_detail = anon_client.get(BASE, headers=admin_headers).json()
    assert admin_detail["draft_version"]["version"] == 3
    assert [v["version"] for v in admin_detail["versions"]] == [3, 2, 1]
