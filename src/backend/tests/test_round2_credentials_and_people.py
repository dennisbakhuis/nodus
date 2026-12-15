"""Second audit round: suspension reasons, throttle memory, profile adoption, bodies, people."""

from collections.abc import Callable
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlmodel import Session

from app.models.api_key import ApiKey, ApiKeySuspension
from app.models.person import Person
from app.models.user import User, UserRole
from app.services import credentials, login_throttle
from app.services.persons import ensure_person_for_user
from tests.decision_helpers import decision_world, headers


def _key(session: Session, owner: User, creator: User) -> ApiKey:
    key = ApiKey(
        token_hash=f"h-{owner.id}",
        token_prefix="ntr_",
        user_id=owner.id,
        name="k",
        created_by_user_id=creator.id,
    )
    session.add(key)
    session.commit()
    return key


class TestSuspensionReasons:
    def test_a_key_stays_suspended_while_any_reason_remains(
        self, session: Session, make_user: Callable[..., tuple[User, str]]
    ) -> None:
        creator, _ = make_user(role=UserRole.Admin)
        owner, _ = make_user(role=UserRole.Writer)
        key = _key(session, owner, creator)
        credentials.suspend_owned_keys(session, owner.id, ApiKeySuspension.OwnerInactive)
        credentials.suspend_keys_created_for_others(session, creator.id)
        credentials.lift_suspension(session, ApiKeySuspension.OwnerInactive, user_id=owner.id)
        session.commit()
        session.refresh(key)
        assert key.suspended_at is not None
        assert credentials.suspension_reasons(key) == {"creator_lost_admin"}

    def test_creator_and_owner_entra_loss_are_separate(
        self, session: Session, make_user: Callable[..., tuple[User, str]]
    ) -> None:
        from app.services.entra_access import _suspend, restore_entra_access

        creator, _ = make_user(role=UserRole.Admin)
        owner, _ = make_user(role=UserRole.Writer)
        key = _key(session, owner, creator)
        _suspend(session, owner)
        restore_entra_access(session, creator)
        session.commit()
        session.refresh(key)
        assert key.suspended_at is not None
        assert credentials.suspension_reasons(key) == {"entra_access_lost"}


def test_throttle_table_stays_bounded() -> None:
    throttle = login_throttle.LoginThrottle(clock=lambda: 1000.0)
    with patch.object(login_throttle, "MAX_TRACKED_KEYS", 50):
        for i in range(200):
            throttle.admit(f"account:user-{i}", 5)
        assert throttle.tracked() <= 50


def test_login_refuses_an_oversized_username(anon_client: TestClient) -> None:
    response = anon_client.post("/api/auth/login", json={"username": "x" * 300, "password": "p"})
    assert response.status_code == 422


class TestProfileAdoption:
    def test_adoption_skips_a_role_holder(
        self, session: Session, anon_client: TestClient, make_user: Callable[..., tuple[User, str]]
    ) -> None:
        dw = decision_world(session, anon_client)
        dw.person.user_id = None
        session.add(dw.person)
        session.commit()
        user, _ = make_user(role=UserRole.Reader, first_name="Bea", last_name="Owner")
        person = ensure_person_for_user(session, user, adopt_match=True)
        assert person.id != dw.person.id

    def test_public_reader_does_not_adopt(
        self, session: Session, make_user: Callable[..., tuple[User, str]]
    ) -> None:
        match = Person(full_name="Pam Public", company="Org")
        session.add(match)
        session.commit()
        user, _ = make_user(role=UserRole.PublicReader, first_name="Pam", last_name="Public")
        person = ensure_person_for_user(session, user, adopt_match=True)
        assert person.id != match.id

    def test_candidates_are_empty_for_public_readers(
        self, session: Session, anon_client: TestClient, make_user: Callable[..., tuple[User, str]]
    ) -> None:
        session.add(Person(full_name="Pat Public", company="Org", email="p@example.com"))
        session.commit()
        _, token = make_user(role=UserRole.PublicReader, first_name="Pat", last_name="Public")
        response = anon_client.get("/api/auth/me/profile/candidates", headers=headers(token))
        assert response.status_code == 200 and response.json() == []


class TestRoleHolderPeople:
    def test_writer_cannot_delete_a_role_holder(
        self, session: Session, anon_client: TestClient
    ) -> None:
        dw = decision_world(session, anon_client)
        response = anon_client.delete(
            f"/api/manage/persons/{dw.person.id}", headers=headers(dw.tokens["writer"])
        )
        assert response.status_code == 403

    def test_writer_cannot_merge_away_a_role_holder(
        self, session: Session, anon_client: TestClient
    ) -> None:
        dw = decision_world(session, anon_client)
        other = Person(full_name="Someone Else", company="Org")
        session.add(other)
        session.commit()
        response = anon_client.post(
            f"/api/manage/persons/{dw.person.id}/merge",
            json={"target_id": str(other.id)},
            headers=headers(dw.tokens["writer"]),
        )
        assert response.status_code == 403
        assert session.get(Person, dw.person.id) is not None


class TestLargeBodiesNeedAnAdmin:
    def test_anonymous_backup_restore_is_refused_without_reading_the_body(
        self, anon_client: TestClient
    ) -> None:
        with patch("starlette.requests.Request.form") as form:
            response = anon_client.post(
                "/api/admin/backup/restore", files={"file": ("b.zip", b"x" * 1024)}
            )
        assert response.status_code == 401
        form.assert_not_called()

    def test_anonymous_technology_import_is_refused_without_reading_the_body(
        self, anon_client: TestClient
    ) -> None:
        with patch("starlette.requests.Request.body") as body:
            response = anon_client.post("/api/manage/import/technologies", content=b"{}")
        assert response.status_code == 401
        body.assert_not_called()
