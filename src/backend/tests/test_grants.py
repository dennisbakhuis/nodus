"""Per-record grants: role x grant matrix, team membership and the record-editor dependency."""

import uuid
from collections.abc import Callable, Iterator
from typing import Annotated

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.auth import synthetic_admin
from app.db import get_session
from app.models.record_grant import RecordGrant
from app.models.user import User, UserRole
from app.services import grants
from app.services.teams import create_team, set_team_members

MakeUser = Callable[..., tuple[User, str]]

RECORD = "project"


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


def _user(session: Session, role: UserRole, name: str = "Uma") -> User:
    user = User(
        username=f"{name.lower()}-{uuid.uuid4().hex[:6]}",
        first_name=name,
        last_name="Tester",
        role=role.value,
        password_hash="x",
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


EDIT_MATRIX = [
    (UserRole.Admin, None, True),
    (UserRole.Admin, "owner", True),
    (UserRole.Admin, "editor", True),
    (UserRole.Writer, None, False),
    (UserRole.Writer, "owner", True),
    (UserRole.Writer, "editor", True),
    (UserRole.Reader, None, False),
    (UserRole.Reader, "owner", True),
    (UserRole.Reader, "editor", True),
    (UserRole.PublicReader, None, False),
]


@pytest.mark.parametrize(("role", "level", "expected"), EDIT_MATRIX)
def test_can_edit_record_matrix(
    session: Session, role: UserRole, level: str | None, expected: bool
) -> None:
    user = _user(session, role)
    if level is not None:
        grants.grant(session, RECORD, "rec-1", user, level, by=None)
    assert grants.can_edit_record(session, RECORD, "rec-1", user) is expected
    assert grants.user_level(session, RECORD, "rec-1", user) == level
    assert grants.can_edit_record(session, RECORD, "rec-2", user) is (role == UserRole.Admin)
    assert grants.can_edit_record(session, "technology", "rec-1", user) is (role == UserRole.Admin)


def test_anonymous_cannot_edit(session: Session) -> None:
    assert grants.can_edit_record(session, RECORD, "rec-1", None) is False
    assert grants.user_level(session, RECORD, "rec-1", None) is None


def test_public_reader_row_grants_nothing(session: Session) -> None:
    """Even a grant row written directly is ignored for a public-reader account."""
    user = _user(session, UserRole.PublicReader)
    session.add(RecordGrant(record_type=RECORD, record_id="rec-1", user_id=user.id, level="owner"))
    session.commit()
    assert grants.user_level(session, RECORD, "rec-1", user) is None
    assert grants.can_edit_record(session, RECORD, "rec-1", user) is False


def test_grant_refuses_public_reader_and_unknown_level(session: Session) -> None:
    public = _user(session, UserRole.PublicReader)
    reader = _user(session, UserRole.Reader)
    with pytest.raises(ValueError, match="reader, writer or admin"):
        grants.grant(session, RECORD, "rec-1", public, "editor", by=None)
    with pytest.raises(ValueError, match="Unknown grant level"):
        grants.grant(session, RECORD, "rec-1", reader, "viewer", by=None)
    with pytest.raises(ValueError, match="local admin"):
        grants.grant(session, RECORD, "rec-1", synthetic_admin(), "owner", by=None)


def test_deactivated_or_demoted_account_loses_rights(session: Session) -> None:
    user = _user(session, UserRole.Reader)
    grants.grant(session, RECORD, "rec-1", user, "editor", by=None)
    user.is_active = False
    session.add(user)
    session.commit()
    assert grants.can_edit_record(session, RECORD, "rec-1", user) is False
    user.is_active = True
    user.role = UserRole.PublicReader.value
    session.add(user)
    session.commit()
    assert grants.can_edit_record(session, RECORD, "rec-1", user) is False


def test_synthetic_admin_counts_as_admin(session: Session) -> None:
    admin = synthetic_admin()
    assert grants.can_edit_record(session, RECORD, "rec-1", admin) is True
    assert grants.user_level(session, RECORD, "rec-1", admin) is None


def test_grant_upserts_and_records_granter(session: Session) -> None:
    owner = _user(session, UserRole.Writer, "Olga")
    reader = _user(session, UserRole.Reader, "Rui")
    grants.grant(session, RECORD, "rec-1", reader, "editor", by=owner)
    row = grants.grant(session, RECORD, "rec-1", reader, "owner", by=synthetic_admin())
    assert row.level == "owner"
    assert row.granted_by_id is None
    assert row.granted_by_name == "Local Admin"
    assert len(session.exec(select(RecordGrant)).all()) == 1

    first = grants.grant(session, RECORD, "rec-1", owner, "editor", by=owner)
    assert first.granted_by_id == owner.id
    assert first.granted_by_name == "Olga Tester"


def test_list_grants_orders_owners_first(session: Session) -> None:
    a = _user(session, UserRole.Reader, "Ann")
    b = _user(session, UserRole.Writer, "Bo")
    grants.grant(session, RECORD, "rec-1", a, "editor", by=None)
    grants.grant(session, RECORD, "rec-1", b, "owner", by=None)
    grants.grant(session, RECORD, "rec-2", a, "owner", by=None)
    rows = grants.list_grants(session, RECORD, "rec-1")
    assert [(r.user_id, r.level) for r in rows] == [(b.id, "owner"), (a.id, "editor")]


def test_revoke(session: Session) -> None:
    user = _user(session, UserRole.Reader)
    grants.grant(session, RECORD, "rec-1", user, "editor", by=None)
    assert grants.revoke(session, RECORD, "rec-1", user) is True
    assert grants.revoke(session, RECORD, "rec-1", user) is False
    assert grants.can_edit_record(session, RECORD, "rec-1", user) is False


def test_uuid_record_ids_are_normalised(session: Session) -> None:
    user = _user(session, UserRole.Reader)
    record_id = uuid.uuid4()
    grants.grant(session, RECORD, record_id, user, "editor", by=None)
    assert grants.can_edit_record(session, RECORD, str(record_id).upper(), user) is True
    assert grants.list_grants(session, RECORD, str(record_id))[0].record_id == str(record_id)


def test_grant_without_commit_stays_in_transaction(session: Session) -> None:
    user = _user(session, UserRole.Reader)
    grants.grant(session, RECORD, "rec-1", user, "editor", by=None, commit=False)
    session.rollback()
    assert session.exec(select(RecordGrant)).all() == []


class TestTeams:
    def test_is_team_member_by_key_and_id(self, session: Session) -> None:
        member = _user(session, UserRole.Reader)
        other = _user(session, UserRole.Writer)
        team = create_team(session, "Decision board")
        set_team_members(session, team, [member.id])

        assert grants.is_team_member(session, "decision-board", member) is True
        assert grants.is_team_member(session, team.id, member) is True
        assert grants.is_team_member(session, str(team.id), member) is True
        assert grants.is_team_member(session, "decision-board", other) is False
        assert grants.is_team_member(session, "no-such-team", member) is False
        assert grants.is_team_member(session, "decision-board", None) is False
        assert grants.is_team_member(session, "decision-board", synthetic_admin()) is False

    def test_inactive_member_is_not_a_member(self, session: Session) -> None:
        member = _user(session, UserRole.Reader)
        team = create_team(session, "Decision board")
        set_team_members(session, team, [member.id])
        member.is_active = False
        session.add(member)
        session.commit()
        assert grants.is_team_member(session, team.key, member) is False
        assert grants.teams_of(session, member) == []

    def test_teams_of_lists_every_team_by_name(self, session: Session) -> None:
        member = _user(session, UserRole.Reader)
        zeta = create_team(session, "Zeta board")
        alpha = create_team(session, "Alpha board")
        create_team(session, "Other board")
        set_team_members(session, zeta, [member.id])
        set_team_members(session, alpha, [member.id])
        assert [t.key for t in grants.teams_of(session, member)] == ["alpha-board", "zeta-board"]
        assert grants.teams_of(session, None) == []


@pytest.fixture
def editor_app(session: Session) -> Iterator[TestClient]:
    """A throwaway app with one route guarded by ``require_record_editor``."""
    app = FastAPI()
    guard = grants.require_record_editor(RECORD, id_param="project_id")

    @app.post("/projects/{project_id}")
    def edit(project_id: str, user: Annotated[User, Depends(guard)]) -> dict[str, str]:
        return {"project_id": project_id, "user": user.username}

    app.dependency_overrides[get_session] = lambda: session
    yield TestClient(app)


DEPENDENCY_MATRIX = [
    ("anonymous", None, 401),
    ("public_reader", None, 403),
    ("reader", None, 403),
    ("reader", "editor", 200),
    ("writer", None, 403),
    ("writer", "owner", 200),
    ("admin", None, 200),
]


@pytest.mark.parametrize(("caller", "level", "expected"), DEPENDENCY_MATRIX)
def test_require_record_editor_matrix(
    editor_app: TestClient,
    make_user: MakeUser,
    session: Session,
    caller: str,
    level: str | None,
    expected: int,
) -> None:
    headers: dict[str, str] = {}
    if caller != "anonymous":
        user, token = make_user(role=UserRole(caller))
        headers = {"Authorization": f"Bearer {token}"}
        if level is not None:
            grants.grant(session, RECORD, "p-1", user, level, by=None)
    assert editor_app.post("/projects/p-1", headers=headers).status_code == expected
    if level is not None:
        assert editor_app.post("/projects/p-2", headers=headers).status_code == 403


def test_require_record_editor_with_auth_disabled(
    editor_app: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv(config.AUTH_DISABLED_VAR, "1")
    resp = editor_app.post("/projects/p-1")
    assert resp.status_code == 200
    assert resp.json()["user"] == "local"
