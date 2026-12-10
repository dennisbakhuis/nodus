"""Self-assessments, specialist reviews, the objection window and its lazy expiry."""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, update
from sqlmodel import Session, SQLModel, col, select

from app.models.decision import CheckpointReview
from app.models.method import MethodVersion
from app.models.project import (
    AttemptStatus,
    CheckpointAttempt,
    Project,
    ProjectAction,
    ProjectEvent,
)
from app.models.user import User, UserRole
from app.services import method_migration as mig
from app.services import methods as method_service
from app.services import project_assessments as assessments
from app.services import project_decisions as decisions
from app.services import projects as svc
from app.services.backup_service import export_backup, restore_backup
from app.services.method_logic import add_working_days
from app.services.project_assessments import working_days_between
from app.services.projects import Definitions
from tests.assessment_helpers import (
    MONDAY,
    SA,
    SAFE,
    SW,
    Clock,
    pass_after_step_checks,
    sa_definition,
    sa_world,
)
from tests.decision_helpers import SECRET_EMAIL, decision_world
from tests.test_methods_backup import _empty_engine

FLAG_HOSTING = SAFE | {"hosting": "supplier"}
FLAG_BOTH = SAFE | {"hosting": "supplier", "new-tech": True}


@pytest.fixture
def w(session: Session, client: TestClient, monkeypatch: pytest.MonkeyPatch) -> SW:
    return sa_world(session, client, monkeypatch)


def _open_id(w: SW, key: str = "sa-check") -> Any:
    cp = w.checkpoint(key)
    assert cp["open_attempt"] is not None, cp
    return cp["open_attempt"]["id"]


def _events(w: SW, kind: str) -> list[ProjectEvent]:
    return list(
        w.session.exec(
            select(ProjectEvent)
            .where(ProjectEvent.project_id == w.project.id)
            .where(ProjectEvent.kind == kind)
        ).all()
    )


def _attempt_row(w: SW, attempt_id: Any) -> CheckpointAttempt:
    row = w.session.get(CheckpointAttempt, uuid.UUID(str(attempt_id)), populate_existing=True)
    assert row is not None
    return row


def _reviews(w: SW, attempt_id: Any) -> dict[str, str]:
    rows = w.session.exec(
        select(CheckpointReview)
        .where(col(CheckpointReview.attempt_id) == uuid.UUID(str(attempt_id)))
        .execution_options(populate_existing=True)
    ).all()
    return {r.authority_key: r.status for r in rows}


def test_working_days_between_counts_weekdays_after_the_start() -> None:
    monday = MONDAY.date()
    assert working_days_between(monday, add_working_days(monday, 5)) == 5
    assert working_days_between(monday, monday) == 0
    assert working_days_between(add_working_days(monday, 2), monday) == 0


def test_safe_phase_end_assessment_passes_at_once_and_moves_the_phase(w: SW) -> None:
    pass_after_step_checks(w)
    detail = w.fill({"data": False}, key="gate", qnr="quick")

    assert detail["phase_key"] == "next"
    decision = next(d for d in detail["decisions"] if d["checkpoint_key"] == "gate")
    assert decision["decided_by_name"] == assessments.SYSTEM_SAFE
    assert decision["effect"] == "advance"
    row = _attempt_row(w, decision["id"])
    assert row.decided_by_id is None
    assert row.submitted_by_name == "Editor Tester"
    assert [
        e.summary for e in _events(w, "decision_recorded") if e.summary.startswith("Exit check")
    ] == [f"Exit check: Go ({assessments.SYSTEM_SAFE})"]


def test_live_evaluation_shows_who_reviews_before_submitting(w: SW) -> None:
    response = w.save({"hosting": "supplier", "integrations": 1}, notes={"hosting": "Vendor SaaS"})
    assert response.status_code == 200, response.text
    view = response.json()

    assert view["status"] == "draft"
    questions = {q["key"]: q for q in view["questionnaires"][0]["questions"]}
    assert questions["hosting"]["evaluation"] == "flagged"
    assert questions["hosting"]["note"] == "Vendor SaaS"
    assert questions["hosting"]["reviewer"] == {
        "authority_key": "security",
        "label": "Security team",
        "team_name": "Security",
    }
    assert questions["hosting"]["safe_text"] == "Sandbox or Approved cloud"
    assert questions["integrations"]["evaluation"] == "safe"
    assert questions["integrations"]["safe_text"] == "0 to 1"
    assert questions["new-tech"]["evaluation"] == "missing"
    assert questions["setup"]["evaluation"] == "unanswered"
    assert questions["setup"]["reviewer"] is None
    assert [r["team_name"] for r in view["would_send_to"]] == ["Security"]
    assert view["outcome_preview"] == "decide"
    assert (view["answered"], view["total"], view["flagged"], view["missing"]) == (2, 3, 1, 1)
    assert view["can_edit"] is True and view["can_submit"] is False


def test_autosave_rejects_unknown_keys_and_wrong_types(w: SW) -> None:
    assert w.save({"nope": 1}).status_code == 422
    assert w.save({"new-tech": "yes"}).status_code == 422
    assert w.save({"hosting": "mars"}).status_code == 422
    assert w.save({"integrations": True}).status_code == 422
    assert w.save({"new-tech": False}, qnr="unknown").status_code == 422
    assert w.save({"new-tech": False}, who="outsider").status_code == 403
    assert w.save({"new-tech": False}, key="notify").status_code == 409


def test_choice_answers_are_a_single_known_option(w: SW) -> None:
    assert w.save({"hosting": ["sandbox", "cloud"]}).status_code == 422
    assert w.save({"hosting": ["sandbox"] * 50}).status_code == 422
    assert w.save({"hosting": ["sandbox", "mars"]}).status_code == 422
    assert w.save({"hosting": [{"key": "sandbox"}]}).status_code == 422
    response = w.save({"hosting": ["cloud", "cloud"]})
    assert response.status_code == 200, response.text
    questions = {q["key"]: q for q in response.json()["questionnaires"][0]["questions"]}
    assert questions["hosting"]["answer"] == "cloud"


def test_missing_required_answers_block_submission_with_a_list(w: SW) -> None:
    w.save({"new-tech": False})
    response = w.submit()

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["message"] == "Answer every required question before submitting"
    assert [m["question_key"] for m in detail["missing"]] == ["integrations", "hosting"]
    assert w.checkpoint("sa-check")["open_attempt"] is None
    assert w.submit(key="notify").status_code == 409


def test_notify_wait_passes_when_the_window_runs_out(w: SW) -> None:
    w.fill(SAFE)
    attempt_id = _open_id(w)
    view = w.attempt(attempt_id)

    assert view["review_mode"] == "window"
    assert sorted(_reviews(w, attempt_id)) == ["architecture", "security"]
    due = datetime.fromisoformat(view["due_at"])
    assert due == add_working_days(MONDAY, 5)
    assert view["remaining_days"] == 5
    assert sorted(view["awaiting"]) == ["Architecture", "Security"]

    w.clock.now = due.replace(hour=8)
    assert w.checkpoint("sa-check")["state"] == "open"

    w.clock.now = due
    cp = w.checkpoint("sa-check")
    assert cp["state"] == "passed"
    decision = cp["latest_decision"]
    assert decision["decided_by_name"] == "Passed: no objection within 5 working days"
    assert decision["decision_date"] == due.date().isoformat()
    assert set(_reviews(w, attempt_id).values()) == {"passed"}
    assert w.refresh().status == "active"


def test_flagged_answer_opens_a_review_for_that_team_only(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    attempt_id = _open_id(w)

    assert _reviews(w, attempt_id) == {"security": "pending"}
    view = w.attempt(attempt_id, who="sec_member")
    assert view["review_mode"] == "decide"
    assert view["due_at"] is None
    assert view["flagged_count"] == 1
    assert [q["key"] for q in view["assessment"]["flagged"]] == ["hosting"]
    assert [q["key"] for q in view["assessment"]["others"]] == [
        "new-tech",
        "integrations",
        "setup",
    ]
    assert view["can_review"] is True
    assert w.attempt(attempt_id, who="arch_member")["can_review"] is False

    w.clock.advance(days=30)
    assert w.checkpoint("sa-check")["state"] == "open"

    response = w.review("sec_member", attempt_id, "approve")
    assert response.status_code == 201, response.text
    assert response.json()["status"] == "decided"
    assert w.checkpoint("sa-check")["state"] == "passed"


def test_a_submitted_self_assessment_freezes_its_readiness(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    snapshot = w.attempt(_open_id(w), who="sec_member")["snapshot"]
    assert snapshot["readiness"]["item_count"] == 0
    assert snapshot["readiness"]["missing_count"] == 0
    assert snapshot["missing"] == []


def test_approve_with_conditions_creates_condition_actions(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    attempt_id = _open_id(w)
    response = w.review(
        "sec_member",
        attempt_id,
        "approve_with_conditions",
        conditions=[{"text": "Pen-test before go-live", "due_date": "2027-01-15"}],
    )
    assert response.status_code == 201, response.text

    actions = w.session.exec(
        select(ProjectAction).where(
            ProjectAction.source_attempt_id == _attempt_row(w, attempt_id).id
        )
    ).all()
    assert [(a.kind, a.text) for a in actions] == [("condition", "Pen-test before go-live")]
    assert w.review("sec_member", attempt_id, "approve_with_conditions").status_code == 409


def test_review_input_is_checked(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    attempt_id = _open_id(w)

    assert w.review("sec_member", attempt_id, "reject").status_code == 422
    assert w.review("sec_member", attempt_id, "more_info").status_code == 422
    assert w.review("sec_member", attempt_id, "approve_with_conditions").status_code == 422
    assert (
        w.review("sec_member", attempt_id, "approve", conditions=[{"text": "x"}]).status_code == 422
    )
    assert w.review("sec_member", attempt_id, "approve", outcome_key="revise").status_code == 422
    assert (
        w.review("sec_member", attempt_id, "reject", outcome_key="stop", rationale="No").status_code
        == 422
    )
    assert w.review("sec_member", attempt_id, "maybe").status_code == 422


def test_reject_does_not_pass_and_applies_the_outcome(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    attempt_id = _open_id(w)
    response = w.review("sec_member", attempt_id, "reject", rationale="Use the sandbox")
    assert response.status_code == 201, response.text

    cp = w.checkpoint("sa-check")
    assert cp["state"] == "not_passed"
    assert cp["latest_decision"]["outcome_key"] == "revise"
    assert w.refresh().status == "active"


def test_reject_with_stop_stops_the_project(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    attempt_id = _open_id(w)
    response = w.review(
        "sec_member",
        attempt_id,
        "reject",
        outcome_key="stop",
        rationale="Not allowed",
        stop_reason="Hosting not allowed",
        lesson_learned="Check hosting first",
    )
    assert response.status_code == 201, response.text
    assert w.refresh().status == "stopped"


def test_two_teams_must_approve_and_the_worst_result_wins(w: SW) -> None:
    w.fill(FLAG_BOTH)
    attempt_id = _open_id(w)
    assert _reviews(w, attempt_id) == {"architecture": "pending", "security": "pending"}

    assert w.review("arch_member", attempt_id, "approve").status_code == 201
    assert _attempt_row(w, attempt_id).status == "open"
    assert w.checkpoint("sa-check")["awaiting"] == ["Security"]
    response = w.review("sec_member", attempt_id, "reject", rationale="Too risky")
    assert response.status_code == 201

    row = _attempt_row(w, attempt_id)
    assert (row.status, row.outcome_key, row.authority_key) == ("decided", "revise", "security")


def test_more_info_pauses_the_clock_and_a_reply_resumes_it(w: SW) -> None:
    w.fill(SAFE)
    attempt_id = _open_id(w)
    w.clock.advance(days=2)
    response = w.review("sec_member", attempt_id, "more_info", rationale="Which cloud region?")
    assert response.status_code == 201, response.text

    view = w.attempt(attempt_id)
    assert view["paused"] is True
    assert view["remaining_days"] == 3
    assert view["can_reply"] is True
    assert view["authorities"][1]["status"] == "more_info"
    assert view["authorities"][1]["rationale"] == "Which cloud region?"

    w.clock.advance(days=20)
    assert w.checkpoint("sa-check")["state"] == "open"

    reply_at = w.clock.now
    response = w.call(
        "editor", "POST", w.cp("sa-check", "/assessment/reply"), {"text": "West Europe"}
    )
    assert response.status_code == 200, response.text
    view = w.attempt(attempt_id)
    assert view["paused"] is False
    assert datetime.fromisoformat(view["due_at"]) == add_working_days(reply_at, 3)
    assert _reviews(w, attempt_id)["security"] == "pending"
    assert view["replies"][0]["text"] == "West Europe"
    assert (
        w.call(
            "editor", "POST", w.cp("sa-check", "/assessment/reply"), {"text": "Again"}
        ).status_code
        == 409
    )

    w.clock.now = add_working_days(reply_at, 3)
    assert w.checkpoint("sa-check")["state"] == "passed"


def test_changed_answers_in_a_reply_are_evaluated_again(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    attempt_id = _open_id(w)
    w.review("sec_member", attempt_id, "more_info", rationale="How many integrations really?")

    response = w.call(
        "editor",
        "POST",
        w.cp("sa-check", "/assessment/reply"),
        {"text": "Three, sorry", "answers": {"arch-sec": {"integrations": 3}}},
    )
    assert response.status_code == 200, response.text

    assert _reviews(w, attempt_id) == {"security": "pending", "architecture": "pending"}
    view = w.attempt(attempt_id)
    assert view["flagged_count"] == 2
    assert view["replies"][0]["changed"] == [
        {"questionnaire_key": "arch-sec", "question_key": "integrations"}
    ]
    assert w.review("sec_member", attempt_id, "approve").status_code == 201
    assert _attempt_row(w, attempt_id).status == "open"
    assert w.review("arch_member", attempt_id, "approve").status_code == 201
    assert _attempt_row(w, attempt_id).status == "decided"


def test_late_objection_creates_a_barrier_and_keeps_the_pass(w: SW) -> None:
    w.fill(SAFE)
    attempt_id = _open_id(w)
    w.clock.advance(days=10)
    assert w.checkpoint("sa-check")["state"] == "passed"

    view = w.attempt(attempt_id, who="sec_member")
    assert view["can_object_late"] is True
    assert w.attempt(attempt_id, who="outsider")["can_object_late"] is False
    response = w.review("sec_member", attempt_id, "reject", rationale="Region not approved")
    assert response.status_code == 201, response.text

    assert w.checkpoint("sa-check")["state"] == "passed"
    barrier = w.session.exec(select(ProjectAction).where(ProjectAction.kind == "barrier")).one()
    assert barrier.owner_name == "Security"
    assert barrier.source_attempt_id == _attempt_row(w, attempt_id).id
    assert "Region not approved" in barrier.text
    assert len(_events(w, "late_objection")) == 1
    assert w.review("outsider", attempt_id, "reject", rationale="x").status_code == 403
    assert w.review("sec_member", attempt_id, "approve").status_code == 409


def test_lazy_expiry_is_applied_once_under_concurrent_reads(w: SW) -> None:
    w.fill(SAFE)
    attempt_id = _open_id(w)
    w.clock.advance(days=10)
    other = Session(w.session.get_bind())
    stale_attempt = other.get(CheckpointAttempt, _attempt_row(w, attempt_id).id)
    stale_project = other.get(Project, w.project.id)
    assert stale_attempt is not None and stale_project is not None
    assert stale_attempt.status == "open"

    assert assessments.sweep(w.session) == 1
    assert assessments.sweep(w.session) == 0
    assert assessments._expire(other, stale_project, Definitions(other), stale_attempt) is False
    other.close()
    w.detail()
    w.detail("sec_member")

    decided = w.session.exec(
        select(func.count())
        .select_from(ProjectEvent)
        .where(ProjectEvent.project_id == w.project.id)
        .where(ProjectEvent.kind == "decision_recorded")
    ).one()
    assert decided == 1
    assert _attempt_row(w, attempt_id).status == "decided"


def test_attempt_with_every_review_recorded_is_closed_on_read(w: SW) -> None:
    w.fill(FLAG_BOTH)
    attempt_id = _open_id(w)
    w.session.exec(
        update(CheckpointReview)
        .where(col(CheckpointReview.attempt_id) == _attempt_row(w, attempt_id).id)
        .values(status="passed", outcome_key="go", outcome_label="Cleared", effect="advance")
    )
    w.session.commit()
    assert _attempt_row(w, attempt_id).status == "open"

    assert w.checkpoint("sa-check")["state"] == "passed"
    assert (
        decisions.settle_attempt(
            w.session, w.refresh(), Definitions(w.session), _attempt_row(w, attempt_id).id
        )
        is False
    )


def test_authority_decision_race_leaves_no_attempt_open(
    session: Session, client: TestClient
) -> None:
    dw = decision_world(session, client)
    dw.to_phase("middle")
    assert dw.submit("dual-gate").status_code == 201
    attempt = session.exec(
        select(CheckpointAttempt).where(CheckpointAttempt.status == "open")
    ).one()
    session.exec(
        update(CheckpointReview)
        .where(col(CheckpointReview.attempt_id) == attempt.id)
        .where(col(CheckpointReview.authority_key) == "board")
        .values(status="passed", outcome_key="go", outcome_label="Go", effect="advance")
    )
    session.exec(
        update(CheckpointReview)
        .where(col(CheckpointReview.attempt_id) == attempt.id)
        .where(col(CheckpointReview.authority_key) == "security")
        .values(status="passed", outcome_key="go", outcome_label="Go", effect="advance")
    )
    session.commit()

    detail = dw.detail()
    assert detail["phase_key"] == "owned"
    session.refresh(attempt)
    assert attempt.status == "decided"


def test_reviewer_permissions(w: SW) -> None:
    w.fill(FLAG_BOTH)
    attempt_id = _open_id(w)

    assert w.review("outsider", attempt_id, "approve").status_code == 403
    excluded = w.review("arch_editor", attempt_id, "approve", authority_key="architecture")
    assert excluded.status_code == 403
    assert "editor of this project" in excluded.json()["detail"]
    view = w.attempt(attempt_id, who="arch_editor")
    assert view["can_review"] is False and view["excluded_reason"]
    assert (
        w.review("arch_member", attempt_id, "approve", authority_key="security").status_code == 403
    )
    assert w.review("editor", attempt_id, "approve").status_code == 403
    assert w.review("admin", attempt_id, "approve", authority_key="security").status_code == 422
    response = w.review(
        "admin", attempt_id, "approve", authority_key="security", on_behalf="Security lead"
    )
    assert response.status_code == 201
    security = next(a for a in response.json()["authorities"] if a["key"] == "security")
    assert security["admin_override"] is True
    assert security["on_behalf"] == "Security lead"
    assert w.review("arch_member", attempt_id, "approve").status_code == 201
    assert w.review("sec_member", attempt_id, "approve").status_code == 409


def test_editor_approval_allowed_by_the_method(
    session: Session, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = sa_world(session, client, monkeypatch)
    data = sa_definition()
    data["settings"]["allow_editor_approval"] = True
    method_service.import_definition(session, method_service.parse_document(data), publish=True)
    w.refresh()
    w.fill(FLAG_BOTH)
    attempt_id = _open_id(w)
    assert w.review("arch_editor", attempt_id, "approve").status_code == 201


def test_decisions_endpoint_records_a_review_on_an_open_review_attempt(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    response = w.call(
        "sec_member",
        "POST",
        w.cp("sa-check", "/decisions"),
        {"outcome_key": "go"},
    )
    assert response.status_code == 201, response.text
    assert w.checkpoint("sa-check")["state"] == "passed"


def test_draft_is_kept_and_isolated_from_method_changes(w: SW) -> None:
    w.save({"new-tech": False})
    attempt = w.session.exec(
        select(CheckpointAttempt).where(CheckpointAttempt.status == "draft")
    ).one()
    w.save({"integrations": 0}, notes={"integrations": "None yet"})
    w.session.refresh(attempt)
    assert json.loads(attempt.answers or "{}")["answers"] == {
        "arch-sec": {"new-tech": False, "integrations": 0}
    }

    method_service.import_definition(
        w.session,
        method_service.parse_document(
            sa_definition(setup_text="Explain the architecture.", extra_question=True)
        ),
        publish=True,
    )
    v2 = w.session.exec(select(MethodVersion).where(MethodVersion.version == 2)).one()
    w.project.method_version_id = v2.id
    w.session.add(w.project)
    w.session.commit()

    view = w.call("editor", "GET", w.cp("sa-check", "/assessment")).json()
    questions = view["questionnaires"][0]["questions"]
    assert [q["key"] for q in questions] == ["new-tech", "integrations", "hosting", "setup"]
    assert questions[3]["text"] == "Describe the set-up."
    assert questions[1]["note"] == "None yet"
    assert w.save({"data": True}).status_code == 422
    w.save({"hosting": "cloud"})
    assert w.submit().status_code == 201
    assert w.checkpoint("sa-check")["open_attempt"]["assessment"]["others"][3]["text"] == (
        "Describe the set-up."
    )


def test_start_and_discard_a_draft(w: SW) -> None:
    started = w.call("editor", "POST", w.cp("sa-check", "/assessment/start"))
    assert started.status_code == 201
    assert started.json()["status"] == "draft"
    again = w.call("editor", "POST", w.cp("sa-check", "/assessment/start"))
    assert again.json()["attempt_id"] == started.json()["attempt_id"]
    assert w.checkpoint("sa-check")["assessment"]["status"] == "draft"
    assert w.call("outsider", "GET", f"/attempts/{started.json()['attempt_id']}").status_code == 404

    discarded = w.call("editor", "DELETE", w.cp("sa-check", "/assessment"))
    assert discarded.json()["status"] == "new"
    assert w.session.exec(select(func.count()).select_from(CheckpointAttempt)).one() == 0


def test_reassessment_is_prefilled_and_reports_changes(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    first_id = _open_id(w)
    w.review("sec_member", first_id, "reject", rationale="Use the sandbox")

    view = w.call("editor", "GET", w.cp("sa-check", "/assessment")).json()
    assert view["status"] == "new"
    assert view["previous_attempt_id"] == first_id
    questions = {q["key"]: q for q in view["questionnaires"][0]["questions"]}
    assert questions["hosting"]["answer"] == "supplier"
    assert view["changed_questions"] == []

    view = w.save({"hosting": "sandbox"}).json()
    assert view["changed_questions"] == [
        {"questionnaire_key": "arch-sec", "question_key": "hosting"}
    ]
    hosting = next(q for q in view["questionnaires"][0]["questions"] if q["key"] == "hosting")
    assert (hosting["previous_answer"], hosting["changed"]) == ("supplier", True)
    assert w.submit().status_code == 201

    second = w.attempt(_open_id(w))
    assert second["attempt_no"] == 2
    assert second["assessment"]["previous_attempt_id"] == first_id
    assert [(d["question_key"], d["before"], d["after"]) for d in second["assessment"]["diff"]] == [
        ("hosting", "supplier", "sandbox")
    ]


def test_objection_window_without_questionnaire(w: SW) -> None:
    assert w.checkpoint("notify")["can_submit"] is True
    response = w.call(
        "editor", "POST", w.cp("notify", "/submit"), {"recommendation": "Starting the build"}
    )
    assert response.status_code == 201, response.text
    attempt_id = _open_id(w, "notify")
    view = w.attempt(attempt_id, who="board_member")
    assert view["review_mode"] == "window"
    assert view["can_review"] is True
    assert view["awaiting"] == ["Board"]
    item = w.call("editor", "GET", "/projects").json()["items"][0]
    assert item["open_attempt"]["awaiting"] == ["Board"]
    assert item["open_attempt"]["due_at"] is not None

    response = w.review("board_member", attempt_id, "approve")
    assert response.status_code == 201
    assert w.checkpoint("notify")["state"] == "passed"


def test_objection_in_a_window_does_not_pass(w: SW) -> None:
    w.call("editor", "POST", w.cp("notify", "/submit"), {"recommendation": "Starting"})
    attempt_id = _open_id(w, "notify")
    assert w.review("board_member", attempt_id, "reject", rationale="Wait").status_code == 201
    w.clock.advance(days=20)
    cp = w.checkpoint("notify")
    assert cp["state"] == "not_passed"
    assert cp["latest_decision"]["outcome_key"] == "object"


def test_continuing_at_own_risk_on_an_after_step_review_only(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    cp = w.checkpoint("sa-check")
    assert cp["can_continue_at_risk"] is True
    response = w.call(
        "editor", "POST", w.cp("sa-check", "/continue-at-risk"), {"reason": "Pilot date fixed"}
    )
    assert response.status_code == 200, response.text
    cp = next(c for c in response.json()["current_phase"]["checkpoints"] if c["key"] == "sa-check")
    assert cp["continuing_at_risk"]["reason"] == "Pilot date fixed"
    assert cp["can_continue_at_risk"] is False
    assert cp["state"] == "open"
    assert len(_events(w, "continuing_at_risk")) == 1
    assert (
        w.call(
            "editor", "POST", w.cp("sa-check", "/continue-at-risk"), {"reason": "Again"}
        ).status_code
        == 409
    )

    assert w.save({"data": True}, key="gate", qnr="quick").status_code == 200
    refused = w.submit("gate")
    assert refused.status_code == 409
    assert refused.json()["detail"] == (
        "Exit check cannot go ahead yet: Architecture and security self-assessment "
        "and Notify the board have not passed"
    )
    assert (
        w.call("editor", "POST", w.cp("gate", "/continue-at-risk"), {"reason": "x"}).status_code
        == 409
    )
    assert w.refresh().phase_key == "explore"
    step = w.call("editor", "PUT", f"/projects/{w.project.identifier}/steps/s2", {"done": True})
    assert step.status_code == 200


def test_flagged_objection_window_questionnaire_passes_by_silence(w: SW) -> None:
    pass_after_step_checks(w)
    w.fill({"data": True}, key="gate", qnr="quick")
    attempt_id = _open_id(w, "gate")
    view = w.attempt(attempt_id)
    assert view["review_mode"] == "window"
    assert datetime.fromisoformat(view["due_at"]) == add_working_days(MONDAY, 2)
    w.clock.advance(days=3)
    assert w.detail()["phase_key"] == "next"


def test_my_work_lists_reviews_and_what_waits_for_them(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    attempt_id = _open_id(w)

    mine = w.call("sec_member", "GET", "/my-work").json()
    assert mine["counts"]["reviews_waiting"] == 1
    assert mine["reviews_waiting"][0]["flagged_count"] == 1
    assert mine["counts"]["decisions_waiting"] == 0
    assert w.call("arch_member", "GET", "/my-work").json()["counts"]["reviews_waiting"] == 0
    editor = w.call("editor", "GET", "/my-work").json()
    assert (editor["counts"]["awaiting_review"], editor["counts"]["more_info_asked"]) == (1, 0)

    w.review("sec_member", attempt_id, "more_info", rationale="Which supplier?")
    editor = w.call("editor", "GET", "/my-work").json()
    assert (editor["counts"]["awaiting_review"], editor["counts"]["more_info_asked"]) == (0, 1)
    waiting = w.call("sec_member", "GET", "/reviews-waiting").json()
    assert waiting["total"] == 1 and waiting["items"][0]["paused"] is True
    assert w.call("sec_member", "GET", "/up-for-decision").json()["total"] == 0


def test_reviews_waiting_is_sorted_by_due_date(
    session: Session, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = sa_world(session, client, monkeypatch)
    w.call("editor", "POST", w.cp("notify", "/submit"), {"recommendation": "Build"})
    w.fill(FLAG_BOTH)
    w.project = svc.create_project(
        session, w.users["owner"], svc.ProjectInput(title="Second", method_key=SA)
    )
    svc.add_editor(session, w.project, w.users["owner"], w.users["editor"].id)
    pass_after_step_checks(w)
    w.fill({"data": True}, key="gate", qnr="quick")
    items = w.call("admin", "GET", "/reviews-waiting?scope=all").json()["items"]
    assert [i["checkpoint_key"] for i in items] == ["gate", "notify", "sa-check"]


def test_no_email_address_in_any_payload(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    attempt_id = _open_id(w)
    w.review("sec_member", attempt_id, "more_info", rationale="Details please")
    payloads = [
        w.call("editor", "GET", w.cp("sa-check", "/assessment")).text,
        w.call("sec_member", "GET", f"/attempts/{attempt_id}").text,
        w.call("sec_member", "GET", "/reviews-waiting").text,
        w.call("editor", "GET", "/my-work").text,
        w.call("editor", "GET", f"/projects/{w.project.identifier}").text,
        w.call("editor", "GET", "/projects").text,
    ]
    for text in payloads:
        assert SECRET_EMAIL not in text
        assert "@" not in text


def test_deferred_method_upgrade_completes_when_the_assessment_closes(w: SW) -> None:
    w.fill(FLAG_HOSTING)
    attempt_id = _open_id(w)
    method_service.import_definition(
        w.session,
        method_service.parse_document(sa_definition(setup_text="Explain the architecture.")),
        publish=True,
    )
    assert _version(w) == 1
    assert _events(w, mig.PENDING_EVENT)

    assert w.review("sec_member", attempt_id, "approve").status_code == 201
    assert _version(w) == 2
    assert len(_events(w, mig.UPGRADED_EVENT)) == 1


def _version(w: SW) -> int:
    w.refresh()
    row = w.session.get(MethodVersion, w.project.method_version_id)
    assert row is not None
    return row.version


@pytest.fixture
def engines() -> Iterator[tuple[Session, Session]]:
    first, second = _empty_engine(), _empty_engine()
    with Session(first) as source, Session(second) as target:
        yield source, target
    first.dispose()
    second.dispose()


def _count(session: Session, model: type[SQLModel]) -> int:
    return session.exec(select(func.count()).select_from(model)).one()


def test_assessment_attempts_round_trip_through_a_backup(
    engines: tuple[Session, Session], monkeypatch: pytest.MonkeyPatch
) -> None:
    source, target = engines
    clock = Clock(monkeypatch)
    method_service.import_definition(
        source, method_service.parse_document(sa_definition()), publish=True
    )
    owner = User(
        username="olga",
        first_name="Olga",
        last_name="X",
        role=UserRole.Writer.value,
        password_hash="x",
    )
    source.add(owner)
    source.commit()
    project = svc.create_project(source, owner, svc.ProjectInput(title="Backup", method_key=SA))
    defs = Definitions(source)
    assessments.save_answers(source, project, owner, defs, "sa-check", {"arch-sec": SAFE}, None)
    assessments.submit_assessment(source, project, owner, defs, "sa-check")
    attempt = source.exec(select(CheckpointAttempt)).one()
    attempt.paused_at = clock.now
    source.add(attempt)
    source.commit()

    restore_backup(target, export_backup(source), mode="fresh")

    copy = target.exec(select(CheckpointAttempt)).one()
    assert copy.status == AttemptStatus.Open.value
    assert copy.questions_snapshot == attempt.questions_snapshot
    assert copy.answers == attempt.answers
    assert copy.due_at is not None and copy.paused_at is not None
    assert _count(target, CheckpointReview) == _count(source, CheckpointReview) == 2
    assert datetime.fromisoformat(
        json.loads(copy.questions_snapshot or "{}")["taken_at"]
    ) == MONDAY.astimezone(UTC)
