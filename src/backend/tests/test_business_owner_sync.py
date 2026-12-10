"""The header business owner and the business-owner role assignments stay in step."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.person import Person
from app.models.project import ProjectRoleAssignment
from app.services import projects as svc
from app.services.projects import Definitions
from tests.decision_helpers import DW, decision_world

ROLE = "business-owner"


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def dw(session: Session, anon_client: TestClient) -> DW:
    return decision_world(session, anon_client)


def _linked_person(dw: DW, who: str) -> Person:
    person = Person(full_name=f"{who} profile", company="Org", user_id=dw.users[who].id)
    dw.session.add(person)
    dw.session.commit()
    dw.session.refresh(person)
    return person


def _rows(dw: DW, role_key: str = ROLE) -> list[ProjectRoleAssignment]:
    dw.session.expire_all()
    return list(
        dw.session.exec(
            select(ProjectRoleAssignment)
            .where(ProjectRoleAssignment.project_id == dw.project.id)
            .where(ProjectRoleAssignment.role_key == role_key)
        ).all()
    )


def _patch(dw: DW, who: str, body: dict[str, Any]) -> Any:
    return dw.call(who, "PATCH", f"/projects/{dw.project.identifier}", body)


def _add(dw: DW, who: str, **body: Any) -> Any:
    return dw.call(
        who, "POST", f"/projects/{dw.project.identifier}/roles", {"role_key": ROLE} | body
    )


def _owner_gate(dw: DW) -> dict[str, Any]:
    return dw.detail("owner")["current_phase"]["checkpoints"][0]


def test_header_change_replaces_role_rows_and_moves_the_decision(dw: DW) -> None:
    stale = svc.add_role(
        dw.session,
        dw.project,
        dw.users["admin"],
        Definitions(dw.session),
        role_key=ROLE,
        user_id=dw.users["bo_user"].id,
    )
    other = _linked_person(dw, "outsider")
    assert _patch(dw, "owner", {"business_owner_person_id": str(other.id)}).status_code == 200
    rows = _rows(dw)
    assert [(r.person_id, r.name) for r in rows] == [(other.id, other.full_name)]
    assert stale.id not in {r.id for r in rows}
    dw.to_phase("owned")
    assert dw.submit("owner-gate").status_code == 201
    assert dw.decide("bo_user", key="owner-gate").status_code == 403
    assert dw.decide("outsider", key="owner-gate").status_code == 201


def test_clearing_the_header_clears_the_rows(dw: DW) -> None:
    assert _add(dw, "owner", user_id=str(dw.users["outsider"].id)).status_code == 200
    assert _patch(dw, "owner", {"business_owner_person_id": None}).status_code == 200
    assert _rows(dw) == []
    assert dw.refresh().business_owner_name is None


def test_adding_and_removing_roles_updates_the_header(dw: DW) -> None:
    outsider = dw.users["outsider"]
    assert _add(dw, "owner", user_id=str(outsider.id)).status_code == 200
    assert dw.refresh().business_owner_name == f"{outsider.first_name} {outsider.last_name}".strip()
    assert dw.project.business_owner_person_id is None
    first_name = dw.project.business_owner_name
    assert _add(dw, "admin", name="Second Holder").status_code == 200
    assert dw.refresh().business_owner_name == first_name
    first, second = sorted(_rows(dw), key=lambda r: r.created_at)
    path = f"/projects/{dw.project.identifier}/roles/{first.id}"
    assert dw.call("owner", "DELETE", path).status_code == 200
    assert dw.refresh().business_owner_name == "Second Holder"
    path = f"/projects/{dw.project.identifier}/roles/{second.id}"
    assert dw.call("owner", "DELETE", path).status_code == 200
    assert dw.refresh().business_owner_name is None


def test_other_roles_do_not_touch_the_header(dw: DW) -> None:
    before = dw.project.business_owner_name
    assert _add(dw, "owner", name="Sponsor Sam", role_key="sponsor").status_code == 200
    assert dw.refresh().business_owner_name == before


def test_free_text_owner_is_recorded_on_behalf(dw: DW) -> None:
    assert (
        _patch(
            dw, "owner", {"business_owner_person_id": None, "business_owner_name": "Ext Partner"}
        ).status_code
        == 200
    )
    rows = _rows(dw)
    assert [(r.person_id, r.name) for r in rows] == [(None, "Ext Partner")]
    dw.to_phase("owned")
    assert dw.submit("owner-gate").status_code == 201
    assert dw.decide("bo_user", key="owner-gate").status_code == 403
    assert dw.decide("writer", key="owner-gate").status_code == 422
    done = dw.decide("writer", key="owner-gate", on_behalf="Ext Partner, by mail")
    assert done.status_code == 201


def test_method_without_the_role_is_unchanged(dw: DW, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(svc, "BUSINESS_OWNER_ROLE_KEYS", frozenset({"not-in-method"}))
    other = _linked_person(dw, "outsider")
    assert _patch(dw, "owner", {"business_owner_person_id": str(other.id)}).status_code == 200
    assert _rows(dw) == []
    assert dw.refresh().business_owner_person_id == other.id


def test_view_says_whether_the_business_owner_can_decide(dw: DW) -> None:
    assert dw.detail("owner")["business_owner_decision"] == {"has_account": True}
    dw.person.user_id = None
    dw.session.add(dw.person)
    dw.session.commit()
    assert dw.detail("owner")["business_owner_decision"] == {"has_account": False}
    assert (
        _patch(
            dw, "owner", {"business_owner_person_id": None, "business_owner_name": "Ext Partner"}
        ).status_code
        == 200
    )
    assert dw.detail("owner")["business_owner_decision"] == {"has_account": False}
    assert _patch(dw, "owner", {"business_owner_person_id": None}).status_code == 200
    assert dw.detail("owner")["business_owner_decision"] is None


def test_checkpoint_view_flags_deciders_before_submission(dw: DW) -> None:
    dw.to_phase("owned")

    def flags(who: str) -> tuple[bool, bool, bool]:
        gate = dw.detail(who)["current_phase"]["checkpoints"][0]
        return gate["decider_after_submit"], gate["can_submit"], gate["can_decide"]

    assert flags("bo_user") == (True, False, False)
    assert flags("outsider") == (False, False, False)
    assert flags("editor") == (False, True, False)
    assert flags("admin")[2] is True
    assert dw.submit("owner-gate").status_code == 201
    assert dw.detail("bo_user")["current_phase"]["checkpoints"][0]["decider_after_submit"] is False
