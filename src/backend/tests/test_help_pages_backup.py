"""The help page overrides and their revisions are backed up and restored."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from sqlmodel import Session, select

from app.auth import synthetic_admin
from app.models.help_page import HelpPage, HelpPageRevision
from app.models.user import UserRole
from app.services import help_pages as svc
from app.services.backup_service import (
    _NATURAL_KEYS,
    _TABLE_ORDER,
    export_backup,
    inspect_backup,
    restore_backup,
)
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


def test_tables_follow_user_and_pages_match_on_slug() -> None:
    names = [name for name, _ in _TABLE_ORDER]
    assert names.index("user") < names.index("help_page")
    assert names.index("help_page") < names.index("help_page_revision")
    assert _NATURAL_KEYS["help_page"] == "slug"


@pytest.mark.parametrize("mode", ["fresh", "addon"])
def test_round_trip(source: Session, target: Session, mode: str) -> None:
    admin = _user(source, "ada", UserRole.Admin)
    svc.save_page(source, "radar", "One", admin, base_hash="h1")
    svc.save_page(source, "radar", "Two", admin, keep_base_hash=True)
    svc.save_page(source, "projects-board", "Board", synthetic_admin())
    svc.reset_page(source, "projects-board", admin)

    restore_backup(target, export_backup(source), mode=mode)

    page = target.exec(select(HelpPage)).one()
    assert (page.slug, page.markdown, page.base_hash) == ("radar", "Two", "h1")
    assert page.updated_by_name == "Ada X"
    assert page.updated_by_id == admin.id
    revisions = [
        (r.slug, r.number, r.action, r.markdown, r.saved_by_name)
        for r in target.exec(select(HelpPageRevision)).all()
    ]
    assert sorted(revisions) == [
        ("projects-board", 1, "saved", "Board", "Local Admin"),
        ("projects-board", 2, "reset", "Board", "Ada X"),
        ("radar", 1, "saved", "One", "Ada X"),
        ("radar", 2, "saved", "Two", "Ada X"),
    ]


def test_addon_follows_a_user_matched_by_username(source: Session, target: Session) -> None:
    remote = _user(source, "ada", UserRole.Admin)
    local = _user(target, "ada", UserRole.Admin)
    assert remote.id != local.id
    svc.save_page(source, "tree", "Tree", remote)

    restore_backup(target, export_backup(source), mode="addon")

    page = target.exec(select(HelpPage)).one()
    assert page.updated_by_id == local.id
    assert target.exec(select(HelpPageRevision)).one().saved_by_id == local.id


def test_addon_reports_a_page_conflict_by_slug(source: Session, target: Session) -> None:
    svc.save_page(source, "radar", "Remote", synthetic_admin())
    svc.save_page(target, "radar", "Local", synthetic_admin())
    payload = export_backup(source)

    report = inspect_backup(target, payload)
    conflicts = [(c.table, c.natural_key) for c in report.conflicts if c.table == "help_page"]
    assert conflicts == [("help_page", "slug")]

    restore_backup(target, payload, mode="addon")
    assert target.exec(select(HelpPage)).one().markdown == "Local"
    restore_backup(target, payload, mode="addon", resolutions={"help_page:radar": "overwrite"})
    assert target.exec(select(HelpPage)).one().markdown == "Remote"


def test_fresh_restore_of_an_older_backup_clears_the_pages(target: Session) -> None:
    svc.save_page(target, "radar", "Local", synthetic_admin())
    restore_backup(target, FIXTURE.read_bytes(), mode="fresh")
    assert target.exec(select(HelpPage)).all() == []
    assert target.exec(select(HelpPageRevision)).all() == []


def test_addon_restore_of_an_older_backup_keeps_the_pages(target: Session) -> None:
    svc.save_page(target, "radar", "Local", synthetic_admin())
    restore_backup(target, FIXTURE.read_bytes(), mode="addon")
    assert target.exec(select(HelpPage)).one().markdown == "Local"
