"""Replacing the person in a role: one transaction, header sync, permission, open submissions."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.person import Person
from app.models.project import ProjectEvent, ProjectRoleAssignment
from tests.decision_helpers import DW, decision_world

ROLE = "business-owner"


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def dw(session: Session, anon_client: TestClient) -> DW:
    return decision_world(session, anon_client)


def _rows(dw: DW, role_key: str = ROLE) -> list[ProjectRoleAssignment]:
    dw.session.expire_all()
    rows = dw.session.exec(
        select(ProjectRoleAssignment)
        .where(ProjectRoleAssignment.project_id == dw.project.id)
        .where(ProjectRoleAssignment.role_key == role_key)
    ).all()
    return sorted(rows, key=lambda r: r.created_at)


def _person_for(dw: DW, who: str) -> Person:
    person = Person(full_name=f"{who.title()} Profile", company="Org", user_id=dw.users[who].id)
    dw.session.add(person)
    dw.session.commit()
    dw.session.refresh(person)
    return person


def _replace(dw: DW, who: str, row: ProjectRoleAssignment, **body: Any) -> Any:
    return dw.call(
        who,
        "PUT",
        f"/projects/{dw.project.identifier}/roles/{row.id}",
        {"role_key": row.role_key} | body,
    )


def test_replacing_the_business_owner_keeps_the_header_in_step(dw: DW) -> None:
    (row,) = _rows(dw)
    other = _person_for(dw, "outsider")
    response = _replace(dw, "owner", row, person_id=str(other.id))
    assert response.status_code == 200, response.text
    (after,) = _rows(dw)
    assert (after.id, after.person_id, after.name) == (row.id, other.id, other.full_name)
    assert dw.refresh().business_owner_name == other.full_name
    assert dw.project.business_owner_person_id == other.id
    assert response.json()["business_owner"]["name"] == other.full_name
    events = dw.session.exec(
        select(ProjectEvent)
        .where(ProjectEvent.project_id == dw.project.id)
        .where(ProjectEvent.kind == "role_replaced")
    ).all()
    assert len(events) == 1
    assert "Bea Owner" in events[0].summary


def test_replacing_a_later_holder_leaves_the_header(dw: DW) -> None:
    assert (
        dw.call(
            "owner",
            "POST",
            f"/projects/{dw.project.identifier}/roles",
            {"role_key": ROLE, "name": "Second"},
        ).status_code
        == 200
    )
    first, second = _rows(dw)
    assert _replace(dw, "owner", second, name="Third").status_code == 200
    assert [r.name for r in _rows(dw)] == ["Bea Owner", "Third"]
    assert dw.refresh().business_owner_name == "Bea Owner"


def test_replacing_needs_the_same_permission_as_adding(dw: DW) -> None:
    (row,) = _rows(dw)
    assert _replace(dw, "editor", row, name="Someone").status_code == 403
    assert _replace(dw, "outsider", row, name="Someone").status_code == 403
    assert _replace(dw, "admin", row, name="Someone").status_code == 200
    sponsor = dw.call(
        "owner",
        "POST",
        f"/projects/{dw.project.identifier}/roles",
        {"role_key": "sponsor", "name": "Sam"},
    )
    assert sponsor.status_code == 200
    (sponsor_row,) = _rows(dw, "sponsor")
    assert _replace(dw, "editor", sponsor_row, name="Sue").status_code == 200
    assert [r.name for r in _rows(dw, "sponsor")] == ["Sue"]


def test_replacing_refuses_another_role_and_unknown_rows(dw: DW) -> None:
    (row,) = _rows(dw)
    response = _replace(dw, "owner", row, role_key="sponsor", name="Sam")
    assert response.status_code == 422
    path = f"/projects/{dw.project.identifier}/roles/00000000-0000-0000-0000-000000000000"
    response = dw.call("owner", "PUT", path, {"role_key": ROLE, "name": "Sam"})
    assert response.status_code == 404
    assert _replace(dw, "owner", row).status_code == 422
    assert [r.name for r in _rows(dw)] == ["Bea Owner"]


def test_a_writer_cannot_name_themselves_for_a_deciding_role(dw: DW) -> None:
    (row,) = _rows(dw)
    response = _replace(dw, "owner", row, user_id=str(dw.users["owner"].id))
    assert response.status_code == 403


def test_an_open_submission_waits_for_the_new_holder(dw: DW) -> None:
    dw.to_phase("owned")
    assert dw.submit("owner-gate").status_code == 201
    waiting = dw.detail("bo_user")["next_step"]["waiting"]
    assert (waiting["caller_role"], waiting["decider_names"]) == ("decider", ["Bea Owner"])
    (row,) = _rows(dw)
    other = _person_for(dw, "outsider")
    assert _replace(dw, "owner", row, person_id=str(other.id)).status_code == 200
    assert dw.detail("bo_user")["next_step"]["waiting"]["caller_role"] == "none"
    waiting = dw.detail("outsider")["next_step"]["waiting"]
    assert (waiting["caller_role"], waiting["decider_names"]) == ("decider", [other.full_name])
    assert dw.decide("bo_user", key="owner-gate").status_code == 403
    assert dw.decide("outsider", key="owner-gate").status_code == 201
