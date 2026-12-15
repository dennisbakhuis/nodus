"""Funnel integrity, round 2: open more-info requests, reopened approvals, hand-over and advance races."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm.attributes import set_committed_value
from sqlmodel import Session, col, select

from app import config
from app.models.decision import CheckpointReview
from app.models.project import AttemptKind, AttemptStatus, CheckpointAttempt, Project
from app.models.record_grant import GrantLevel, RecordGrant
from app.models.user import User, UserRole
from app.services import project_checkpoints as checkpoints
from app.services import project_decisions as decisions
from app.services import projects as svc
from app.services.projects import ProjectConflictError, ProjectForbiddenError
from tests import assessment_helpers
from tests.assessment_helpers import SAFE, SW, sa_world
from tests.decision_helpers import DW, decision_world
from tests.project_helpers import new_project, publish_loop

FLAG_HOSTING = SAFE | {"hosting": "supplier"}

MakeUser = Callable[..., tuple[User, str]]


@pytest.fixture
def dw(session: Session, anon_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> DW:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)
    return decision_world(session, anon_client)


def _open_attempt(session: Session, project: Project, key: str) -> CheckpointAttempt:
    row = decisions.open_attempt(session, project, key)
    assert row is not None
    session.refresh(row)
    return row


def _reviews(session: Session, attempt_id: uuid.UUID) -> dict[str, CheckpointReview]:
    rows = session.exec(
        select(CheckpointReview)
        .where(col(CheckpointReview.attempt_id) == attempt_id)
        .execution_options(populate_existing=True)
    ).all()
    return {r.authority_key: r for r in rows}


def _security_asks_for_more(dw: DW, attempt_id: uuid.UUID) -> None:
    response = dw.call(
        "security_member",
        "POST",
        f"/attempts/{attempt_id}/reviews",
        {"result": "more_info", "rationale": "Which supplier?"},
    )
    assert response.status_code == 201, response.text


def test_decision_does_not_close_an_attempt_while_another_authority_asks_for_more(
    dw: DW,
) -> None:
    dw.to_phase("middle")
    assert dw.submit("dual-gate").status_code == 201
    attempt = _open_attempt(dw.session, dw.project, "dual-gate")
    _security_asks_for_more(dw, attempt.id)

    response = dw.decide("board_member", key="dual-gate")

    assert response.status_code == 201, response.text
    assert dw.refresh().phase_key == "middle"
    dw.session.refresh(attempt)
    assert attempt.status == AttemptStatus.Open.value
    reviews = _reviews(dw.session, attempt.id)
    assert reviews["board"].status == "passed"
    assert reviews["security"].status == "more_info"


def test_rejection_still_closes_an_attempt_while_another_authority_asks_for_more(
    dw: DW,
) -> None:
    dw.to_phase("middle")
    assert dw.submit("dual-gate").status_code == 201
    attempt = _open_attempt(dw.session, dw.project, "dual-gate")
    _security_asks_for_more(dw, attempt.id)

    response = dw.decide("board_member", "hold", key="dual-gate", rationale="Too risky")

    assert response.status_code == 201, response.text
    dw.session.refresh(attempt)
    assert attempt.status == AttemptStatus.Decided.value


@pytest.fixture
def always_review_world(
    session: Session, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> SW:
    return sa_world(session, client, monkeypatch, always_review=["architecture"])


def _ask_more_info(w: SW, attempt_id: uuid.UUID) -> None:
    response = w.review("sec_member", attempt_id, "more_info", rationale="Which one exactly?")
    assert response.status_code == 201, response.text


def _reply(w: SW, body: dict[str, Any]) -> Any:
    return w.call("editor", "POST", w.cp("sa-check", "/assessment/reply"), body)


def test_reply_reopens_an_always_review_approval_when_any_answer_changes(
    always_review_world: SW,
) -> None:
    w = always_review_world
    w.fill(FLAG_HOSTING)
    attempt = _open_attempt(w.session, w.project, "sa-check")
    assert w.review("arch_member", attempt.id, "approve").status_code == 201
    _ask_more_info(w, attempt.id)
    assert _reviews(w.session, attempt.id)["architecture"].status == "passed"

    response = _reply(w, {"text": "Cloud then", "answers": {"arch-sec": {"hosting": "cloud"}}})
    assert response.status_code == 200, response.text

    architecture = _reviews(w.session, attempt.id)["architecture"]
    assert architecture.status == "pending"
    assert architecture.decided_at is None
    assert architecture.decided_by_name is None


def test_reply_without_changed_answers_keeps_an_always_review_approval(
    always_review_world: SW,
) -> None:
    w = always_review_world
    w.fill(FLAG_HOSTING)
    attempt = _open_attempt(w.session, w.project, "sa-check")
    assert w.review("arch_member", attempt.id, "approve").status_code == 201
    _ask_more_info(w, attempt.id)

    response = _reply(w, {"text": "West Europe"})
    assert response.status_code == 200, response.text

    assert _reviews(w.session, attempt.id)["architecture"].status == "passed"


def test_reply_reopens_a_checkpoint_authority_approval_when_any_answer_changes(
    session: Session, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    original = assessment_helpers.sa_definition

    def with_board(**options: Any) -> dict[str, Any]:
        definition = original(**options)
        definition["phases"][0]["checkpoints"][0].update(
            rule="objection_window", authorities=["board"], wait_days=3
        )
        return definition

    monkeypatch.setattr(assessment_helpers, "sa_definition", with_board)
    w = sa_world(session, client, monkeypatch)
    w.fill(FLAG_HOSTING)
    attempt = _open_attempt(w.session, w.project, "sa-check")
    assert w.review("board_member", attempt.id, "approve").status_code == 201
    _ask_more_info(w, attempt.id)
    assert _reviews(w.session, attempt.id)["board"].status == "passed"

    response = _reply(w, {"text": "Cloud then", "answers": {"arch-sec": {"hosting": "cloud"}}})
    assert response.status_code == 200, response.text

    assert _reviews(w.session, attempt.id)["board"].status == "pending"


def _owner_grants(session: Session, project: Project) -> list[RecordGrant]:
    return list(
        session.exec(
            select(RecordGrant)
            .where(RecordGrant.record_id == str(project.id))
            .where(RecordGrant.level == GrantLevel.Owner.value)
        ).all()
    )


def test_owner_cannot_hand_the_project_to_a_reviewer_while_a_checkpoint_is_open(
    dw: DW,
) -> None:
    assert dw.submit("board-gate").status_code == 201
    owner, reviewer = dw.users["owner"], dw.users["board_member"]

    with pytest.raises(ProjectForbiddenError):
        svc.transfer_owner(dw.session, dw.project, owner, reviewer.id)

    assert [g.user_id for g in _owner_grants(dw.session, dw.project)] == [owner.id]


def test_admin_can_hand_the_project_to_a_reviewer_while_a_checkpoint_is_open(dw: DW) -> None:
    assert dw.submit("board-gate").status_code == 201
    reviewer = dw.users["board_member"]

    svc.transfer_owner(dw.session, dw.project, dw.users["admin"], reviewer.id)

    assert [g.user_id for g in _owner_grants(dw.session, dw.project)] == [reviewer.id]


def test_owner_can_hand_the_project_to_a_reviewer_when_no_checkpoint_is_open(dw: DW) -> None:
    reviewer = dw.users["board_member"]

    svc.transfer_owner(dw.session, dw.project, dw.users["owner"], reviewer.id)

    assert [g.user_id for g in _owner_grants(dw.session, dw.project)] == [reviewer.id]


def test_owner_can_hand_the_project_to_a_non_reviewer_while_a_checkpoint_is_open(
    dw: DW,
) -> None:
    assert dw.submit("board-gate").status_code == 201
    colleague = dw.users["writer"]

    svc.transfer_owner(dw.session, dw.project, dw.users["owner"], colleague.id)

    assert [g.user_id for g in _owner_grants(dw.session, dw.project)] == [colleague.id]


@pytest.fixture
def build_project(session: Session, make_user: MakeUser) -> tuple[Project, User]:
    publish_loop(session)
    owner = make_user(role=UserRole.Writer, username="adv_owner")[0]
    admin = make_user(role=UserRole.Admin, username="adv_admin")[0]
    project = new_project(session, owner)
    svc.correct_phase(
        session,
        project,
        admin,
        svc.Definitions(session),
        phase_key="build",
        reason="Test setup",
    )
    session.refresh(project)
    return project, owner


def _advances(session: Session, project: Project) -> list[CheckpointAttempt]:
    return list(
        session.exec(
            select(CheckpointAttempt)
            .where(col(CheckpointAttempt.project_id) == project.id)
            .where(col(CheckpointAttempt.kind) == AttemptKind.Advance.value)
        ).all()
    )


def test_advance_moves_the_project_to_the_next_phase(
    session: Session, build_project: tuple[Project, User]
) -> None:
    project, owner = build_project

    checkpoints.advance(session, project, owner, svc.Definitions(session))

    session.refresh(project)
    assert project.phase_key == "close"
    assert len(_advances(session, project)) == 1


def test_advance_refuses_a_project_stopped_meanwhile(
    session: Session, build_project: tuple[Project, User], monkeypatch: pytest.MonkeyPatch
) -> None:
    project, owner = build_project
    stale_updated_at = project.updated_at
    original = checkpoints.next_phase

    def stopped_after_the_read(*args: Any, **kwargs: Any) -> Any:
        result = original(*args, **kwargs)
        session.exec(
            update(Project)
            .where(col(Project.id) == project.id)
            .values(status="stopped", updated_at=datetime.now(UTC) + timedelta(seconds=5))
            .execution_options(synchronize_session=False)
        )
        session.commit()
        set_committed_value(project, "status", "active")
        set_committed_value(project, "updated_at", stale_updated_at)
        return result

    monkeypatch.setattr(checkpoints, "next_phase", stopped_after_the_read)

    with pytest.raises(ProjectConflictError):
        checkpoints.advance(session, project, owner, svc.Definitions(session))

    stored = session.get(Project, project.id, populate_existing=True)
    assert stored is not None
    assert (stored.phase_key, stored.status) == ("build", "stopped")
    assert _advances(session, project) == []
