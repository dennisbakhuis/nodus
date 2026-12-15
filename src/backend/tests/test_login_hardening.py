"""Login throttling, MFA attempt limits, TOTP replay, MFA enrolment and admin MFA reset."""

import time
from collections.abc import Callable
from unittest.mock import patch

import pyotp
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.models.user import User, UserRole
from app.services import login_throttle
from app.services.login_throttle import FREE_ACCOUNT_FAILURES, MFA_ATTEMPTS_PER_CHALLENGE

SECRET = "JBSWY3DPEHPK3PXP"


def _login(client: TestClient, username: str, password: str):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def _mfa_user(session: Session, make_user: Callable[..., tuple[User, str]]) -> User:
    user, _ = make_user(role=UserRole.Writer, username="mfa", password="pw1234")
    user.mfa_enabled = True
    user.totp_secret = SECRET
    session.add(user)
    session.commit()
    return user


class TestPasswordThrottle:
    def test_failures_beyond_the_free_ones_get_429_with_retry_after(
        self, anon_client: TestClient, make_user: Callable[..., tuple[User, str]]
    ) -> None:
        make_user(role=UserRole.Reader, username="victim", password="right-pw")
        for _ in range(FREE_ACCOUNT_FAILURES + 1):
            assert _login(anon_client, "victim", "wrong").status_code == 401
        blocked = _login(anon_client, "victim", "right-pw")
        assert blocked.status_code == 429
        assert int(blocked.headers["Retry-After"]) >= 1

    def test_waiting_lets_the_user_in_again(
        self, anon_client: TestClient, make_user: Callable[..., tuple[User, str]]
    ) -> None:
        make_user(role=UserRole.Reader, username="patient", password="right-pw")
        for _ in range(FREE_ACCOUNT_FAILURES + 1):
            _login(anon_client, "patient", "wrong")
        later = time.monotonic() + 10_000
        with patch.object(login_throttle.throttle, "_clock", lambda: later):
            assert _login(anon_client, "patient", "right-pw").status_code == 200

    def test_success_clears_the_account_counter(
        self, anon_client: TestClient, make_user: Callable[..., tuple[User, str]]
    ) -> None:
        make_user(role=UserRole.Reader, username="typo", password="right-pw")
        for _ in range(FREE_ACCOUNT_FAILURES - 1):
            _login(anon_client, "typo", "wrong")
        assert _login(anon_client, "typo", "right-pw").status_code == 200
        assert login_throttle.throttle.failures(login_throttle.account_key("typo")) == 0

    def test_failures_are_logged_without_the_typed_username(
        self, anon_client: TestClient, caplog: pytest.LogCaptureFixture
    ) -> None:
        with caplog.at_level("WARNING", logger="app.auth.throttle"):
            _login(anon_client, "someone-typed-this", "wrong")
        assert "login.failed reason=unknown_user" in caplog.text
        assert "someone-typed-this" not in caplog.text

    @pytest.mark.parametrize("case", ["inactive", "sso_only"])
    def test_unusable_accounts_cost_a_bcrypt_check(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        session: Session,
        case: str,
    ) -> None:
        user, _ = make_user(role=UserRole.Reader, username=case, password="right-pw")
        if case == "inactive":
            user.is_active = False
        else:
            user.password_hash = ""
        session.add(user)
        session.commit()
        with patch("app.routers.auth.verify_password", return_value=False) as checked:
            assert _login(anon_client, case, "right-pw").status_code == 401
        checked.assert_called_once()
        assert checked.call_args.args[1] != ""


class TestMfaLogin:
    def test_challenge_is_dropped_after_its_attempts(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        session: Session,
    ) -> None:
        _mfa_user(session, make_user)
        mfa_token = _login(anon_client, "mfa", "pw1234").json()["mfa_token"]
        for _ in range(MFA_ATTEMPTS_PER_CHALLENGE):
            bad = anon_client.post(
                "/api/auth/login/mfa", json={"mfa_token": mfa_token, "code": "000000"}
            )
            assert bad.status_code == 401
        right = pyotp.TOTP(SECRET).now()
        after = anon_client.post(
            "/api/auth/login/mfa", json={"mfa_token": mfa_token, "code": right}
        )
        assert after.status_code == 401
        assert "challenge" in after.json()["detail"].lower()

    def test_a_code_works_only_once(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        session: Session,
    ) -> None:
        _mfa_user(session, make_user)
        code = pyotp.TOTP(SECRET).now()
        first = _login(anon_client, "mfa", "pw1234").json()["mfa_token"]
        ok = anon_client.post("/api/auth/login/mfa", json={"mfa_token": first, "code": code})
        assert ok.status_code == 200
        second = _login(anon_client, "mfa", "pw1234").json()["mfa_token"]
        replay = anon_client.post("/api/auth/login/mfa", json={"mfa_token": second, "code": code})
        assert replay.status_code == 401


class TestMfaEnrolment:
    def test_setup_needs_the_password(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        auth_header: Callable[[str], dict[str, str]],
    ) -> None:
        _, token = make_user(role=UserRole.Reader, password="pw1234")
        wrong = anon_client.post(
            "/api/auth/mfa/setup", json={"password": "nope"}, headers=auth_header(token)
        )
        assert wrong.status_code == 401
        missing = anon_client.post("/api/auth/mfa/setup", headers=auth_header(token))
        assert missing.status_code == 422

    def test_sso_only_account_cannot_enrol(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        auth_header: Callable[[str], dict[str, str]],
        session: Session,
    ) -> None:
        user, token = make_user(role=UserRole.Reader)
        user.password_hash = ""
        user.entra_oid = "oid-x"
        session.add(user)
        session.commit()
        resp = anon_client.post(
            "/api/auth/mfa/setup", json={"password": ""}, headers=auth_header(token)
        )
        assert resp.status_code == 409


def test_admin_can_reset_mfa(
    client: TestClient,
    anon_client: TestClient,
    make_user: Callable[..., tuple[User, str]],
    session: Session,
) -> None:
    user = _mfa_user(session, make_user)
    resp = client.post(f"/api/admin/users/{user.id}/reset-mfa")
    assert resp.status_code == 200
    assert resp.json()["mfa_enabled"] is False
    after = _login(anon_client, "mfa", "pw1234").json()
    assert after["requires_mfa"] is False and after["token"]


def test_mfa_guesses_are_limited_across_challenges(
    anon_client: TestClient, make_user: Callable[..., tuple[User, str]], session: Session
) -> None:
    _mfa_user(session, make_user)
    refused = None
    for _ in range(login_throttle.FREE_MFA_FAILURES_PER_ACCOUNT + 2):
        mfa_token = _login(anon_client, "mfa", "pw1234").json()["mfa_token"]
        refused = anon_client.post(
            "/api/auth/login/mfa", json={"mfa_token": mfa_token, "code": "000000"}
        )
        if refused.status_code == 429:
            break
    assert refused is not None and refused.status_code == 429


def test_failures_of_one_account_do_not_slow_down_another(
    anon_client: TestClient, make_user: Callable[..., tuple[User, str]]
) -> None:
    make_user(role=UserRole.Reader, username="other", password="right-pw")
    for i in range(60):
        _login(anon_client, f"nobody-{i}", "wrong")
    assert _login(anon_client, "other", "right-pw").status_code == 200


def test_a_known_device_is_not_locked_out_by_someone_else(
    anon_client: TestClient, make_user: Callable[..., tuple[User, str]]
) -> None:
    from fastapi.testclient import TestClient as Client

    from app.main import application

    make_user(role=UserRole.Reader, username="target", password="right-pw")
    first = _login(anon_client, "target", "right-pw")
    device = first.cookies.get("nodus_device")
    assert device

    attacker = Client(application)
    for _ in range(FREE_ACCOUNT_FAILURES + 3):
        attacker.post("/api/auth/login", json={"username": "target", "password": "wrong"})
    assert _login(attacker, "target", "right-pw").status_code == 429

    anon_client.cookies.set("nodus_device", device)
    assert _login(anon_client, "target", "right-pw").status_code == 200


def test_attempts_are_counted_before_the_password_is_checked() -> None:
    from app.services.login_throttle import LoginThrottle

    throttle = LoginThrottle(clock=lambda: 1000.0)
    admitted = [throttle.admit("k", 2) for _ in range(4)]
    assert admitted[:3] == [0, 0, 0]
    assert admitted[3] > 0
