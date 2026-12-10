"""Backups carry projects with their grants, links, decisions, actions and events."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlalchemy import func
from sqlmodel import Session, SQLModel, select

from app.models.project import (
    CheckpointAttempt,
    Project,
    ProjectAction,
    ProjectCounter,
    ProjectEvent,
    ProjectLink,
    ProjectRelation,
    ProjectRoleAssignment,
    ProjectTechnology,
)
from app.models.record_grant import RecordGrant
from app.models.user import User, UserRole
from app.services import project_checkpoints as cp
from app.services import projects as svc
from app.services.backup_service import (
    _NATURAL_KEYS,
    _TABLE_ORDER,
    export_backup,
    restore_backup,
)
from app.services.projects import ActionInput, Definitions, TechnologyInput
from tests.project_helpers import new_project, pass_check, publish_loop, technology
from tests.test_methods_backup import _empty_engine

FIXTURE = Path(__file__).parent / "fixtures" / "backup-v0.8.10.zip"
PROJECT_TABLES = (
    Project,
    ProjectCounter,
    ProjectRoleAssignment,
    ProjectTechnology,
    ProjectLink,
    ProjectRelation,
    CheckpointAttempt,
    ProjectAction,
    ProjectEvent,
)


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
        last_name="X",
        role=role.value,
        password_hash="x",
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def _seed(session: Session) -> Project:
    publish_loop(session)
    writer = _user(session, "wanda", UserRole.Writer)
    reader = _user(session, "rex", UserRole.Reader)
    tech = technology(session, "Edge AI")
    project = new_project(
        session, writer, technologies=(TechnologyInput(tech.id, "Core"),), track_key="alpha"
    )
    other = new_project(session, writer, title="Partner")
    defs = Definitions(session)
    svc.add_editor(session, project, writer, reader.id)
    svc.add_link(session, project, writer, label="Plan", url="https://example.org/plan")
    svc.add_role(session, project, writer, defs, role_key="sponsor", user_id=reader.id)
    svc.add_relation(session, project, writer, to_identifier=other.identifier, kind="paired")
    pass_check(session, project, writer)
    first = cp.record_decision(
        session,
        project,
        writer,
        defs,
        "a-gate",
        cp.DecisionInput(outcome_key="go", conditions=(ActionInput(text="Ask security"),)),
    )
    cp.record_decision(
        session,
        project,
        writer,
        defs,
        "a-gate",
        cp.DecisionInput(outcome_key="go-buy", supersedes_id=first.id),
    )
    return project


def test_project_tables_are_backed_up_after_their_parents() -> None:
    names = [name for name, _ in _TABLE_ORDER]
    for model in PROJECT_TABLES:
        assert model.__tablename__ in names
    assert names.index("method_version") < names.index("project")
    assert names.index("technology") < names.index("project_technology")
    assert names.index("project") < names.index("checkpoint_attempt")
    assert names.index("checkpoint_attempt") < names.index("project_action")
    assert _NATURAL_KEYS["project"] == "identifier"
    assert _NATURAL_KEYS["project_counter"] == "prefix"


@pytest.mark.parametrize("mode", ["fresh", "addon"])
def test_projects_round_trip(source: Session, target: Session, mode: str) -> None:
    project = _seed(source)
    counts = {m.__tablename__: _count(source, m) for m in PROJECT_TABLES}
    grant_count = _count(source, RecordGrant)
    payload = export_backup(source)

    restore_backup(target, payload, mode=mode)

    assert {m.__tablename__: _count(target, m) for m in PROJECT_TABLES} == counts
    assert _count(target, RecordGrant) == grant_count
    restored = svc.get_project(target, project.identifier)
    assert (restored.phase_key, svc.loads(restored.paths)) == ("build", {"way": "buy"})
    attempts = target.exec(select(CheckpointAttempt)).all()
    assert sum(1 for a in attempts if a.supersedes_id is not None) == 1
    writer = target.exec(select(User).where(User.username == "wanda")).one()
    assert svc.can_edit(target, restored, writer)
    next_project = new_project(target, writer, title="After restore")
    assert next_project.identifier == "TST-0003"


def test_addon_keeps_a_local_project_with_the_same_identifier(
    source: Session, target: Session
) -> None:
    _seed(source)
    payload = export_backup(source)
    publish_loop(target)
    local_writer = _user(target, "local", UserRole.Writer)
    local = new_project(target, local_writer, title="Local one")

    restore_backup(target, payload, mode="addon")

    assert svc.get_project(target, "TST-0001").title == "Local one"
    assert svc.get_project(target, "TST-0002").title == "Partner"
    assert target.exec(select(ProjectEvent).where(ProjectEvent.project_id == local.id)).all()
    assert _count(target, CheckpointAttempt) == 0
    assert _count(target, ProjectLink) == 0


def test_v0_8_10_backup_still_restores(target: Session) -> None:
    restore_backup(target, FIXTURE.read_bytes(), mode="fresh")
    assert all(_count(target, m) == 0 for m in PROJECT_TABLES)
