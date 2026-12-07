"""Strategic priorities, their project links and the expected decision date survive a backup."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date

import pytest
from sqlmodel import Session, select

from app.models.project import Project
from app.models.strategic_priority import ProjectStrategicPriority, StrategicPriority
from app.models.user import UserRole
from app.services import projects as svc
from app.services import strategic_priorities as priorities
from app.services.backup_service import (
    _NATURAL_KEYS,
    _TABLE_ORDER,
    export_backup,
    restore_backup,
)
from tests.project_helpers import new_project, publish_loop
from tests.test_methods_backup import _empty_engine
from tests.test_projects_backup import FIXTURE, _user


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


def test_tables_are_ordered_after_their_parents() -> None:
    names = [name for name, _ in _TABLE_ORDER]
    assert names.index("strategic_priority") < names.index("project_strategic_priority")
    assert names.index("project") < names.index("project_strategic_priority")
    assert _NATURAL_KEYS["strategic_priority"] == "key"


def _fill(source: Session) -> None:
    publish_loop(source)
    writer = _user(source, "wanda", UserRole.Writer)
    admin = _user(source, "ada", UserRole.Admin)
    priority = priorities.create_priority(source, admin, name="Grid capacity", description="d")
    project = new_project(source, writer)
    priorities.link_project(source, project, writer, priority.id, "Adds capacity")
    svc.update_project(
        source,
        project,
        writer,
        {"next_decision_date": date(2027, 1, 15)},
        svc.Definitions(source),
    )


@pytest.mark.parametrize("mode", ["fresh", "addon"])
def test_round_trip(source: Session, target: Session, mode: str) -> None:
    _fill(source)
    restore_backup(target, export_backup(source), mode=mode)

    priority = target.exec(select(StrategicPriority)).one()
    assert (priority.key, priority.name, priority.description) == (
        "grid-capacity",
        "Grid capacity",
        "d",
    )
    link = target.exec(select(ProjectStrategicPriority)).one()
    assert (link.priority_id, link.contribution) == (priority.id, "Adds capacity")
    assert target.exec(select(Project)).one().next_decision_date == date(2027, 1, 15)


def test_addon_matches_a_priority_by_key(source: Session, target: Session) -> None:
    _fill(source)
    local = StrategicPriority(key="grid-capacity", name="Grid capacity", sort_order=3)
    target.add(local)
    target.commit()
    restore_backup(target, export_backup(source), mode="addon")

    assert target.exec(select(StrategicPriority)).one().id == local.id
    assert target.exec(select(ProjectStrategicPriority)).one().priority_id == local.id


def test_v0_8_10_backup_still_restores(target: Session) -> None:
    restore_backup(target, FIXTURE.read_bytes(), mode="fresh")
    assert target.exec(select(StrategicPriority)).all() == []
