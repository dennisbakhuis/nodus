"""Who may hold and use a deciding role: profile links, relinks, on-behalf, editors, proposals."""

from __future__ import annotations

from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.person import Person
from app.models.project import ProjectEvent, ProjectRoleAssignment
from app.models.user import User, UserRole
from app.services import method_migration
from app.services import projects as svc
from app.services.projects import ProjectForbiddenError
from tests.decision_helpers import DW, decision_world, deck_definition, headers


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def dw(session: Session, anon_client: TestClient) -> DW:
    return decision_world(session, anon_client)


def _unlink(dw: DW) -> None:
    dw.person.user_id = None
    dw.session.add(dw.person)
    dw.session.commit()


def _link(client: TestClient, token: str, person: Person) -> int:
    return client.post(
        "/api/auth/me/profile/link", json={"person_id": str(person.id)}, headers=headers(token)
    ).status_code


class TestProfileLink:
    def test_cannot_claim_someone_elses_record(self, dw: DW) -> None:
        _unlink(dw)
        assert _link(dw.client, dw.tokens["outsider"], dw.person) == 403

    def test_cannot_claim_a_role_holder_even_with_the_same_name(
        self, dw: DW, make_user: Callable[..., tuple[User, str]]
    ) -> None:
        _unlink(dw)
        _, token = make_user(role=UserRole.Reader, first_name="Bea", last_name="Owner")
        assert _link(dw.client, token, dw.person) == 403

    def test_can_claim_own_record_without_a_role(
        self, session: Session, anon_client: TestClient, make_user: Callable[..., tuple[User, str]]
    ) -> None:
        person = Person(full_name="Cleo Clark", company="Org")
        session.add(person)
        session.commit()
        _, token = make_user(role=UserRole.Reader, first_name="Cleo", last_name="Clark")
        assert _link(anon_client, token, person) == 200

    def test_public_reader_cannot_claim(
        self, session: Session, anon_client: TestClient, make_user: Callable[..., tuple[User, str]]
    ) -> None:
        person = Person(full_name="Dan Doe", company="Org")
        session.add(person)
        session.commit()
        _, token = make_user(role=UserRole.PublicReader, first_name="Dan", last_name="Doe")
        assert _link(anon_client, token, person) == 403


class TestRelink:
    def test_writer_cannot_move_a_linked_person_to_another_account(self, dw: DW) -> None:
        response = dw.client.patch(
            f"/api/manage/persons/{dw.person.id}",
            json={"user_id": str(dw.users["writer"].id)},
            headers=headers(dw.tokens["writer"]),
        )
        assert response.status_code == 403

    def test_writer_cannot_link_an_unlinked_role_holder(self, dw: DW) -> None:
        _unlink(dw)
        response = dw.client.patch(
            f"/api/manage/persons/{dw.person.id}",
            json={"user_id": str(dw.users["writer"].id)},
            headers=headers(dw.tokens["writer"]),
        )
        assert response.status_code == 403

    def test_admin_can_relink(self, dw: DW) -> None:
        _unlink(dw)
        response = dw.client.patch(
            f"/api/manage/persons/{dw.person.id}",
            json={"user_id": str(dw.users["bo_user"].id)},
            headers=headers(dw.tokens["admin"]),
        )
        assert response.status_code == 200


def test_project_lead_cannot_record_on_behalf(dw: DW) -> None:
    _unlink(dw)
    dw.to_phase("owned")
    dw.submit("owner-gate")
    assert dw.decide("owner", key="owner-gate", on_behalf="Bea, by mail").status_code == 403
    assert dw.decide("writer", key="owner-gate", on_behalf="Bea, by mail").status_code == 201


class TestEditorsDuringADecision:
    def test_lead_cannot_make_a_reviewer_editor_while_a_decision_is_open(self, dw: DW) -> None:
        dw.submit()
        with pytest.raises(ProjectForbiddenError):
            svc.add_editor(dw.session, dw.project, dw.users["owner"], dw.users["board_member"].id)

    def test_admin_still_can(self, dw: DW) -> None:
        dw.submit()
        svc.add_editor(dw.session, dw.project, dw.users["admin"], dw.users["board_member"].id)

    def test_editor_can_remove_their_own_grant(self, dw: DW) -> None:
        response = dw.call(
            "editor",
            "DELETE",
            f"/projects/{dw.project.identifier}/editors/{dw.users['editor'].id}",
        )
        assert response.status_code in (200, 204)


def test_method_upgrade_unlinks_self_named_holders_of_a_new_deciding_role(dw: DW) -> None:
    owner = dw.users["owner"]
    dw.session.add(
        ProjectRoleAssignment(
            project_id=dw.project.id, role_key="sponsor", user_id=owner.id, name="Olly Owner"
        )
    )
    dw.session.commit()
    before = deck_definition()
    after = deck_definition()
    after["authorities"].append(
        {"key": "sponsor-auth", "label": "Sponsor", "kind": "role", "role_key": "sponsor"}
    )
    from app.schemas.method import MethodDefinition

    method_migration._release_self_named_holders(
        dw.session,
        dw.project,
        MethodDefinition.model_validate(before),
        MethodDefinition.model_validate(after),
        dw.users["admin"],
    )
    dw.session.commit()
    row = dw.session.exec(
        select(ProjectRoleAssignment).where(ProjectRoleAssignment.role_key == "sponsor")
    ).one()
    assert row.user_id is None and row.name == "Olly Owner"
    events = dw.session.exec(
        select(ProjectEvent).where(ProjectEvent.kind == method_migration.HOLDER_RELEASED_EVENT)
    ).all()
    assert len(events) == 1


def test_writer_cannot_merge_their_person_into_a_role_holder(dw: DW) -> None:
    _unlink(dw)
    own = Person(full_name="Wendy Writer", company="Org", user_id=dw.users["writer"].id)
    dw.session.add(own)
    dw.session.commit()
    response = dw.client.post(
        f"/api/manage/persons/{own.id}/merge",
        json={"target_id": str(dw.person.id)},
        headers=headers(dw.tokens["writer"]),
    )
    assert response.status_code == 403


def test_editor_cannot_step_down_while_a_checkpoint_is_open(dw: DW) -> None:
    dw.submit()
    with pytest.raises(ProjectForbiddenError):
        svc.remove_editor(
            dw.session, dw.project, dw.users["board_editor"], dw.users["board_editor"].id
        )
