"""Funnel workflow integrity: stale approvals, objection clocks, archive freeze and races.

Each race is simulated deterministically: the stored row is changed behind the
session's back at the moment the code under test has already read it.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm.attributes import set_committed_value
from sqlmodel import Session, col, select

from app.models.decision import CheckpointReview, ProjectProposal, ProposalStatus
from app.models.project import (
    AttemptStatus,
    CheckpointAttempt,
    Project,
    ProjectEvent,
    ProjectRelation,
)
from app.models.record_grant import GrantLevel, RecordGrant
from app.models.user import User, UserRole
from app.services import project_assessments as assessments
from app.services import project_decisions as decisions
from app.services import projects as svc
from app.services import proposals
from app.services.projects import (
    ProjectConflictError,
    ProjectForbiddenError,
)
from tests.assessment_helpers import SAFE, SW, sa_world
from tests.decision_helpers import DECK, publish_deck
from tests.project_helpers import new_project, publish_loop

FLAG_BOTH = SAFE | {"hosting": "supplier", "new-tech": True}
FLAG_HOSTING = SAFE | {"hosting": "supplier"}

MakeUser = Callable[..., tuple[User, str]]


@pytest.fixture
def w(session: Session, client: TestClient, monkeypatch: pytest.MonkeyPatch) -> SW:
    return sa_world(session, client, monkeypatch)


def _open_attempt(w: SW, key: str = "sa-check") -> CheckpointAttempt:
    row = decisions.open_attempt(w.session, w.project, key)
    assert row is not None
    w.session.refresh(row)
    return row


def _reviews(w: SW, attempt_id: uuid.UUID) -> dict[str, CheckpointReview]:
    rows = w.session.exec(
        select(CheckpointReview)
        .where(col(CheckpointReview.attempt_id) == attempt_id)
        .execution_options(populate_existing=True)
    ).all()
    return {r.authority_key: r for r in rows}


def _reply(w: SW, body: dict[str, Any]) -> Any:
    return w.call("editor", "POST", w.cp("sa-check", "/assessment/reply"), body)


def _ask_more_info(w: SW, attempt_id: uuid.UUID, who: str = "sec_member") -> None:
    response = w.review(who, attempt_id, "more_info", rationale="Which one exactly?")
    assert response.status_code == 201, response.text


def _in_attempt_doc(w: SW, attempt: CheckpointAttempt) -> dict[str, Any]:
    w.session.refresh(attempt)
    return json.loads(attempt.answers)


def test_reply_changing_an_approved_answer_reopens_that_authority(w: SW) -> None:
    w.fill(FLAG_BOTH)
    attempt = _open_attempt(w)
    assert w.review("arch_member", attempt.id, "approve").status_code == 201
    _ask_more_info(w, attempt.id)
    assert _reviews(w, attempt.id)["architecture"].status == "passed"

    response = _reply(w, {"text": "Revised", "answers": {"arch-sec": {"integrations": 3}}})
    assert response.status_code == 200, response.text

    reviews = _reviews(w, attempt.id)
    architecture = reviews["architecture"]
    assert architecture.status == "pending"
    assert architecture.decided_at is None
    assert architecture.decided_by_name is None
    assert architecture.decision_date is None
    assert architecture.rationale is None
    assert reviews["security"].status == "pending"

    assert w.review("sec_member", attempt.id, "approve").status_code == 201
    assert _open_attempt(w).status == AttemptStatus.Open.value


def test_reply_changing_another_authoritys_answer_keeps_an_approval(w: SW) -> None:
    w.fill(FLAG_BOTH)
    attempt = _open_attempt(w)
    assert w.review("arch_member", attempt.id, "approve").status_code == 201
    _ask_more_info(w, attempt.id)

    response = _reply(w, {"text": "Cloud then", "answers": {"arch-sec": {"hosting": "cloud"}}})
    assert response.status_code == 200, response.text

    reviews = _reviews(w, attempt.id)
    assert reviews["architecture"].status == "passed"
    assert reviews["security"].status == "pending"


def test_reply_turning_a_window_into_decide_mode_drops_the_clock(w: SW) -> None:
    w.fill(SAFE)
    attempt = _open_attempt(w)
    assert attempt.due_at is not None
    _ask_more_info(w, attempt.id)

    response = _reply(w, {"text": "Supplier", "answers": {"arch-sec": {"hosting": "supplier"}}})
    assert response.status_code == 200, response.text

    attempt = _open_attempt(w)
    doc = _in_attempt_doc(w, attempt)
    assert doc["mode"] == assessments.MODE_DECIDE
    assert attempt.due_at is None
    assert attempt.paused_at is None
    assert "remaining_days" not in doc

    w.clock.advance(days=60)
    assert assessments.sweep(w.session) == 0
    assert _open_attempt(w).status == AttemptStatus.Open.value
    assert {r.status for r in _reviews(w, attempt.id).values()} == {"pending"}


def test_reply_keeping_window_mode_still_resumes_the_clock(w: SW) -> None:
    w.fill(SAFE)
    attempt = _open_attempt(w)
    _ask_more_info(w, attempt.id)

    response = _reply(w, {"text": "West Europe"})
    assert response.status_code == 200, response.text

    attempt = _open_attempt(w)
    assert attempt.due_at is not None
    assert attempt.paused_at is None


def test_expiry_does_not_pass_an_attempt_that_is_no_longer_in_window_mode(w: SW) -> None:
    w.fill(SAFE)
    attempt = _open_attempt(w)
    doc = json.loads(attempt.answers)
    doc["mode"] = assessments.MODE_DECIDE
    w.session.exec(
        update(CheckpointAttempt)
        .where(col(CheckpointAttempt.id) == attempt.id)
        .values(answers=json.dumps(doc))
    )
    w.session.commit()
    w.clock.advance(days=60)

    assert assessments.sweep(w.session) == 0
    assert _open_attempt(w).status == AttemptStatus.Open.value
    assert {r.status for r in _reviews(w, attempt.id).values()} == {"pending"}


def test_expiry_still_passes_a_window_attempt(w: SW) -> None:
    w.fill(SAFE)
    attempt = _open_attempt(w)
    w.clock.advance(days=60)

    assert assessments.sweep(w.session) == 1
    w.session.refresh(attempt)
    assert attempt.status == AttemptStatus.Decided.value


@pytest.fixture
def loop_users(session: Session, make_user: MakeUser) -> tuple[User, User]:
    publish_loop(session)
    first = make_user(role=UserRole.Writer, username="rel_first")[0]
    second = make_user(role=UserRole.Writer, username="rel_second")[0]
    return first, second


def test_relation_cannot_be_removed_through_an_archived_project(
    session: Session, loop_users: tuple[User, User]
) -> None:
    first, second = loop_users
    project_a = new_project(session, first, "Project A")
    project_b = new_project(session, second, "Project B")
    relation = svc.add_relation(
        session, project_a, first, to_identifier=project_b.identifier, kind="related"
    )
    svc.archive(session, project_b, second)

    with pytest.raises(ProjectConflictError):
        svc.remove_relation(session, project_a, second, relation.id)

    assert session.get(ProjectRelation, relation.id) is not None
    kinds = session.exec(select(ProjectEvent.kind).where(ProjectEvent.project_id == project_a.id))
    assert "relation_removed" not in kinds.all()


def test_relation_can_be_removed_while_both_projects_are_active(
    session: Session, loop_users: tuple[User, User]
) -> None:
    first, second = loop_users
    project_a = new_project(session, first, "Project A")
    project_b = new_project(session, second, "Project B")
    relation = svc.add_relation(
        session, project_a, first, to_identifier=project_b.identifier, kind="related"
    )

    svc.remove_relation(session, project_a, second, relation.id)

    assert session.get(ProjectRelation, relation.id) is None


def _decide_between_read_and_write(
    monkeypatch: pytest.MonkeyPatch, session: Session, target: Any, name: str
) -> None:
    """Commit every open attempt as decided right after ``target.name`` first returns.

    An attempt that the call returns keeps its stale open status in memory.
    """
    original = getattr(target, name)
    fired: list[bool] = []

    def wrapper(*args: Any, **kwargs: Any) -> Any:
        result = original(*args, **kwargs)
        if not fired:
            fired.append(True)
            session.exec(
                update(CheckpointAttempt)
                .where(col(CheckpointAttempt.status) == AttemptStatus.Open.value)
                .values(status=AttemptStatus.Decided.value)
                .execution_options(synchronize_session=False)
            )
            session.commit()
            if isinstance(result, CheckpointAttempt):
                set_committed_value(result, "status", AttemptStatus.Open.value)
        return result

    monkeypatch.setattr(target, name, wrapper)


def test_void_open_attempts_skips_an_attempt_decided_meanwhile(
    w: SW, monkeypatch: pytest.MonkeyPatch
) -> None:
    w.fill(FLAG_HOSTING)
    attempt = _open_attempt(w)
    _decide_between_read_and_write(monkeypatch, w.session, svc, "loads")

    count = svc.void_open_attempts(w.session, w.project, w.users["owner"], "Phase left")
    w.session.commit()

    assert count == 0
    w.session.refresh(attempt)
    assert attempt.status == AttemptStatus.Decided.value
    assert "withdrawal" not in json.loads(attempt.evidence)
    kinds = w.session.exec(
        select(ProjectEvent.kind).where(ProjectEvent.project_id == w.project.id)
    ).all()
    assert "submission_withdrawn" not in kinds


def test_void_open_attempts_withdraws_an_open_attempt(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    attempt = _open_attempt(w)

    count = svc.void_open_attempts(w.session, w.project, w.users["owner"], "Phase left")
    w.session.commit()

    assert count == 1
    w.session.refresh(attempt)
    assert attempt.status == AttemptStatus.Withdrawn.value
    assert json.loads(attempt.evidence)["withdrawal"]["voided"] is True


def test_withdraw_refuses_an_attempt_decided_meanwhile(
    w: SW, monkeypatch: pytest.MonkeyPatch
) -> None:
    w.fill(FLAG_HOSTING)
    attempt = _open_attempt(w)
    _decide_between_read_and_write(monkeypatch, w.session, decisions, "open_attempt")

    with pytest.raises(ProjectConflictError):
        decisions.withdraw(
            w.session,
            w.project,
            w.users["editor"],
            svc.Definitions(w.session),
            "sa-check",
            "Changed my mind",
        )

    w.session.refresh(attempt)
    assert attempt.status == AttemptStatus.Decided.value
    assert "withdrawal" not in json.loads(attempt.evidence)


def test_withdraw_still_withdraws_an_open_attempt(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    attempt = _open_attempt(w)

    result = decisions.withdraw(
        w.session,
        w.project,
        w.users["editor"],
        svc.Definitions(w.session),
        "sa-check",
        "Changed my mind",
    )

    assert result.id == attempt.id
    assert result.status == AttemptStatus.Withdrawn.value
    assert json.loads(result.evidence)["withdrawal"]["reason"] == "Changed my mind"


def _ownerless_project(session: Session, writer: User) -> Project:
    project = new_project(session, writer)
    for grant in session.exec(
        select(RecordGrant).where(RecordGrant.record_id == str(project.id))
    ).all():
        session.delete(grant)
    session.commit()
    session.refresh(project)
    return project


def _owner_grants(session: Session, project: Project) -> list[RecordGrant]:
    return list(
        session.exec(
            select(RecordGrant)
            .where(RecordGrant.record_id == str(project.id))
            .where(RecordGrant.level == GrantLevel.Owner.value)
        ).all()
    )


def test_a_writer_claims_an_ownerless_project_once(
    session: Session, loop_users: tuple[User, User]
) -> None:
    first, second = loop_users
    project = _ownerless_project(session, first)

    svc.transfer_owner(session, project, first, first.id)

    assert [g.user_id for g in _owner_grants(session, project)] == [first.id]
    with pytest.raises(ProjectForbiddenError):
        svc.transfer_owner(session, project, second, second.id)
    assert len(_owner_grants(session, project)) == 1


def test_claim_of_an_ownerless_project_refuses_when_another_claim_got_there_first(
    session: Session, loop_users: tuple[User, User], monkeypatch: pytest.MonkeyPatch
) -> None:
    first, second = loop_users
    project = _ownerless_project(session, first)
    original = svc._internal_user

    def interleaved(*args: Any, **kwargs: Any) -> User:
        session.exec(
            update(Project)
            .where(col(Project.id) == project.id)
            .values(updated_at=datetime.now(UTC) + timedelta(seconds=5))
            .execution_options(synchronize_session=False)
        )
        return original(*args, **kwargs)

    monkeypatch.setattr(svc, "_internal_user", interleaved)

    with pytest.raises(ProjectConflictError):
        svc.transfer_owner(session, project, second, second.id)

    assert _owner_grants(session, project) == []


@pytest.fixture
def proposal_users(session: Session, make_user: MakeUser) -> tuple[User, User]:
    publish_deck(session)
    reader = make_user(role=UserRole.Reader, username="prop_reader")[0]
    writer = make_user(role=UserRole.Writer, username="prop_writer")[0]
    return reader, writer


def _submitted_proposal(session: Session, proposer: User) -> ProjectProposal:
    row = proposals.create(
        session,
        proposer,
        proposals.ProposalInput(method_key=DECK, title="Smart sensors", summary="Sense things"),
    )
    return proposals.submit(session, row, proposer)


def _set_status_behind_the_back(session: Session, row: ProjectProposal, status: str) -> None:
    session.exec(
        update(ProjectProposal)
        .where(col(ProjectProposal.id) == row.id)
        .values(status=status)
        .execution_options(synchronize_session=False)
    )
    session.commit()
    set_committed_value(row, "status", ProposalStatus.Submitted.value)


def test_withdraw_refuses_a_proposal_accepted_meanwhile(
    session: Session, proposal_users: tuple[User, User]
) -> None:
    reader, _ = proposal_users
    row = _submitted_proposal(session, reader)
    assert row.status == "submitted"
    _set_status_behind_the_back(session, row, "accepted")

    with pytest.raises(ProjectConflictError):
        proposals.withdraw(session, row, reader, "Not now")

    session.rollback()
    stored = session.get(ProjectProposal, row.id, populate_existing=True)
    assert stored is not None
    assert (stored.status, stored.withdraw_reason) == ("accepted", None)


def test_decline_refuses_a_proposal_accepted_meanwhile(
    session: Session, proposal_users: tuple[User, User]
) -> None:
    reader, writer = proposal_users
    row = _submitted_proposal(session, reader)
    _set_status_behind_the_back(session, row, "accepted")

    with pytest.raises(ProjectConflictError):
        proposals.decline(session, row, writer, "Duplicate")

    session.rollback()
    stored = session.get(ProjectProposal, row.id, populate_existing=True)
    assert stored is not None
    assert (stored.status, stored.decline_reason) == ("accepted", None)


def test_withdraw_and_decline_still_work_on_a_submitted_proposal(
    session: Session, proposal_users: tuple[User, User]
) -> None:
    reader, writer = proposal_users
    withdrawn = proposals.withdraw(session, _submitted_proposal(session, reader), reader, "Not now")
    declined = proposals.decline(session, _submitted_proposal(session, reader), writer, "Duplicate")

    assert (withdrawn.status, withdrawn.withdraw_reason) == ("withdrawn", "Not now")
    assert (declined.status, declined.decline_reason) == ("declined", "Duplicate")
