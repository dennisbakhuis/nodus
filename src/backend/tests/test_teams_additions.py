"""Teams: the member and name filters, my teams, and the teams on the users list."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import config
from app.models.person import Person
from app.models.user import UserRole
from tests.decision_helpers import fast_user, headers, team_with


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


def test_filters_my_teams_and_users_list(session: Session, anon_client: TestClient) -> None:
    ann, ann_token = fast_user(session, UserRole.Reader, "Ann")
    bob, bob_token = fast_user(session, UserRole.Reader, "Bob")
    _, admin_token = fast_user(session, UserRole.Admin, "Ada")
    session.add(Person(full_name="Annabel Quist", company="Org", user_id=ann.id))
    session.commit()
    team_with(session, "Decision board", [ann, bob])
    team_with(session, "Security", [bob])
    team_with(session, "Portfolio board", [])

    def names(path: str, token: str = ann_token) -> list[str]:
        response = anon_client.get(path, headers=headers(token))
        assert response.status_code == 200, response.text
        return [t["name"] for t in response.json()]

    assert names("/api/teams") == ["Decision board", "Portfolio board", "Security"]
    assert names(f"/api/teams?member={ann.id}") == ["Decision board"]
    assert names(f"/api/teams?member={bob.id}") == ["Decision board", "Security"]
    assert names("/api/teams?q=board") == ["Decision board", "Portfolio board"]
    assert names("/api/teams?q=quist") == ["Decision board"]
    assert names("/api/teams?q=bob") == ["Decision board", "Security"]
    assert names(f"/api/teams?q=secur&member={bob.id}") == ["Security"]
    assert names("/api/teams/mine") == ["Decision board"]
    assert names("/api/teams/mine", bob_token) == ["Decision board", "Security"]
    assert anon_client.get("/api/teams/mine").status_code == 401

    users = anon_client.get("/api/admin/users", headers=headers(admin_token)).json()
    teams = {u["username"]: [t["name"] for t in u["teams"]] for u in users}
    assert teams[ann.username] == ["Decision board"]
    assert teams[bob.username] == ["Decision board", "Security"]
    assert teams["ada-admin"] == []
    assert all(set(t) == {"id", "name"} for u in users for t in u["teams"])
    updated = anon_client.patch(
        f"/api/admin/users/{bob.id}", json={"first_name": "Bobby"}, headers=headers(admin_token)
    ).json()
    assert [t["name"] for t in updated["teams"]] == ["Decision board", "Security"]
