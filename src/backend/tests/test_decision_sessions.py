"""Decision sessions: a team's agenda of open submissions, decided in order."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.project import CheckpointAttempt, Project
from app.services import projects as svc
from tests.decision_helpers import DW, decision_world


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def dw(session: Session, anon_client: TestClient) -> DW:
    return decision_world(session, anon_client)


def _second_project(dw: DW, title: str = "Partner") -> Project:
    project = svc.create_project(
        dw.session,
        dw.users["owner"],
        svc.ProjectInput(title=title, method_key="deck", track_key="beta"),
    )
    svc.add_editor(dw.session, project, dw.users["owner"], dw.users["editor"].id)
    return project


def _submit(dw: DW, project: Project, key: str = "board-gate") -> str:
    response = dw.call(
        "editor",
        "POST",
        f"/projects/{project.identifier}/checkpoints/{key}/submit",
        {"recommendation": "Decide please"},
    )
    assert response.status_code == 201, response.text
    attempt = dw.session.exec(
        select(CheckpointAttempt)
        .where(CheckpointAttempt.project_id == project.id)
        .where(CheckpointAttempt.status == "open")
    ).one()
    return str(attempt.id)


def _create(dw: DW, who: str, attempt_ids: list[str], team_id: Any = None) -> Any:
    return dw.call(
        who,
        "POST",
        "/sessions",
        {
            "title": "December board",
            "held_on": "2026-12-04",
            "team_id": str(team_id or dw.board.id),
            "attempt_ids": attempt_ids,
        },
    )


def test_members_create_a_session_with_its_items(dw: DW) -> None:
    attempt = _submit(dw, dw.project)
    for who in ("outsider", "security_member", "editor"):
        assert _create(dw, who, [attempt]).status_code == 403, who
    response = _create(dw, "board_member", [attempt])
    assert response.status_code == 201
    body = response.json()
    assert body["team"]["name"] == "Decision board"
    assert body["item_count"] == 1 and body["decided_count"] == 0
    assert body["can_manage"] is True
    item = body["items"][0]
    assert item["position"] == 1
    assert item["attempt"]["id"] == attempt
    assert item["attempt"]["session_id"] == body["id"]
    assert item["attempt"]["snapshot"]["phase_key"] == "start"
    assert dw.call("outsider", "GET", f"/sessions/{body['id']}").json()["can_manage"] is False
    assert _create(dw, "admin", []).status_code == 201


def test_only_the_teams_open_submissions_join(dw: DW) -> None:
    dw.to_phase("owned")
    owner_attempt = _submit(dw, dw.project, "owner-gate")
    assert _create(dw, "board_member", [owner_attempt]).status_code == 422
    other = _second_project(dw)
    attempt = _submit(dw, other)
    first = _create(dw, "board_member", [attempt]).json()
    second = _create(dw, "board_member2", [attempt])
    assert second.status_code == 409
    dw.call("board_member", "POST", f"/sessions/{first['id']}/close")
    assert _create(dw, "board_member2", [attempt]).status_code == 201


def test_decisions_in_a_session_and_closing(dw: DW) -> None:
    first = _submit(dw, dw.project)
    other = _second_project(dw)
    second = _submit(dw, other)
    created = _create(dw, "board_member", []).json()
    sid = created["id"]
    reordered = dw.call(
        "board_member", "PUT", f"/sessions/{sid}/items", {"attempt_ids": [second, first]}
    )
    assert [i["attempt"]["id"] for i in reordered.json()["items"]] == [second, first]
    assert (
        dw.call("outsider", "PUT", f"/sessions/{sid}/items", {"attempt_ids": []}).status_code == 403
    )
    decided = dw.call(
        "board_member",
        "POST",
        f"/projects/{other.identifier}/checkpoints/board-gate/decisions",
        {"outcome_key": "go", "session_id": sid, "vote_for": 4},
    )
    assert decided.status_code == 201
    assert decided.json()["decisions"][0]["session_id"] == sid
    detail = dw.call("board_member", "GET", f"/sessions/{sid}").json()
    assert detail["decided_count"] == 1
    assert detail["items"][0]["attempt"]["status"] == "decided"
    removing = dw.call("board_member", "PUT", f"/sessions/{sid}/items", {"attempt_ids": [first]})
    assert removing.status_code == 409
    patched = dw.call("board_member", "PATCH", f"/sessions/{sid}", {"notes": "Quorum met"})
    assert patched.json()["notes"] == "Quorum met"
    closed = dw.call("board_member", "POST", f"/sessions/{sid}/close").json()
    assert closed["closed_at"] is not None and closed["can_manage"] is False
    assert dw.call("board_member", "POST", f"/sessions/{sid}/close").status_code == 409
    late = dw.call(
        "board_member",
        "POST",
        f"/projects/{dw.project.identifier}/checkpoints/board-gate/decisions",
        {"outcome_key": "go", "session_id": sid},
    )
    assert late.status_code == 409


def test_deciding_with_a_session_adds_the_item(dw: DW) -> None:
    attempt = _submit(dw, dw.project)
    sid = _create(dw, "board_member", []).json()["id"]
    dw.call(
        "board_member",
        "POST",
        f"/projects/{dw.project.identifier}/checkpoints/board-gate/decisions",
        {"outcome_key": "go", "session_id": sid},
    )
    detail = dw.call("board_member", "GET", f"/sessions/{sid}").json()
    assert [i["attempt"]["id"] for i in detail["items"]] == [attempt]


def test_paired_projects_are_adjacent(dw: DW) -> None:
    middle = _second_project(dw, "Unrelated")
    partner = _second_project(dw, "Partner")
    svc.add_relation(
        dw.session, dw.project, dw.users["owner"], to_identifier=partner.identifier, kind="paired"
    )
    ids = [_submit(dw, dw.project), _submit(dw, middle), _submit(dw, partner)]
    body = _create(dw, "board_member", ids).json()
    order = [i["attempt"]["project"]["identifier"] for i in body["items"]]
    assert order == [dw.project.identifier, partner.identifier, middle.identifier]
    assert body["items"][0]["attempt"]["paired_with"] == [partner.identifier]
    agenda = dw.call("board_member", "GET", "/up-for-decision").json()["items"]
    identifiers = [a["project"]["identifier"] for a in agenda]
    assert identifiers.index(partner.identifier) == identifiers.index(dw.project.identifier) + 1


def test_sessions_are_listed_newest_first(dw: DW) -> None:
    _create(dw, "board_member", [])
    later = dw.call(
        "board_member",
        "POST",
        "/sessions",
        {"title": "January", "held_on": "2027-01-10", "team_id": str(dw.board.id)},
    ).json()
    dw.call("board_member", "POST", f"/sessions/{later['id']}/close")
    listed = dw.call("outsider", "GET", "/sessions").json()["items"]
    assert [s["title"] for s in listed] == ["January", "December board"]
    open_only = dw.call("outsider", "GET", "/sessions?open=true").json()["items"]
    assert [s["title"] for s in open_only] == ["December board"]
    by_team = dw.call("outsider", "GET", f"/sessions?team_id={dw.security.id}").json()
    assert by_team["items"] == []
    assert (
        dw.call("outsider", "GET", "/sessions/00000000-0000-0000-0000-000000000000").status_code
        == 404
    )
