"""Backups carry teams, memberships and record grants, and older backups without them restore."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlalchemy import Engine, event, func
from sqlmodel import Session, SQLModel, create_engine, select
from sqlmodel.pool import StaticPool

import app.models  # noqa: F401
from app.models.media_asset import MediaAsset
from app.models.record_grant import RecordGrant
from app.models.segment import Segment
from app.models.team import Team, TeamMember
from app.models.technology import Technology
from app.models.topic import Topic
from app.models.user import User, UserRole
from app.services import grants
from app.services.backup_service import (
    _NATURAL_KEYS,
    _TABLE_ORDER,
    export_backup,
    inspect_backup,
    restore_backup,
)
from app.services.teams import create_team, set_team_members

FIXTURE = Path(__file__).parent / "fixtures" / "backup-v0.8.10.zip"


def _empty_engine() -> Engine:
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )

    @event.listens_for(engine, "connect")
    def _fks_on(dbapi_conn: object, _: object) -> None:
        cursor = dbapi_conn.cursor()  # type: ignore[attr-defined]
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    SQLModel.metadata.create_all(engine)
    return engine


@pytest.fixture
def source() -> Iterator[Session]:
    engine = _empty_engine()
    with Session(engine) as session:
        yield session
    engine.dispose()


@pytest.fixture
def target() -> Iterator[Session]:
    engine = _empty_engine()
    with Session(engine) as session:
        yield session
    engine.dispose()


def _count(session: Session, model: type[SQLModel]) -> int:
    return session.exec(select(func.count()).select_from(model)).one()


def _user(session: Session, username: str, role: UserRole) -> User:
    user = User(
        username=username,
        first_name=username.title(),
        last_name="Tester",
        role=role.value,
        password_hash="x",
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def _seed_teams_and_grants(session: Session) -> tuple[Team, User, User]:
    owner = _user(session, "olga", UserRole.Writer)
    editor = _user(session, "rui", UserRole.Reader)
    team = create_team(session, "Decision board", "Decides on checkpoints")
    create_team(session, "Portfolio board")
    set_team_members(session, team, [owner.id, editor.id])
    grants.grant(session, "project", "p-1", owner, "owner", by=owner)
    grants.grant(session, "project", "p-1", editor, "editor", by=owner)
    return team, owner, editor


def test_new_tables_are_backed_up_after_their_parents() -> None:
    names = [name for name, _ in _TABLE_ORDER]
    assert names.index("user") < names.index("team_member")
    assert names.index("team") < names.index("team_member")
    assert names.index("user") < names.index("record_grant")
    assert _NATURAL_KEYS["team"] == "key"


def test_v0_8_10_backup_restores_into_a_fresh_database(target: Session) -> None:
    payload = FIXTURE.read_bytes()

    report = inspect_backup(target, payload)
    assert "team" not in report.table_counts
    assert report.table_counts["topic"] == 22

    restore_backup(target, payload, mode="fresh")

    assert _count(target, Topic) == 22
    assert _count(target, Technology) == 20
    assert _count(target, MediaAsset) == 20
    assert _count(target, Segment) == 3
    assert _count(target, Team) == 0
    assert _count(target, TeamMember) == 0
    assert _count(target, RecordGrant) == 0


@pytest.mark.parametrize("mode", ["fresh", "addon"])
def test_teams_and_grants_round_trip(source: Session, target: Session, mode: str) -> None:
    team, owner, editor = _seed_teams_and_grants(source)
    payload = export_backup(source, password="pw" if mode == "fresh" else None)

    restore_backup(target, payload, password="pw" if mode == "fresh" else None, mode=mode)

    restored = target.exec(select(Team).where(Team.key == "decision-board")).one()
    assert restored.id == team.id
    assert restored.description == "Decides on checkpoints"
    assert _count(target, Team) == 2
    assert {m.user_id for m in target.exec(select(TeamMember)).all()} == {owner.id, editor.id}
    rows = grants.list_grants(target, "project", "p-1")
    assert [(g.user_id, g.level, g.granted_by_name) for g in rows] == [
        (owner.id, "owner", "Olga Tester"),
        (editor.id, "editor", "Olga Tester"),
    ]
    restored_editor = target.get(User, editor.id)
    assert grants.can_edit_record(target, "project", "p-1", restored_editor) is True
    assert grants.is_team_member(target, "decision-board", restored_editor) is True


def test_fresh_restore_into_the_same_database_replaces_teams(source: Session) -> None:
    _seed_teams_and_grants(source)
    payload = export_backup(source)
    create_team(source, "Added after export")

    restore_backup(source, payload, mode="fresh")

    assert sorted(t.key for t in source.exec(select(Team)).all()) == [
        "decision-board",
        "portfolio-board",
    ]
    assert _count(source, TeamMember) == 2
    assert _count(source, RecordGrant) == 2


def test_addon_restore_skips_existing_teams_by_key(source: Session) -> None:
    _seed_teams_and_grants(source)
    payload = export_backup(source)

    report = inspect_backup(source, payload)
    team_conflicts = [c for c in report.conflicts if c.table == "team"]
    assert {c.incoming["key"] for c in team_conflicts} == {"decision-board", "portfolio-board"}
    assert all(c.natural_key == "key" for c in team_conflicts)

    counts = restore_backup(source, payload, mode="addon")
    assert counts["inserted"] == 0
    assert _count(source, Team) == 2
    assert _count(source, TeamMember) == 2
    assert _count(source, RecordGrant) == 2
