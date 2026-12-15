"""Teams API: authorisation matrix, CRUD behaviour and the e-mail-free member picker."""

from __future__ import annotations

import uuid
from collections.abc import Callable, Iterator

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.person import Person
from app.models.record_grant import RecordGrant
from app.models.team import Team, TeamMember
from app.models.user import User, UserRole
from app.services import grants
from app.services.teams import (
    UNNAMED_USER,
    create_team,
    register_team_usage_check,
    unregister_team_usage_check,
    user_display_name,
)

MakeUser = Callable[..., tuple[User, str]]

CALLERS = ["anonymous", "public_reader", "reader", "writer", "admin"]

READ_EXPECTED = {
    "anonymous": 401,
    "public_reader": 403,
    "reader": 200,
    "writer": 200,
    "admin": 200,
}


def _admin_expected(success: int) -> dict[str, int]:
    return {
        "anonymous": 401,
        "public_reader": 403,
        "reader": 403,
        "writer": 403,
        "admin": success,
    }


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


def _headers(caller: str, make_user: MakeUser) -> dict[str, str]:
    if caller == "anonymous":
        return {}
    _, token = make_user(role=UserRole(caller))
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize("caller", CALLERS)
def test_list_teams_matrix(caller: str, anon_client: TestClient, make_user: MakeUser) -> None:
    resp = anon_client.get("/api/teams", headers=_headers(caller, make_user))
    assert resp.status_code == READ_EXPECTED[caller]


@pytest.mark.parametrize("caller", CALLERS)
def test_member_options_matrix(caller: str, anon_client: TestClient, make_user: MakeUser) -> None:
    resp = anon_client.get("/api/teams/member-options?q=a", headers=_headers(caller, make_user))
    assert resp.status_code == READ_EXPECTED[caller]


@pytest.mark.parametrize("caller", CALLERS)
def test_create_team_matrix(caller: str, anon_client: TestClient, make_user: MakeUser) -> None:
    resp = anon_client.post(
        "/api/teams", json={"name": "Decision board"}, headers=_headers(caller, make_user)
    )
    assert resp.status_code == _admin_expected(201)[caller]


@pytest.mark.parametrize("caller", CALLERS)
def test_update_team_matrix(
    caller: str, anon_client: TestClient, make_user: MakeUser, session: Session
) -> None:
    team = create_team(session, "Decision board")
    resp = anon_client.patch(
        f"/api/teams/{team.id}", json={"name": "Board"}, headers=_headers(caller, make_user)
    )
    assert resp.status_code == _admin_expected(200)[caller]


@pytest.mark.parametrize("caller", CALLERS)
def test_delete_team_matrix(
    caller: str, anon_client: TestClient, make_user: MakeUser, session: Session
) -> None:
    team = create_team(session, "Decision board")
    resp = anon_client.delete(f"/api/teams/{team.id}", headers=_headers(caller, make_user))
    assert resp.status_code == _admin_expected(204)[caller]


@pytest.mark.parametrize("caller", CALLERS)
def test_set_members_matrix(
    caller: str, anon_client: TestClient, make_user: MakeUser, session: Session
) -> None:
    team = create_team(session, "Decision board")
    member, _ = make_user(role=UserRole.Reader)
    resp = anon_client.put(
        f"/api/teams/{team.id}/members",
        json={"user_ids": [str(member.id)]},
        headers=_headers(caller, make_user),
    )
    assert resp.status_code == _admin_expected(200)[caller]


def test_read_endpoints_refuse_public_callers_even_when_flag_unset(
    anon_client: TestClient, make_user: MakeUser
) -> None:
    """The reader dependency does not rely on NODUS_PUBLIC_READER_DISABLED."""
    assert config.public_reader_disabled() is False
    assert anon_client.get("/api/teams").status_code == 401
    _, token = make_user(role=UserRole.PublicReader)
    assert (
        anon_client.get("/api/teams", headers={"Authorization": f"Bearer {token}"}).status_code
        == 403
    )


def test_read_endpoints_with_public_reader_disabled(
    anon_client: TestClient, make_user: MakeUser, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv(config.PUBLIC_READER_DISABLED_VAR, "1")
    assert anon_client.get("/api/teams").status_code == 401
    _, token = make_user(role=UserRole.Reader)
    resp = anon_client.get("/api/teams", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200


def test_inactive_reader_is_refused(
    anon_client: TestClient, make_user: MakeUser, session: Session
) -> None:
    user, token = make_user(role=UserRole.Reader)
    user.is_active = False
    session.add(user)
    session.commit()
    resp = anon_client.get("/api/teams", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 401


def test_auth_disabled_synthetic_admin_can_manage_teams(
    anon_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv(config.AUTH_DISABLED_VAR, "1")
    created = anon_client.post("/api/teams", json={"name": "Portfolio board"})
    assert created.status_code == 201
    assert anon_client.get("/api/teams").status_code == 200
    assert anon_client.delete(f"/api/teams/{created.json()['id']}").status_code == 204


def test_create_returns_contract_shape(client: TestClient) -> None:
    resp = client.post(
        "/api/teams", json={"name": "  Architecture   team ", "description": "Reviews designs"}
    )
    assert resp.status_code == 201
    body = resp.json()
    assert set(body) == {"id", "key", "name", "description", "members"}
    assert body["name"] == "Architecture team"
    assert body["key"] == "architecture-team"
    assert body["description"] == "Reviews designs"
    assert body["members"] == []


def test_create_conflicts_on_name_and_on_derived_key(client: TestClient) -> None:
    assert client.post("/api/teams", json={"name": "Security team"}).status_code == 201
    assert client.post("/api/teams", json={"name": "security TEAM"}).status_code == 409
    resp = client.post("/api/teams", json={"name": "Security-team"})
    assert resp.status_code == 409
    assert "key" in resp.json()["detail"]


def test_create_rejects_name_without_letters(client: TestClient) -> None:
    assert client.post("/api/teams", json={"name": "!!!"}).status_code == 422
    assert client.post("/api/teams", json={"name": "   "}).status_code == 422
    assert client.post("/api/teams", json={"name": ""}).status_code == 422


def test_rename_keeps_key_and_description_rules(client: TestClient) -> None:
    created = client.post(
        "/api/teams", json={"name": "Decision board", "description": "Decides"}
    ).json()
    renamed = client.patch(f"/api/teams/{created['id']}", json={"name": "Investment board"})
    assert renamed.status_code == 200
    assert renamed.json()["key"] == "decision-board"
    assert renamed.json()["name"] == "Investment board"
    assert renamed.json()["description"] == "Decides"

    cleared = client.patch(f"/api/teams/{created['id']}", json={"description": None})
    assert cleared.json()["description"] is None
    assert cleared.json()["name"] == "Investment board"


def test_rename_to_existing_name_conflicts(client: TestClient) -> None:
    client.post("/api/teams", json={"name": "Alpha"})
    beta = client.post("/api/teams", json={"name": "Beta"}).json()
    assert client.patch(f"/api/teams/{beta['id']}", json={"name": "alpha"}).status_code == 409


def test_unknown_team_is_404(client: TestClient) -> None:
    missing = uuid.uuid4()
    assert client.patch(f"/api/teams/{missing}", json={"name": "X"}).status_code == 404
    assert client.delete(f"/api/teams/{missing}").status_code == 404
    assert client.put(f"/api/teams/{missing}/members", json={"user_ids": []}).status_code == 404


def test_set_members_replaces_list(client: TestClient, make_user: MakeUser) -> None:
    team = client.post("/api/teams", json={"name": "Decision board"}).json()
    ann, _ = make_user(role=UserRole.Reader, first_name="Ann", last_name="Archer")
    bob, _ = make_user(role=UserRole.Writer, first_name="Bob", last_name="Baker")
    cy, _ = make_user(role=UserRole.Admin, first_name="Cy", last_name="Cole")

    first = client.put(
        f"/api/teams/{team['id']}/members", json={"user_ids": [str(bob.id), str(ann.id)]}
    )
    assert first.status_code == 200
    assert [m["display_name"] for m in first.json()["members"]] == ["Ann Archer", "Bob Baker"]

    second = client.put(
        f"/api/teams/{team['id']}/members",
        json={"user_ids": [str(cy.id), str(ann.id), str(ann.id)]},
    )
    assert [m["user_id"] for m in second.json()["members"]] == [str(ann.id), str(cy.id)]

    listed = client.get("/api/teams").json()
    assert [m["display_name"] for m in listed[0]["members"]] == ["Ann Archer", "Cy Cole"]


def test_set_members_rejects_unknown_and_public_accounts(
    client: TestClient, make_user: MakeUser, session: Session
) -> None:
    team = client.post("/api/teams", json={"name": "Decision board"}).json()
    unknown = client.put(f"/api/teams/{team['id']}/members", json={"user_ids": [str(uuid.uuid4())]})
    assert unknown.status_code == 404
    public, _ = make_user(role=UserRole.PublicReader)
    resp = client.put(f"/api/teams/{team['id']}/members", json={"user_ids": [str(public.id)]})
    assert resp.status_code == 422
    assert (
        client.put(f"/api/teams/{team['id']}/members", json={"user_ids": ["nope"]}).status_code
        == 422
    )
    assert session.exec(select(TeamMember)).all() == []


def test_member_uses_profile_name_and_department(
    client: TestClient, make_user: MakeUser, session: Session
) -> None:
    user, _ = make_user(role=UserRole.Reader, first_name="Ann", last_name="Archer")
    session.add(
        Person(
            full_name="Ann B. Archer",
            company="Example",
            department="Grid planning",
            email="ann@example.org",
            user_id=user.id,
        )
    )
    session.commit()
    team = client.post("/api/teams", json={"name": "Decision board"}).json()
    resp = client.put(f"/api/teams/{team['id']}/members", json={"user_ids": [str(user.id)]})
    assert resp.json()["members"] == [
        {"user_id": str(user.id), "display_name": "Ann B. Archer", "department": "Grid planning"}
    ]


def test_delete_team_removes_memberships(
    client: TestClient, make_user: MakeUser, session: Session
) -> None:
    team = client.post("/api/teams", json={"name": "Decision board"}).json()
    member, _ = make_user(role=UserRole.Reader)
    client.put(f"/api/teams/{team['id']}/members", json={"user_ids": [str(member.id)]})
    assert client.delete(f"/api/teams/{team['id']}").status_code == 204
    assert session.exec(select(Team)).all() == []
    assert session.exec(select(TeamMember)).all() == []


@pytest.fixture
def in_use_check() -> Iterator[None]:
    def check(_session: Session, team: Team) -> str | None:
        return "bound to the decision authority" if team.key == "decision-board" else None

    register_team_usage_check(check)
    yield
    unregister_team_usage_check(check)


@pytest.mark.usefixtures("in_use_check")
def test_delete_refused_when_a_usage_check_reports_use(client: TestClient) -> None:
    used = client.post("/api/teams", json={"name": "Decision board"}).json()
    free = client.post("/api/teams", json={"name": "Portfolio board"}).json()
    resp = client.delete(f"/api/teams/{used['id']}")
    assert resp.status_code == 409
    assert resp.json()["detail"] == "Team is in use: bound to the decision authority"
    assert client.delete(f"/api/teams/{free['id']}").status_code == 204


def test_deleting_a_user_removes_memberships_and_grants(
    client: TestClient, make_user: MakeUser, session: Session
) -> None:
    team = client.post("/api/teams", json={"name": "Decision board"}).json()
    member, _ = make_user(role=UserRole.Reader)
    client.put(f"/api/teams/{team['id']}/members", json={"user_ids": [str(member.id)]})
    grants.grant(session, "project", "p-1", member, "editor", by=None)

    assert client.delete(f"/api/admin/users/{member.id}").status_code == 200
    session.expire_all()
    assert session.exec(select(TeamMember)).all() == []
    assert session.exec(select(RecordGrant)).all() == []


class TestMemberOptions:
    def _reader_client(self, anon_client: TestClient, make_user: MakeUser) -> TestClient:
        _, token = make_user(role=UserRole.Reader, first_name="Rita", last_name="Reader")
        anon_client.headers["Authorization"] = f"Bearer {token}"
        return anon_client

    def test_never_returns_email_username_or_role(
        self, anon_client: TestClient, make_user: MakeUser, session: Session
    ) -> None:
        user, _ = make_user(
            role=UserRole.Writer,
            username="erin.example@example.org",
            first_name="Erin",
            last_name="Example",
        )
        session.add(
            Person(
                full_name="Erin Example",
                company="Example",
                email="erin.private@example.org",
                department="Innovation",
                user_id=user.id,
            )
        )
        session.commit()
        client = self._reader_client(anon_client, make_user)

        resp = client.get("/api/teams/member-options?q=erin")
        assert resp.status_code == 200
        body = resp.json()
        assert body == [
            {"user_id": str(user.id), "display_name": "Erin Example", "department": "Innovation"}
        ]
        assert "@" not in resp.text
        assert "writer" not in resp.text

    def test_does_not_match_on_email_or_username(
        self, anon_client: TestClient, make_user: MakeUser, session: Session
    ) -> None:
        user, _ = make_user(
            role=UserRole.Reader,
            username="zed.hidden@example.org",
            first_name="Quinn",
            last_name="Quiet",
        )
        session.add(
            Person(
                full_name="Quinn Quiet",
                company="Example",
                email="secret-mailbox@example.org",
                user_id=user.id,
            )
        )
        session.commit()
        client = self._reader_client(anon_client, make_user)
        assert client.get("/api/teams/member-options?q=zed.hidden").json() == []
        assert client.get("/api/teams/member-options?q=secret-mailbox").json() == []
        assert client.get("/api/teams/member-options?q=example.org").json() == []

    def test_email_shaped_names_are_never_shown(
        self, anon_client: TestClient, make_user: MakeUser
    ) -> None:
        make_user(
            role=UserRole.Reader,
            username="only.mail@example.org",
            first_name="only.mail@example.org",
            last_name="",
        )
        client = self._reader_client(anon_client, make_user)
        resp = client.get("/api/teams/member-options?q=only")
        assert resp.status_code == 200
        assert "@" not in resp.text
        assert [m["display_name"] for m in resp.json()] == ["Unnamed user"]

    def test_only_active_internal_accounts(
        self, anon_client: TestClient, make_user: MakeUser, session: Session
    ) -> None:
        make_user(role=UserRole.PublicReader, first_name="Pat", last_name="Public")
        inactive, _ = make_user(role=UserRole.Writer, first_name="Pat", last_name="Gone")
        inactive.is_active = False
        session.add(inactive)
        session.commit()
        active, _ = make_user(role=UserRole.Admin, first_name="Pat", last_name="Present")
        client = self._reader_client(anon_client, make_user)
        body = client.get("/api/teams/member-options?q=pat").json()
        assert [m["user_id"] for m in body] == [str(active.id)]

    def test_matches_full_name_and_caps_at_twenty(
        self, anon_client: TestClient, make_user: MakeUser
    ) -> None:
        for n in range(25):
            make_user(role=UserRole.Reader, first_name="Member", last_name=f"Number {n:02d}")
        client = self._reader_client(anon_client, make_user)
        body = client.get("/api/teams/member-options?q=member number").json()
        assert len(body) == 20
        assert body[0]["display_name"] == "Member Number 00"

    def test_like_wildcards_are_literal(self, anon_client: TestClient, make_user: MakeUser) -> None:
        make_user(role=UserRole.Reader, first_name="Plain", last_name="Name")
        client = self._reader_client(anon_client, make_user)
        assert client.get("/api/teams/member-options?q=%25").json() == []
        assert client.get("/api/teams/member-options?q=_").json() == []


def test_user_display_name_never_falls_back_to_the_username() -> None:
    nameless = User(username="local.admin", password_hash="x", role=UserRole.Admin)
    assert user_display_name(nameless) == UNNAMED_USER
