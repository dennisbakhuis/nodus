"""Funnel groundwork: the funnel_view capability, can_view_funnel and the funnel settings."""

from __future__ import annotations

import json
from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.auth import synthetic_admin
from app.main import DEFAULT_SETTINGS, seed_settings
from app.models.setting import Setting
from app.models.user import User, UserRole
from app.services.visibility import (
    DEFAULT_CAPABILITIES,
    INTERNAL_ROLES,
    can_view_funnel,
    load_capabilities,
    role_has_capability,
)

MakeUser = Callable[..., tuple[User, str]]


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


def _set(session: Session, key: str, value: str) -> None:
    row = session.exec(select(Setting).where(Setting.key == key)).first()
    if row is None:
        row = Setting(key=key, value=value)
    row.value = value
    session.add(row)
    session.commit()


def _user(role: UserRole, *, active: bool = True) -> User:
    return User(
        username=f"u-{role.value}",
        first_name="F",
        last_name="L",
        role=role.value,
        password_hash="x",
        is_active=active,
    )


def test_funnel_view_defaults_to_internal_roles(session: Session) -> None:
    assert DEFAULT_CAPABILITIES["funnel_view"] == ["reader", "writer", "admin"]
    assert DEFAULT_CAPABILITIES["funnel_view"] == INTERNAL_ROLES
    config_map = load_capabilities(session)
    assert role_has_capability(config_map, "funnel_view", "public_reader") is False
    for role in ("reader", "writer", "admin"):
        assert role_has_capability(config_map, "funnel_view", role) is True


def test_funnel_settings_are_seeded_once(session: Session) -> None:
    assert DEFAULT_SETTINGS["funnel.enabled"] == "false"
    assert DEFAULT_SETTINGS["funnel.tab_label"] == "Projects"
    seed_settings(session)
    _set(session, "funnel.tab_label", "Pipeline")
    seed_settings(session)
    rows = {r.key: r.value for r in session.exec(select(Setting)).all()}
    assert rows["funnel.enabled"] == "false"
    assert rows["funnel.tab_label"] == "Pipeline"


@pytest.mark.parametrize("role", [UserRole.Reader, UserRole.Writer, UserRole.Admin])
def test_can_view_funnel_needs_the_enabled_setting(session: Session, role: UserRole) -> None:
    user = _user(role)
    assert can_view_funnel(session, user) is False
    _set(session, "funnel.enabled", "false")
    assert can_view_funnel(session, user) is False
    for on in ("true", "TRUE", " 1 "):
        _set(session, "funnel.enabled", on)
        assert can_view_funnel(session, user) is True


def test_can_view_funnel_refuses_public_anonymous_and_inactive(session: Session) -> None:
    _set(session, "funnel.enabled", "true")
    _set(
        session,
        "access.capabilities",
        json.dumps({"funnel_view": ["public_reader", "reader", "writer", "admin"]}),
    )
    assert can_view_funnel(session, None) is False
    assert can_view_funnel(session, _user(UserRole.PublicReader)) is False
    assert can_view_funnel(session, _user(UserRole.Reader, active=False)) is False
    assert can_view_funnel(session, _user(UserRole.Reader)) is True


def test_can_view_funnel_follows_the_capability(session: Session) -> None:
    _set(session, "funnel.enabled", "true")
    _set(session, "access.capabilities", json.dumps({"funnel_view": ["writer", "admin"]}))
    assert can_view_funnel(session, _user(UserRole.Reader)) is False
    assert can_view_funnel(session, _user(UserRole.Writer)) is True
    _set(session, "access.capabilities", json.dumps({"funnel_view": []}))
    assert can_view_funnel(session, _user(UserRole.Admin)) is True


def test_synthetic_admin_sees_the_enabled_funnel(session: Session) -> None:
    assert can_view_funnel(session, synthetic_admin()) is False
    _set(session, "funnel.enabled", "true")
    assert can_view_funnel(session, synthetic_admin()) is True


@pytest.mark.parametrize("role", [UserRole.Reader, UserRole.Writer, UserRole.Admin])
def test_internal_users_read_funnel_settings(
    anon_client: TestClient, make_user: MakeUser, session: Session, role: UserRole
) -> None:
    seed_settings(session)
    _, token = make_user(role=role)
    headers = {"Authorization": f"Bearer {token}"}
    enabled = anon_client.get("/api/settings/funnel.enabled", headers=headers)
    label = anon_client.get("/api/settings/funnel.tab_label", headers=headers)
    assert enabled.json() == {"key": "funnel.enabled", "value": "false"}
    assert label.json() == {"key": "funnel.tab_label", "value": "Projects"}


@pytest.mark.parametrize(
    ("caller", "expected"),
    [
        ("anonymous", 401),
        ("public_reader", 403),
        ("reader", 403),
        ("writer", 403),
        ("admin", 200),
    ],
)
@pytest.mark.parametrize("key", ["funnel.enabled", "funnel.tab_label"])
def test_only_admins_write_funnel_settings(
    anon_client: TestClient, make_user: MakeUser, caller: str, expected: int, key: str
) -> None:
    headers: dict[str, str] = {}
    if caller != "anonymous":
        _, token = make_user(role=UserRole(caller))
        headers = {"Authorization": f"Bearer {token}"}
    resp = anon_client.put(f"/api/settings/{key}", json={"value": "true"}, headers=headers)
    assert resp.status_code == expected
