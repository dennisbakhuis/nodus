"""Backups carry methods, versions and bindings; older backups restore and get the bundled method."""

from __future__ import annotations

import io
import json
import zipfile
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import Engine, event, func
from sqlmodel import Session, SQLModel, create_engine, select
from sqlmodel.pool import StaticPool

import app.models  # noqa: F401
from app.models.method import AuthorityBinding, Method, MethodVersion
from app.models.team import Team
from app.models.topic import Topic
from app.models.user import User, UserRole
from app.services import methods as svc
from app.services.backup_service import (
    _NATURAL_KEYS,
    _TABLE_ORDER,
    BACKUP_FORMAT_VERSION,
    _parents_first,
    export_backup,
    inspect_backup,
    restore_backup,
)
from app.services.teams import create_team
from tests.test_methods_service import BUNDLED_KEY, minimal_definition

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


def _admin(session: Session) -> User:
    user = User(
        username="ada",
        first_name="Ada",
        last_name="Admin",
        role=UserRole.Admin.value,
        password_hash="x",
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def _seed_methods(session: Session) -> Team:
    admin = _admin(session)
    team = create_team(session, "Decision board")
    svc.import_definition(
        session, svc.parse_document(minimal_definition()), publish=True, actor=admin
    )
    method = svc.get_method(session, "idea-check")
    svc.save_draft(session, method, svc.parse_document(minimal_definition(name="Two")), actor=admin)
    svc.set_bindings(session, method, [("board", team.id)])
    return team


def test_method_tables_are_backed_up_after_their_parents() -> None:
    names = [name for name, _ in _TABLE_ORDER]
    assert names.index("user") < names.index("method_version")
    assert names.index("team") < names.index("authority_binding")
    assert names.index("method") < names.index("method_version")
    assert names.index("method") < names.index("authority_binding")
    assert _NATURAL_KEYS["method"] == "key"
    assert BACKUP_FORMAT_VERSION == 2


@pytest.mark.parametrize("mode", ["fresh", "addon"])
def test_methods_round_trip(source: Session, target: Session, mode: str) -> None:
    team = _seed_methods(source)
    payload = export_backup(source)
    with zipfile.ZipFile(io.BytesIO(payload)) as zf:
        assert json.loads(zf.read("manifest.json"))["format_version"] == 2

    restore_backup(target, payload, mode=mode)

    method = svc.get_method(target, "idea-check")
    assert [(v.version, v.status, v.created_by_name) for v in svc.versions_of(target, method)] == [
        (2, "draft", "Ada Admin"),
        (1, "published", "Ada Admin"),
    ]
    assert svc.stored_definition(svc.get_version(target, method, 2)).meta.name == "Two"
    binding = target.exec(select(AuthorityBinding)).one()
    assert (binding.authority_key, binding.team_id) == ("board", team.id)
    assert _count(target, Method) == 1


def test_help_and_editor_notes_survive_a_restore(source: Session, target: Session) -> None:
    data = minimal_definition()
    data["meta"]["overview"] = "How it works."
    data["meta"]["editor_note"] = "For admins."
    data["phases"][0]["help"] = "Phase help."
    data["phases"][0]["steps"][0]["editor_note"] = "Step note."
    svc.import_definition(source, svc.parse_document(data), publish=True)

    restore_backup(target, export_backup(source), mode="fresh")

    restored = svc.stored_definition(
        svc.get_version(target, svc.get_method(target, "idea-check"), 1)
    )
    assert (restored.meta.overview, restored.meta.editor_note) == ("How it works.", "For admins.")
    assert restored.phases[0].help == "Phase help."
    assert restored.phases[0].steps[0].editor_note == "Step note."


def test_addon_restore_keeps_a_local_method_and_remaps_team_bindings(
    source: Session, target: Session
) -> None:
    svc.seed_bundled_method(source)
    bundled = svc.get_method(source, BUNDLED_KEY)
    data = svc.definition_json(svc.get_version(source, bundled, 1))
    data["meta"]["name"] = "Changed elsewhere"
    svc.import_definition(source, svc.parse_document(data), publish=True)
    _seed_methods(source)
    payload = export_backup(source)

    svc.seed_bundled_method(target)
    local_team = create_team(target, "Decision board")
    local = svc.get_method(target, BUNDLED_KEY)

    report = inspect_backup(target, payload)
    assert {(c.table, c.natural_key) for c in report.conflicts} >= {
        ("method", "key"),
        ("method_version", None),
        ("team", "key"),
    }

    restore_backup(target, payload, mode="addon")

    assert [(v.version, v.status) for v in svc.versions_of(target, local)] == [(1, "published")]
    assert local.name == "Five-phase innovation funnel"
    imported = svc.get_method(target, "idea-check")
    assert [v.version for v in svc.versions_of(target, imported)] == [2, 1]
    binding = target.exec(
        select(AuthorityBinding).where(AuthorityBinding.method_id == imported.id)
    ).one()
    assert binding.team_id == local_team.id


def test_v0_8_10_backup_restores_fresh_and_gets_the_bundled_method(target: Session) -> None:
    payload = FIXTURE.read_bytes()
    assert inspect_backup(target, payload).format_version == 1

    restore_backup(target, payload, mode="fresh")

    assert _count(target, Topic) == 22
    method = svc.get_method(target, BUNDLED_KEY)
    published = svc.published_of(target, method)
    assert published is not None
    assert published.version == 1
    assert _count(target, AuthorityBinding) == 0


def test_fresh_restore_of_a_backup_with_methods_does_not_add_the_bundled_one(
    source: Session, target: Session
) -> None:
    _seed_methods(source)
    payload = export_backup(source)

    restore_backup(target, payload, mode="fresh")

    assert [m.key for m in target.exec(select(Method)).all()] == ["idea-check"]


def test_v0_8_10_backup_restores_in_addon_mode_into_a_database_with_data(
    target: Session,
) -> None:
    _admin(target)
    create_team(target, "Portfolio board")
    target.add(Topic(canonical_name="Local topic", slug="local-topic"))
    target.commit()
    svc.seed_bundled_method(target)

    counts = restore_backup(target, FIXTURE.read_bytes(), mode="addon")

    assert counts["inserted"] > 0
    assert _count(target, Topic) == 23
    children = target.exec(select(Topic).where(Topic.parent_topic_id.is_not(None))).all()  # type: ignore[union-attr]
    assert len(children) == 9
    assert all(target.get(Topic, child.parent_topic_id) is not None for child in children)
    assert _count(target, Method) == 1
    assert _count(target, MethodVersion) == 1


def test_parents_first_orders_children_after_parents() -> None:
    rows: list[dict[str, Any]] = [
        {"id": "c", "parent_topic_id": "b"},
        {"id": "b", "parent_topic_id": "a"},
        {"id": "x", "parent_topic_id": "outside"},
        {"id": "a", "parent_topic_id": None},
    ]

    ordered = [row["id"] for row in _parents_first("topic", rows)]

    assert ordered == ["a", "b", "c", "x"]
    assert _parents_first("segment", rows) is rows
