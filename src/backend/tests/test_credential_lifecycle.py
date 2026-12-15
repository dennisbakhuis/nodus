"""Sessions and API keys follow account changes: password, MFA, deactivation, role, recovery."""

from collections.abc import Callable

from fastapi.testclient import TestClient
from sqlmodel import Session, create_engine, select
from sqlmodel.pool import StaticPool

from app.auth import hash_token
from app.models.api_key import ApiKey
from app.models.auth_session import AuthSession
from app.models.user import User, UserRole
from app.scripts.create_user import create_or_update_user


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _mint(client: TestClient, user: User | None = None, level: str = "reader") -> str:
    payload: dict[str, str] = {"name": "k", "level": level}
    if user is not None:
        payload["user_id"] = str(user.id)
    resp = client.post("/api/manage/api-keys", json=payload)
    assert resp.status_code == 201, resp.text
    return str(resp.json()["token"])


def _second_session(session: Session, user: User) -> str:
    from datetime import UTC, datetime, timedelta

    from app.auth import generate_token

    token = generate_token()
    session.add(
        AuthSession(
            token_hash=hash_token(token),
            user_id=user.id,
            expires_at=datetime.now(UTC) + timedelta(days=1),
        )
    )
    session.commit()
    return token


def _me(anon_client: TestClient, token: str) -> int:
    return anon_client.get("/api/auth/me", headers=_bearer(token)).status_code


class TestPasswordAndMfa:
    def test_password_change_ends_other_sessions_only(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        session: Session,
    ) -> None:
        user, current = make_user(role=UserRole.Reader)
        other = _second_session(session, user)
        resp = anon_client.post(
            "/api/auth/change-password",
            json={"current_password": "secret123", "new_password": "newsecret"},
            headers=_bearer(current),
        )
        assert resp.status_code == 200
        assert _me(anon_client, current) == 200
        assert _me(anon_client, other) == 401

    def test_mfa_disable_ends_other_sessions(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        session: Session,
    ) -> None:
        user, current = make_user(role=UserRole.Reader)
        user.mfa_enabled = True
        user.totp_secret = "JBSWY3DPEHPK3PXP"
        session.add(user)
        session.commit()
        other = _second_session(session, user)
        resp = anon_client.post(
            "/api/auth/mfa/disable", json={"password": "secret123"}, headers=_bearer(current)
        )
        assert resp.status_code == 200
        assert _me(anon_client, current) == 200
        assert _me(anon_client, other) == 401

    def test_admin_own_password_change_ends_other_sessions(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        session: Session,
    ) -> None:
        admin, current = make_user(role=UserRole.Admin)
        other = _second_session(session, admin)
        resp = anon_client.post(
            "/api/admin/users/me/change-password",
            json={"new_password": "newsecret"},
            headers=_bearer(current),
        )
        assert resp.status_code == 200
        assert _me(anon_client, current) == 200
        assert _me(anon_client, other) == 401


class TestAdminReset:
    def test_reset_ends_sessions_and_revokes_keys(
        self,
        anon_client: TestClient,
        client: TestClient,
        make_user: Callable[..., tuple[User, str]],
    ) -> None:
        user, token = make_user(role=UserRole.Writer)
        key = _mint(client, user)
        resp = client.post(
            f"/api/admin/users/{user.id}/reset-password", json={"new_password": "abcd1234"}
        )
        assert resp.status_code == 200
        assert _me(anon_client, token) == 401
        assert _me(anon_client, key) == 401

    def test_reset_can_keep_keys(
        self,
        anon_client: TestClient,
        client: TestClient,
        make_user: Callable[..., tuple[User, str]],
    ) -> None:
        user, _ = make_user(role=UserRole.Writer)
        key = _mint(client, user)
        resp = client.post(
            f"/api/admin/users/{user.id}/reset-password",
            json={"new_password": "abcd1234", "revoke_api_keys": False},
        )
        assert resp.status_code == 200
        assert _me(anon_client, key) == 200


class TestDeactivation:
    def test_deactivation_suspends_and_reactivation_restores_keys(
        self,
        anon_client: TestClient,
        client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        session: Session,
    ) -> None:
        user, token = make_user(role=UserRole.Writer)
        key = _mint(client, user)
        assert client.patch(f"/api/admin/users/{user.id}", json={"is_active": False}).is_success
        session.expire_all()
        row = session.exec(select(ApiKey).where(ApiKey.user_id == user.id)).one()
        assert row.suspended_reason == "owner_inactive"

        assert client.patch(f"/api/admin/users/{user.id}", json={"is_active": True}).is_success
        assert _me(anon_client, key) == 200
        assert _me(anon_client, token) == 401

    def test_revoked_key_stays_revoked_after_reactivation(
        self,
        anon_client: TestClient,
        client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        session: Session,
    ) -> None:
        user, _ = make_user(role=UserRole.Writer)
        key = _mint(client, user)
        row = session.exec(select(ApiKey).where(ApiKey.user_id == user.id)).one()
        client.delete(f"/api/manage/api-keys/{row.id}")
        client.patch(f"/api/admin/users/{user.id}", json={"is_active": False})
        client.patch(f"/api/admin/users/{user.id}", json={"is_active": True})
        assert _me(anon_client, key) == 401


class TestCreatorLosesAdmin:
    def test_demoting_admin_suspends_keys_minted_for_others(
        self,
        anon_client: TestClient,
        client: TestClient,
        make_user: Callable[..., tuple[User, str]],
    ) -> None:
        minter, minter_token = make_user(role=UserRole.Admin)
        service, _ = make_user(role=UserRole.Writer)
        resp = anon_client.post(
            "/api/manage/api-keys",
            json={"name": "svc", "user_id": str(service.id), "level": "writer"},
            headers=_bearer(minter_token),
        )
        key = resp.json()["token"]
        assert _me(anon_client, key) == 200

        client.patch(f"/api/admin/users/{minter.id}", json={"role": "writer"})
        assert _me(anon_client, key) == 401

        client.patch(f"/api/admin/users/{minter.id}", json={"role": "admin"})
        assert _me(anon_client, key) == 200

    def test_deactivating_admin_suspends_keys_minted_for_others(
        self,
        anon_client: TestClient,
        client: TestClient,
        make_user: Callable[..., tuple[User, str]],
    ) -> None:
        minter, minter_token = make_user(role=UserRole.Admin)
        service, _ = make_user(role=UserRole.Writer)
        resp = anon_client.post(
            "/api/manage/api-keys",
            json={"name": "svc", "user_id": str(service.id)},
            headers=_bearer(minter_token),
        )
        key = resp.json()["token"]
        client.patch(f"/api/admin/users/{minter.id}", json={"is_active": False})
        assert _me(anon_client, key) == 401


def test_create_admin_force_is_a_full_recovery() -> None:
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    from sqlmodel import SQLModel

    import app.models  # noqa: F401

    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        admin = User(
            username="root",
            first_name="R",
            last_name="T",
            role=UserRole.Admin.value,
            password_hash="x",
            mfa_enabled=True,
            totp_secret="JBSWY3DPEHPK3PXP",
        )
        session.add(admin)
        session.commit()
        token = _second_session(session, admin)
        session.add(
            ApiKey(
                token_hash="h",
                token_prefix="ntr_",
                user_id=admin.id,
                name="k",
                created_by_user_id=admin.id,
            )
        )
        session.commit()

    create_or_update_user(engine, "root", "R", "T", UserRole.Admin, "newpass", force=True)

    with Session(engine) as session:
        user = session.exec(select(User).where(User.username == "root")).one()
        assert user.mfa_enabled is False and user.totp_secret is None
        assert (
            session.exec(
                select(AuthSession).where(AuthSession.token_hash == hash_token(token))
            ).first()
            is None
        )
        assert session.exec(select(ApiKey)).one().revoked_at is not None


def test_entra_demotion_at_sign_in_suspends_keys_minted_for_others(
    anon_client: TestClient,
    make_user: Callable[..., tuple[User, str]],
    session: Session,
) -> None:
    from app.routers.auth_entra import _resolve_or_provision_user

    minter, minter_token = make_user(role=UserRole.Admin)
    minter.entra_oid = "oid-minter"
    session.add(minter)
    session.commit()
    service, _ = make_user(role=UserRole.Writer)
    key = anon_client.post(
        "/api/manage/api-keys",
        json={"name": "svc", "user_id": str(service.id), "level": "writer"},
        headers=_bearer(minter_token),
    ).json()["token"]
    assert _me(anon_client, key) == 200

    _resolve_or_provision_user(session, {"oid": "oid-minter", "roles": ["writer"]})
    assert _me(anon_client, key) == 401
