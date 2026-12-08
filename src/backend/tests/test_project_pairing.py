"""Adding a second stream: the paired project, its refusals, options and session order."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.project import CheckpointAttempt, Project, ProjectEvent, ProjectRelation
from app.services import grants, project_pairing
from app.services import methods as method_service
from app.services import projects as svc
from app.services.projects import ProjectConflictError, ProjectForbiddenError
from tests.decision_helpers import DW, decision_world
from tests.portfolio_helpers import PW, portfolio_world
from tests.project_helpers import LOOP_KEY, loop_definition, new_project


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def pw(session: Session, anon_client: TestClient) -> PW:
    world = portfolio_world(session, anon_client)
    svc.update_project(
        session,
        world.project,
        world.users["writer"],
        {"track_key": "alpha", "division": "Operations", "business_owner_name": "Bea Business"},
        svc.Definitions(session),
    )
    return world


def _pair(pw: PW, who: str = "writer", **body: object) -> Any:
    return pw.call(
        who, "POST", f"/projects/{pw.project.identifier}/pair", {"track_key": "beta"} | body
    )


def test_pairing_creates_the_second_stream(session: Session, pw: PW) -> None:
    response = _pair(pw)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["identifier"] != pw.project.identifier
    assert body["title"] == "Grid sensor pilot (Beta)"
    assert (body["track_key"], body["phase_key"], body["status"]) == ("beta", "start", "active")
    assert (body["summary"], body["division"]) == ("Sensors on cables", "Operations")
    assert body["business_owner"]["name"] == "Bea Business"
    assert body["method"]["key"] == LOOP_KEY
    assert body["grants"]["owner"]["user_id"] == str(pw.users["writer"].id)
    assert body["pair_options"] == []
    assert [(r["kind"], r["other"]["identifier"]) for r in body["relations"]] == [
        ("paired", pw.project.identifier)
    ]
    source = pw.detail()
    assert source["pair_options"] == []
    assert source["relations"][0]["other"]["identifier"] == body["identifier"]
    kinds = {e.kind for e in session.exec(select(ProjectEvent)).all()}
    assert {"pair_added", "paired_from"} <= kinds


def test_a_given_title_is_used(pw: PW) -> None:
    body = _pair(pw, title="  Beta stream  ").json()
    assert body["title"] == "Beta stream"


def test_pair_options_follow_rights_and_state(session: Session, pw: PW) -> None:
    assert pw.detail("writer")["pair_options"] == [{"key": "beta", "label": "Beta"}]
    assert pw.detail("admin")["pair_options"] == [{"key": "beta", "label": "Beta"}]
    assert pw.detail("editor")["pair_options"] == []
    assert pw.detail("other_writer")["pair_options"] == []
    trackless = new_project(session, pw.users["writer"], title="No track")
    options = pw.detail("writer", trackless)["pair_options"]
    assert [o["key"] for o in options] == ["alpha", "beta"]
    svc.archive(session, trackless, pw.users["writer"])
    assert pw.detail("admin", trackless)["pair_options"] == []


def test_refusals(session: Session, pw: PW) -> None:
    for who, code in (("editor", 403), ("other_writer", 403), ("reader", 403), ("public", 403)):
        assert _pair(pw, who).status_code == code, who
    assert (
        pw.call(
            None, "POST", f"/projects/{pw.project.identifier}/pair", {"track_key": "beta"}
        ).status_code
        == 401
    )
    assert _pair(pw, track_key="alpha").status_code == 409
    assert _pair(pw, track_key="gamma").status_code == 409
    assert _pair(pw).status_code == 201
    assert _pair(pw).status_code == 409
    assert len(session.exec(select(ProjectRelation)).all()) == 1


def test_a_hand_made_pair_also_blocks(session: Session, pw: PW) -> None:
    other = new_project(session, pw.users["writer"], title="Partner")
    svc.add_relation(
        session, other, pw.users["writer"], to_identifier=pw.project.identifier, kind="paired"
    )
    assert pw.detail()["pair_options"] == []
    with pytest.raises(ProjectConflictError):
        project_pairing.add_pair(session, pw.project, pw.users["writer"], track_key="beta")


def test_a_method_with_one_track_cannot_pair(session: Session, pw: PW) -> None:
    single = loop_definition("single", "ONE")
    single["tracks"] = [{"key": "alpha", "label": "Alpha"}]
    for phase in single["phases"]:
        for step in phase["steps"]:
            step.pop("tracks", None)
    method_service.import_definition(session, method_service.parse_document(single), publish=True)
    project = new_project(session, pw.users["writer"], method_key="single", track_key="alpha")
    assert pw.detail("writer", project)["pair_options"] == []
    with pytest.raises(ProjectConflictError):
        project_pairing.add_pair(session, project, pw.users["writer"], track_key="beta")


def test_a_reader_editor_may_not_create(session: Session, pw: PW) -> None:
    with pytest.raises(ProjectForbiddenError):
        project_pairing.add_pair(session, pw.project, pw.users["editor"], track_key="beta")
    assert grants.user_level(session, "project", pw.project.id, pw.users["editor"]) == "editor"


@pytest.fixture
def dw(session: Session, anon_client: TestClient) -> DW:
    return decision_world(session, anon_client)


def _submit(dw: DW, project: Project) -> str:
    response = dw.call(
        "owner",
        "POST",
        f"/projects/{project.identifier}/checkpoints/board-gate/submit",
        {"recommendation": "Decide please"},
    )
    assert response.status_code == 201, response.text
    attempt = dw.session.exec(
        select(CheckpointAttempt)
        .where(CheckpointAttempt.project_id == project.id)
        .where(CheckpointAttempt.status == "open")
    ).one()
    return str(attempt.id)


def _other(dw: DW, title: str) -> Project:
    return svc.create_project(
        dw.session,
        dw.users["owner"],
        svc.ProjectInput(title=title, method_key="deck", track_key="beta"),
    )


def _session(dw: DW, attempt_ids: list[str]) -> dict[str, Any]:
    created = dw.call(
        "board_member",
        "POST",
        "/sessions",
        {
            "title": "Board",
            "held_on": "2026-12-10",
            "team_id": str(dw.board.id),
            "attempt_ids": attempt_ids,
        },
    )
    assert created.status_code == 201, created.text
    return created.json()


def _order(body: dict[str, Any]) -> list[str]:
    return [i["attempt"]["project"]["identifier"] for i in body["items"]]


def test_a_pair_made_here_is_adjacent_in_a_session(dw: DW) -> None:
    middle = _other(dw, "Unrelated")
    response = dw.call(
        "owner", "POST", f"/projects/{dw.project.identifier}/pair", {"track_key": "beta"}
    )
    assert response.status_code == 201, response.text
    partner = dw.session.exec(
        select(Project).where(Project.identifier == response.json()["identifier"])
    ).one()
    ids = [_submit(dw, partner), _submit(dw, middle), _submit(dw, dw.project)]
    assert _order(_session(dw, ids)) == [
        partner.identifier,
        dw.project.identifier,
        middle.identifier,
    ]


def test_a_pair_made_by_hand_in_either_direction_is_adjacent(dw: DW) -> None:
    middle = _other(dw, "Unrelated")
    partner = _other(dw, "Partner")
    svc.add_relation(
        dw.session, partner, dw.users["owner"], to_identifier=dw.project.identifier, kind="paired"
    )
    ids = [_submit(dw, dw.project), _submit(dw, middle), _submit(dw, partner)]
    body = _session(dw, ids)
    assert _order(body) == [dw.project.identifier, partner.identifier, middle.identifier]
    reordered = dw.call(
        "board_member",
        "PUT",
        f"/sessions/{body['id']}/items",
        {"attempt_ids": [ids[1], ids[2], ids[0]]},
    )
    assert reordered.status_code == 200, reordered.text
    assert _order(reordered.json()) == [
        middle.identifier,
        partner.identifier,
        dw.project.identifier,
    ]
