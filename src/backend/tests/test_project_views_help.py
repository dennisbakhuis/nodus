"""The project detail carries the help and decider details the checkpoint cards show."""

from __future__ import annotations

from sqlmodel import Session

from app.models.user import User, UserRole
from app.services import methods as method_service
from app.services.project_views import project_detail
from tests.project_helpers import (
    enable_funnel,
    loop_definition,
    new_project,
)

EDITOR_NOTE = "Private note for editors"


def _admin(session: Session) -> User:
    user = User(
        username="help-admin",
        first_name="Help",
        last_name="Admin",
        role=UserRole.Admin.value,
        password_hash="x",
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def _publish_with_help(session: Session) -> None:
    definition = loop_definition()
    phase = definition["phases"][0]
    phase["help"] = "Phase help"
    phase["editor_note"] = EDITOR_NOTE
    phase["steps"][0]["help"] = "Step help"
    phase["steps"][0]["editor_note"] = EDITOR_NOTE
    phase["checkpoints"][1]["help"] = "Checkpoint help"
    phase["checkpoints"][1]["editor_note"] = EDITOR_NOTE
    method_service.import_definition(
        session, method_service.parse_document(definition), publish=True
    )
    enable_funnel(session)


def test_detail_carries_help_for_phase_steps_and_checkpoints(session: Session) -> None:
    _publish_with_help(session)
    admin = _admin(session)
    project = new_project(session, admin)

    body = project_detail(session, project, admin)
    phase = body["current_phase"]
    checkpoints = {c["key"]: c for c in phase["checkpoints"]}

    assert phase["help"] == "Phase help"
    assert phase["steps"][0]["help"] == "Step help"
    assert checkpoints["a-gate"]["help"] == "Checkpoint help"
    assert checkpoints["a-check"]["help"] is None
    assert checkpoints["a-gate"]["wait_days"] is None
    assert [o["label"] for o in checkpoints["a-gate"]["outcomes"]][:2] == ["Go", "Go: build"]
    assert checkpoints["a-gate"]["outcomes"][3]["effect"] == "hold"
    assert EDITOR_NOTE not in repr(body)


def test_decider_names_come_with_the_checkpoint(session: Session) -> None:
    _publish_with_help(session)
    admin = _admin(session)
    project = new_project(session, admin)
    body = project_detail(session, project, admin)

    assert "@" not in repr(body["current_phase"]["checkpoints"])
    for checkpoint in body["current_phase"]["checkpoints"]:
        assert isinstance(checkpoint["deciders"], list)
