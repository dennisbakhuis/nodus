"""The project_initiative table is backed up and restored."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from sqlmodel import Session, select

from app.models.initiative import Initiative
from app.models.project_initiative import ProjectInitiative
from app.models.user import UserRole
from app.services import project_radar
from app.services.backup_service import _TABLE_ORDER, export_backup, restore_backup
from app.services.projects import TechnologyInput
from tests.project_helpers import new_project, publish_loop, technology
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


def test_table_is_ordered_after_its_parents() -> None:
    names = [name for name, _ in _TABLE_ORDER]
    assert names.index("initiative") < names.index("project_initiative")
    assert names.index("project") < names.index("project_initiative")


@pytest.mark.parametrize("mode", ["fresh", "addon"])
def test_round_trip(source: Session, target: Session, mode: str) -> None:
    publish_loop(source)
    writer = _user(source, "wanda", UserRole.Writer)
    tech = technology(source, "Edge AI")
    initiative = Initiative(technology_id=tech.id, title="Try", description="d")
    source.add(initiative)
    source.commit()
    project = new_project(source, writer, technologies=(TechnologyInput(tech.id, "Core"),))
    project_radar.link_initiative(source, project, writer, initiative.id)

    restore_backup(target, export_backup(source), mode=mode)

    link = target.exec(select(ProjectInitiative)).one()
    assert link.initiative_id == initiative.id
    assert link.created_by_name == "Wanda X"


def test_v0_8_10_backup_still_restores(target: Session) -> None:
    restore_backup(target, FIXTURE.read_bytes(), mode="fresh")
    assert target.exec(select(ProjectInitiative)).all() == []
