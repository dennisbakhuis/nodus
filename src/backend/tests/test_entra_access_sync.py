"""The Entra access sync suspends credentials of accounts removed in Entra and restores them."""

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlmodel import Session, select

from app.auth import generate_token, hash_token
from app.models.api_key import ApiKey
from app.models.auth_session import AuthSession
from app.models.user import User, UserRole
from app.services.entra_access import sync_entra_access


@pytest.fixture(name="entra_env")
def entra_env_fixture(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NODUS_AUTH_ENTRA_ENABLED", "1")
    monkeypatch.setenv("NODUS_AUTH_ENTRA_TENANT_ID", "tenant")
    monkeypatch.setenv("NODUS_AUTH_ENTRA_CLIENT_ID", "client")
    monkeypatch.setenv("NODUS_AUTH_ENTRA_CLIENT_SECRET", "not-a-real-secret")
    monkeypatch.setenv("NODUS_AUTH_ENTRA_REDIRECT_URI", "https://radar.example.com/cb")


def _graph(accounts: dict[str, int | bool], assignments: dict[str, list[object]] | None = None):
    """Mock Graph: ``accounts`` maps oid to ``accountEnabled`` or an HTTP status."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/oauth2/v2.0/token"):
            return httpx.Response(200, json={"access_token": "app-token"})
        parts = request.url.path.split("/")
        oid = parts[parts.index("users") + 1]
        if request.url.path.endswith("/appRoleAssignments"):
            return httpx.Response(200, json={"value": (assignments or {}).get(oid, [])})
        state = accounts[oid]
        if isinstance(state, bool):
            return httpx.Response(200, content=json.dumps({"accountEnabled": state}))
        return httpx.Response(state)

    return httpx.Client(transport=httpx.MockTransport(handler))


def _entra_user(session: Session, oid: str) -> tuple[User, str]:
    user = User(
        username=f"{oid}@example.com",
        first_name="E",
        last_name="U",
        password_hash="",
        role=UserRole.Writer.value,
        entra_oid=oid,
    )
    session.add(user)
    session.commit()
    token = generate_token()
    session.add(
        AuthSession(
            token_hash=hash_token(token),
            user_id=user.id,
            expires_at=datetime.now(UTC) + timedelta(days=1),
        )
    )
    session.add(
        ApiKey(
            token_hash=hash_token("ntr_" + oid),
            token_prefix="ntr_",
            user_id=user.id,
            name="k",
            level="writer",
            created_by_user_id=user.id,
        )
    )
    session.commit()
    return user, token


def _key(session: Session, user: User) -> ApiKey:
    session.expire_all()
    return session.exec(select(ApiKey).where(ApiKey.user_id == user.id)).one()


def test_deleted_or_disabled_account_is_suspended(entra_env: None, session: Session) -> None:
    gone, gone_token = _entra_user(session, "gone")
    disabled, _ = _entra_user(session, "disabled")
    present, present_token = _entra_user(session, "present")

    result = sync_entra_access(session, _graph({"gone": 404, "disabled": False, "present": True}))

    assert sorted(result.suspended) == sorted([str(gone.id), str(disabled.id)])
    assert _key(session, gone).suspended_reason == "entra_access_lost"
    assert _key(session, disabled).suspended_reason == "entra_access_lost"
    assert _key(session, present).suspended_at is None
    hashes = {row.token_hash for row in session.exec(select(AuthSession)).all()}
    assert hash_token(gone_token) not in hashes
    assert hash_token(present_token) in hashes


def test_access_back_restores_keys(entra_env: None, session: Session) -> None:
    user, _ = _entra_user(session, "back")
    sync_entra_access(session, _graph({"back": False}))
    result = sync_entra_access(session, _graph({"back": True}))
    assert result.restored == [str(user.id)]
    assert _key(session, user).suspended_at is None


def test_graph_error_changes_nothing(entra_env: None, session: Session) -> None:
    user, _ = _entra_user(session, "flaky")
    result = sync_entra_access(session, _graph({"flaky": 503}))
    assert result.unknown == 1
    assert _key(session, user).suspended_at is None


def test_missing_assignment_counts_when_service_principal_set(
    entra_env: None, session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("NODUS_AUTH_ENTRA_SERVICE_PRINCIPAL_ID", "sp-1")
    unassigned, _ = _entra_user(session, "unassigned")
    assigned, _ = _entra_user(session, "assigned")
    sync_entra_access(
        session,
        _graph(
            {"unassigned": True, "assigned": True},
            assignments={"assigned": [{"resourceId": "sp-1"}]},
        ),
    )
    assert _key(session, unassigned).suspended_reason == "entra_access_lost"
    assert _key(session, assigned).suspended_at is None


def test_local_accounts_are_not_checked(
    entra_env: None, session: Session, make_user: Callable[..., tuple[User, str]]
) -> None:
    make_user(role=UserRole.Admin)
    result = sync_entra_access(session, _graph({}))
    assert result.checked == 0
