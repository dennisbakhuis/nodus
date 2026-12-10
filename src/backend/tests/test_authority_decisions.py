"""Authority decisions: submitting, withdrawing and deciding checkpoints, and who may do it."""

from __future__ import annotations

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, col, select

from app import config
from app.models.decision import CheckpointReview
from app.models.person import Person
from app.models.project import CheckpointAttempt, Project, ProjectAction, ProjectRoleAssignment
from app.models.user import User
from app.services import project_checkpoints as checkpoints
from app.services import project_decisions as decisions
from app.services import projects as svc
from app.services.project_checkpoints import DecisionInput
from app.services.projects import Definitions
from tests.decision_helpers import (
    DW,
    SECRET_EMAIL,
    bind,
    decision_world,
    deck_definition,
    headers,
)


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def dw(session: Session, anon_client: TestClient) -> DW:
    return decision_world(session, anon_client)


SUBMIT = {
    "owner": 201,
    "editor": 201,
    "board_editor": 201,
    "admin": 201,
    "board_member": 403,
    "security_member": 403,
    "bo_user": 403,
    "writer": 403,
    "outsider": 403,
}


@pytest.mark.parametrize(("who", "code"), sorted(SUBMIT.items()))
def test_submit_and_withdraw_matrix(dw: DW, who: str, code: int) -> None:
    assert dw.submit(who=who).status_code == code
    if code != 201:
        return
    attempt = dw.session.exec(select(CheckpointAttempt)).one()
    assert attempt.status == "open"
    assert attempt.submitted_by_name is not None
    for other, expected in SUBMIT.items():
        if expected == 403:
            response = dw.cp(other, "board-gate", "withdraw", {"reason": "No"})
            assert response.status_code == 403, other
    withdrawn = dw.cp("editor", "board-gate", "withdraw", {"reason": "Not ready"})
    assert withdrawn.status_code == 200
    dw.session.refresh(attempt)
    assert attempt.status == "withdrawn"
    assert decisions.evidence_of(attempt)["withdrawal"]["reason"] == "Not ready"
    assert dw.cp("editor", "board-gate", "withdraw", {"reason": "Again"}).status_code == 409


DECIDE = {
    "board_member": 201,
    "board_editor": 403,
    "owner": 403,
    "editor": 403,
    "security_member": 403,
    "bo_user": 403,
    "writer": 403,
    "outsider": 403,
}


@pytest.mark.parametrize(("who", "code"), sorted(DECIDE.items()))
def test_team_decision_matrix(dw: DW, who: str, code: int) -> None:
    dw.submit()
    response = dw.decide(who)
    assert response.status_code == code, response.text
    if who == "board_editor":
        assert "may not decide" in response.json()["detail"]
    if code == 201:
        assert dw.refresh().phase_key == "middle"
        decision = response.json()["decisions"][0]
        assert decision["decided_by_name"] == "Boardmember Tester"
        assert decision["admin_override"] is False
        assert decision["reviews"][0]["status"] == "passed"
    else:
        assert dw.refresh().phase_key == "start"


def test_admin_override_needs_on_behalf_and_is_logged(dw: DW) -> None:
    dw.submit()
    assert dw.decide("admin").status_code == 422
    response = dw.decide("admin", on_behalf="Board, meeting 4 Dec")
    assert response.status_code == 201
    decision = response.json()["decisions"][0]
    assert decision["admin_override"] is True
    assert decision["on_behalf"] == "Board, meeting 4 Dec"


def test_editor_approval_can_be_allowed_by_the_method(
    session: Session, anon_client: TestClient
) -> None:
    dw = decision_world(session, anon_client, allow=True)
    dw.submit()
    assert dw.decide("board_editor").status_code == 201


def test_unbound_authority_leaves_only_admins(dw: DW) -> None:
    bind(dw.session, dw.method, "board", None)
    dw.submit()
    response = dw.decide("board_member")
    assert response.status_code == 409
    assert "not bound to a team" in response.json()["detail"]
    board = dw.detail()["current_phase"]["checkpoints"][1]["deciders"][0]
    assert board["bound"] is False and board["team"] is None
    assert "only an admin" in board["note"]
    admin_work = dw.call("admin", "GET", "/my-work").json()
    assert admin_work["counts"]["decisions_waiting"] == 1
    assert dw.decide("admin", on_behalf="Board").status_code == 201


def test_role_holder_with_an_account_decides_even_as_editor(dw: DW) -> None:
    svc.add_editor(dw.session, dw.project, dw.users["owner"], dw.users["bo_user"].id)
    dw.to_phase("owned")
    dw.submit("owner-gate")
    assert dw.decide("writer", key="owner-gate", on_behalf="Bea").status_code == 403
    assert dw.decide("outsider", key="owner-gate").status_code == 403
    response = dw.decide("bo_user", key="owner-gate")
    assert response.status_code == 201
    assert response.json()["decisions"][0]["on_behalf"] is None
    assert dw.refresh().phase_key == "end"


def test_writer_records_on_behalf_of_a_holder_without_account(dw: DW) -> None:
    dw.person.user_id = None
    dw.session.add(dw.person)
    dw.session.commit()
    dw.to_phase("owned")
    dw.submit("owner-gate")
    deciders = dw.detail()["current_phase"]["checkpoints"][0]["deciders"]
    assert deciders[0]["role_holders"] == [{"name": "Bea Owner", "has_account": False}]
    assert "on their behalf" in deciders[0]["note"]
    assert dw.decide("bo_user", key="owner-gate").status_code == 403
    assert dw.decide("outsider", key="owner-gate").status_code == 403
    assert dw.decide("writer", key="owner-gate").status_code == 422
    response = dw.decide("writer", key="owner-gate", on_behalf="Bea Owner, by mail")
    assert response.status_code == 201
    decision = response.json()["decisions"][0]
    assert decision["on_behalf"] == "Bea Owner, by mail"
    assert decision["admin_override"] is False


def test_role_without_holder_leaves_only_admins(dw: DW) -> None:
    svc.update_project(
        dw.session,
        dw.project,
        dw.users["owner"],
        {"business_owner_person_id": None, "business_owner_name": None},
        Definitions(dw.session),
    )
    dw.to_phase("owned")
    dw.submit("owner-gate")
    assert dw.decide("writer", key="owner-gate", on_behalf="x").status_code == 409
    assert dw.decide("admin", key="owner-gate", on_behalf="Steering").status_code == 201


def test_role_assignment_names_the_holder(dw: DW) -> None:
    svc.add_role(
        dw.session,
        dw.project,
        dw.users["owner"],
        Definitions(dw.session),
        role_key="business-owner",
        user_id=dw.users["outsider"].id,
    )
    holders = dw.session.exec(
        select(ProjectRoleAssignment).where(ProjectRoleAssignment.role_key == "business-owner")
    ).all()
    assert {r.name for r in holders} == {"Bea Owner", "Outsider Tester"}
    dw.to_phase("owned")
    dw.submit("owner-gate")
    assert dw.decide("board_member", key="owner-gate").status_code == 403
    assert dw.decide("outsider", key="owner-gate").status_code == 201


def _role(dw: DW, who: str, role_key: str, **body: Any) -> Any:
    path = f"/projects/{dw.project.identifier}/roles"
    return dw.call(who, "POST", path, {"role_key": role_key} | body)


def _linked_person(dw: DW, who: str) -> Person:
    person = Person(full_name=f"{who} profile", company="Org", user_id=dw.users[who].id)
    dw.session.add(person)
    dw.session.commit()
    dw.session.refresh(person)
    return person


def test_plain_editors_cannot_change_who_holds_an_authority_role(dw: DW) -> None:
    outsider = str(dw.users["outsider"].id)
    denied = _role(dw, "editor", "business-owner", user_id=outsider)
    assert denied.status_code == 403
    assert "decides a checkpoint" in denied.json()["detail"]
    assert _role(dw, "editor", "business-owner", name="Someone").status_code == 403
    assert _role(dw, "editor", "sponsor", user_id=outsider).status_code == 200
    assert _role(dw, "owner", "business-owner", user_id=outsider).status_code == 200
    assignment = dw.session.exec(
        select(ProjectRoleAssignment)
        .where(ProjectRoleAssignment.role_key == "business-owner")
        .where(ProjectRoleAssignment.user_id == dw.users["outsider"].id)
    ).one()
    path = f"/projects/{dw.project.identifier}/roles/{assignment.id}"
    assert dw.call("editor", "DELETE", path).status_code == 403
    assert dw.call("owner", "DELETE", path).status_code == 200


def test_only_admins_name_themselves_for_an_authority_role(dw: DW) -> None:
    dw.project.business_owner_person_id = None
    dw.session.add(dw.project)
    dw.session.commit()
    own = _role(dw, "owner", "business-owner", user_id=str(dw.users["owner"].id))
    assert own.status_code == 403
    assert "cannot name yourself" in own.json()["detail"]
    person = _linked_person(dw, "owner")
    assert _role(dw, "owner", "business-owner", person_id=str(person.id)).status_code == 403
    assert _role(dw, "owner", "sponsor", user_id=str(dw.users["owner"].id)).status_code == 200
    admin = _role(dw, "admin", "business-owner", user_id=str(dw.users["admin"].id))
    assert admin.status_code == 200
    dw.to_phase("owned")
    dw.submit("owner-gate")
    assert dw.decide("owner", key="owner-gate").status_code == 403


def test_business_owner_field_follows_the_authority_role_rules(dw: DW) -> None:
    path = f"/projects/{dw.project.identifier}"
    own = _linked_person(dw, "owner")
    other = _linked_person(dw, "outsider")
    assert dw.call("editor", "PATCH", path, {"business_owner_person_id": None}).status_code == 403
    assert dw.call("editor", "PATCH", path, {"title": "Renamed"}).status_code == 200
    mine = dw.call("owner", "PATCH", path, {"business_owner_person_id": str(own.id)})
    assert mine.status_code == 403
    theirs = dw.call("owner", "PATCH", path, {"business_owner_person_id": str(other.id)})
    assert theirs.status_code == 200
    assert dw.refresh().business_owner_person_id == other.id
    created = dw.call(
        "writer",
        "POST",
        "/projects",
        {
            "title": "Self approved",
            "method_key": "deck",
            "track_key": "alpha",
            "business_owner_person_id": str(_linked_person(dw, "writer").id),
        },
    )
    assert created.status_code == 403


def test_assign_permission_hint(dw: DW) -> None:
    def hint(who: str) -> bool:
        return bool(dw.detail(who)["permissions"]["can_assign_authority_roles"])

    assert (hint("owner"), hint("admin")) == (True, True)
    assert (hint("editor"), hint("writer"), hint("outsider")) == (False, False, False)


def test_role_holder_who_edits_the_project_is_flagged_in_the_activity(dw: DW) -> None:
    svc.add_editor(dw.session, dw.project, dw.users["owner"], dw.users["bo_user"].id)
    dw.to_phase("owned")
    dw.submit("owner-gate")
    assert dw.decide("bo_user", key="owner-gate").status_code == 201
    events = dw.call("bo_user", "GET", f"/projects/{dw.project.identifier}/events").json()
    recorded = [e for e in events["items"] if e["kind"] == "decision_recorded"]
    assert recorded and recorded[0]["detail"]["decider_is_editor"] is True


def test_role_holder_without_a_grant_is_not_flagged(dw: DW) -> None:
    dw.to_phase("owned")
    dw.submit("owner-gate")
    assert dw.decide("bo_user", key="owner-gate").status_code == 201
    events = dw.call("bo_user", "GET", f"/projects/{dw.project.identifier}/events").json()
    recorded = [e for e in events["items"] if e["kind"] == "decision_recorded"]
    assert recorded and "decider_is_editor" not in recorded[0]["detail"]


def test_only_authority_checkpoints_in_the_current_phase_are_submitted(dw: DW) -> None:
    assert dw.submit("self").status_code == 409
    assert dw.submit("dual-gate").status_code == 409
    assert dw.submit("nope").status_code == 404
    assert dw.submit(recommendation="  ").status_code == 422
    bad = dw.submit(evidence=[{"label": "x", "url": "ftp://example.org"}])
    assert bad.status_code == 422


def test_one_open_attempt_per_checkpoint(dw: DW) -> None:
    assert dw.submit().status_code == 201
    second = dw.submit(who="owner")
    assert second.status_code == 409
    assert "already submitted" in second.json()["detail"]


def test_first_recorded_decision_wins(dw: DW) -> None:
    dw.submit()
    attempt = dw.session.exec(select(CheckpointAttempt)).one()
    assert dw.decide("board_member", attempt_id=str(attempt.id)).status_code == 201
    late = dw.decide("board_member2", attempt_id=str(attempt.id))
    assert late.status_code == 409
    assert "Already decided by Boardmember Tester" in late.json()["detail"]
    assert dw.decide("board_member2").status_code == 409


def test_without_a_submission_only_admins_record(dw: DW) -> None:
    response = dw.decide("board_member")
    assert response.status_code == 409
    assert "submit it for decision first" in response.json()["detail"]
    assert dw.decide("admin", on_behalf="Board").status_code == 201


def test_non_passing_results_need_a_rationale_and_apply_their_effect(dw: DW) -> None:
    dw.submit()
    assert dw.decide("board_member", "hold").status_code == 422
    assert dw.decide("board_member", "hold", rationale="Budget next quarter").status_code == 201
    project = dw.refresh()
    assert (project.status, project.status_reason) == ("on_hold", "Budget next quarter")


def test_conditions_and_follow_ups_become_actions(dw: DW) -> None:
    dw.submit()
    response = dw.decide(
        "board_member",
        conditions=[{"text": "Ask security", "due_date": "2027-01-15"}],
        follow_ups=[{"text": "Report back"}],
        vote_for=5,
        vote_against=1,
        veto=True,
        decision_date="2026-12-01",
    )
    assert response.status_code == 201
    decision = response.json()["decisions"][0]
    assert (decision["vote_for"], decision["vote_against"], decision["veto"]) == (5, 1, True)
    assert decision["decision_date"] == "2026-12-01"
    actions = dw.session.exec(select(ProjectAction)).all()
    assert sorted((a.kind, a.text) for a in actions) == [
        ("condition", "Ask security"),
        ("follow_up", "Report back"),
    ]
    assert {str(a.source_attempt_id) for a in actions} == {decision["id"]}
    assert sorted(decision["condition_action_ids"]) == sorted(str(a.id) for a in actions)


def test_two_authorities_both_pass(dw: DW) -> None:
    dw.to_phase("middle")
    dw.submit("dual-gate")
    first = dw.decide("board_member", key="dual-gate")
    assert first.status_code == 201
    checkpoint = first.json()["current_phase"]["checkpoints"][0]
    assert checkpoint["state"] == "open"
    states = {a["key"]: a["status"] for a in checkpoint["open_attempt"]["authorities"]}
    assert states == {"board": "passed", "security": "pending"}
    assert dw.refresh().phase_key == "middle"
    assert dw.decide("board_member2", key="dual-gate", authority_key="board").status_code == 409
    assert dw.decide("security_member", key="dual-gate").status_code == 201
    assert dw.refresh().phase_key == "owned"
    reviews = dw.session.exec(select(CheckpointReview)).all()
    assert {r.status for r in reviews} == {"passed"}


def test_worst_result_wins_and_closes_at_once(dw: DW) -> None:
    dw.to_phase("middle")
    dw.submit("dual-gate")
    dw.decide("board_member", key="dual-gate")
    response = dw.decide("security_member", "back", key="dual-gate", rationale="Rework")
    assert response.status_code == 201
    decision = response.json()["decisions"][0]
    assert decision["outcome_key"] == "back"
    assert decision["authority_key"] == "security"
    assert dw.refresh().phase_key == "start"

    dw.to_phase("middle")
    dw.submit("dual-gate")
    stopped = dw.decide(
        "security_member",
        "stop",
        key="dual-gate",
        rationale="Unsafe",
        stop_reason="Unsafe",
        lesson_learned="Check earlier",
    )
    assert stopped.status_code == 201
    assert dw.refresh().status == "stopped"
    attempt = dw.session.exec(
        select(CheckpointAttempt).order_by(col(CheckpointAttempt.created_at).desc())
    ).first()
    assert attempt is not None and attempt.status == "decided"
    pending = dw.session.exec(
        select(CheckpointReview)
        .where(CheckpointReview.attempt_id == attempt.id)
        .where(CheckpointReview.status == "pending")
    ).all()
    assert [r.authority_key for r in pending] == ["board"]


def test_leaving_the_phase_voids_open_submissions(dw: DW) -> None:
    dw.submit()
    svc.stop(
        dw.session,
        dw.project,
        dw.users["owner"],
        Definitions(dw.session),
        reason="No budget",
        lesson_learned="Plan budget",
    )
    attempt = dw.session.exec(select(CheckpointAttempt)).one()
    assert attempt.status == "withdrawn"
    assert decisions.evidence_of(attempt)["withdrawal"]["voided"] is True


def test_evidence_is_frozen_at_submission(dw: DW) -> None:
    defs = Definitions(dw.session)
    svc.update_step(
        dw.session,
        dw.project,
        dw.users["owner"],
        defs,
        "s1",
        done=True,
        deliverables={"plan": "https://example.org/plan-v1"},
    )
    svc.update_project(
        dw.session, dw.project, dw.users["owner"], {"field_values": {"budget": 10}}, defs
    )
    dw.submit(target_date="2027-01-31")
    svc.update_step(
        dw.session,
        dw.project,
        dw.users["owner"],
        defs,
        "s1",
        deliverables={"plan": "https://example.org/v2"},
    )
    attempt_id = dw.session.exec(select(CheckpointAttempt)).one().id
    view = dw.call("board_member", "GET", f"/attempts/{attempt_id}").json()
    step = view["snapshot"]["steps"][0]
    assert step["done"] is True
    assert step["deliverables"][0]["value"] == "https://example.org/plan-v1"
    assert view["snapshot"]["fields"] == [
        {"key": "budget", "label": "Budget", "value": 10, "display": "10"}
    ]
    assert view["evidence"] == [{"label": "Plan", "url": "https://example.org/plan"}]
    assert view["target_date"] == "2027-01-31"
    assert view["can_decide"] is True
    assert view["decide_as"] == [{"authority_key": "board", "mode": "member"}]
    assert view["project"]["identifier"] == dw.project.identifier


def test_detail_shows_state_deciders_and_rights(dw: DW) -> None:
    gate = dw.detail()["current_phase"]["checkpoints"][1]
    assert gate["state"] == "not_started"
    assert gate["can_submit"] is True and gate["can_withdraw"] is False
    board = gate["deciders"][0]
    assert board["team"]["name"] == "Decision board"
    assert sorted(m["name"] for m in board["members"]) == [
        "Boardeditor Tester",
        "Boardmember Tester",
        "Boardmember2 Tester",
    ]
    assert all(set(m) == {"user_id", "name", "department"} for m in board["members"])
    assert dw.detail("board_editor")["current_phase"]["checkpoints"][1]["excluded_reason"]
    dw.submit()
    opened = dw.detail("board_member")["current_phase"]["checkpoints"][1]
    assert opened["state"] == "open"
    assert opened["can_decide"] is True and opened["can_submit"] is False
    excluded = dw.detail("board_editor")["current_phase"]["checkpoints"][1]
    assert excluded["can_decide"] is False
    assert "editor of this project" in excluded["excluded_reason"]
    assert excluded["can_withdraw"] is True
    dw.decide("board_member", "hold", rationale="Wait")
    assert dw.detail()["current_phase"]["checkpoints"][1]["state"] == "not_passed"


def test_list_items_show_paths_open_attempt_and_can_record(dw: DW) -> None:
    def item(who: str) -> dict[str, Any]:
        return dw.call(who, "GET", "/projects").json()["items"][0]

    first = item("editor")
    assert first["paths"] == {} and first["open_attempt"] is None
    assert first["can_record"] is True
    assert item("board_member")["can_record"] is False
    dw.submit()
    opened = item("board_member")
    assert opened["open_attempt"]["checkpoint_key"] == "board-gate"
    assert opened["can_record"] is True
    assert item("outsider")["can_record"] is False
    assert item("board_editor")["can_record"] is True


def test_list_items_carry_the_next_step_facts(dw: DW) -> None:
    def item(who: str = "editor") -> dict[str, Any]:
        return dw.call(who, "GET", "/projects").json()["items"][0]

    facts = item()["next_step"]
    assert facts["phase_position"] >= 1
    assert facts["phase_count"] >= facts["phase_position"]
    assert 0 <= facts["steps_done"] <= facts["steps_total"]
    assert 0 <= facts["steps_open_before_checkpoint"] <= facts["steps_total"] - facts["steps_done"]
    assert facts["checkpoint"]["key"]
    assert facts["checkpoint"]["rule"]
    assert all(isinstance(name, str) for name in facts["checkpoint"]["deciders"])
    dw.submit()
    brief = item("board_member")["open_attempt"]
    assert brief["rule"]
    assert "working_days_left" in brief
    assert SECRET_EMAIL not in str(item("board_member"))


def test_detail_phases_name_the_closing_checkpoint_and_when_a_phase_was_left(dw: DW) -> None:
    phases = dw.detail()["phases"]
    assert all({"left_at", "end_checkpoint"} <= set(p) for p in phases)
    assert all(p["left_at"] is None for p in phases)
    closing = [p["end_checkpoint"] for p in phases if p["end_checkpoint"]]
    assert closing
    assert all(isinstance(name, str) for c in closing for name in c["deciders"])
    assert "Decision board" in [n for c in closing for n in c["deciders"]]
    assert dw.detail()["warnings"] == []


def test_up_for_decision_and_my_work(dw: DW) -> None:
    dw.submit()

    def up(who: str, scope: str = "mine") -> list[dict[str, Any]]:
        return dw.call(who, "GET", f"/up-for-decision?scope={scope}").json()["items"]

    assert [i["can_decide"] for i in up("board_member")] == [True]
    excluded = up("board_editor")
    assert excluded[0]["can_decide"] is False and excluded[0]["excluded_reason"]
    assert up("outsider") == []
    assert len(up("outsider", "all")) == 1
    assert len(up("admin")) == 1
    member = dw.call("board_member", "GET", "/my-work").json()
    assert member["counts"]["decisions_waiting"] == 1
    assert member["decisions_waiting"][0]["checkpoint_key"] == "board-gate"
    assert member["counts"]["badge"] >= 1
    editor = dw.call("editor", "GET", "/my-work").json()
    assert editor["counts"]["my_submissions"] == 1
    assert editor["counts"]["decisions_waiting"] == 0
    assert dw.call("board_editor", "GET", "/my-work").json()["counts"]["decisions_waiting"] == 0
    assert dw.call("admin", "GET", "/my-work").json()["counts"]["decisions_waiting"] == 0


def test_copy_as_email(dw: DW) -> None:
    dw.submit(target_date="2027-02-01")
    attempt_id = dw.session.exec(select(CheckpointAttempt)).one().id
    body = dw.call("outsider", "GET", f"/attempts/{attempt_id}/email").json()
    identifier = dw.project.identifier
    assert body["subject"] == f"{identifier} Grid sensors: Board gate for decision"
    assert body["link_path"] == f"/funnel/{identifier}"
    assert "Decision board to decide on Board gate" in body["body"]
    assert "Go ahead" in body["body"] and "2027-02-01" in body["body"]
    assert "@" not in json.dumps(body)


def test_no_email_address_in_decision_payloads(dw: DW) -> None:
    dw.submit()
    attempt_id = dw.session.exec(select(CheckpointAttempt)).one().id
    for path in (
        f"/projects/{dw.project.identifier}",
        "/projects",
        "/up-for-decision?scope=all",
        "/my-work",
        f"/attempts/{attempt_id}",
    ):
        text = dw.call("board_member", "GET", path).text
        assert SECRET_EMAIL not in text
        assert "@" not in text, path


def test_direct_record_is_applied_once_under_a_stale_second_request(dw: DW) -> None:
    other = Session(dw.session.get_bind())
    stale_project = other.get(Project, dw.project.id)
    stale_owner = other.get(User, dw.users["owner"].id)
    assert stale_project is not None and stale_owner is not None
    _ = stale_project.updated_at, stale_owner.role

    ok = DecisionInput(outcome_key="ok")
    checkpoints.record_decision(
        dw.session, dw.project, dw.users["owner"], Definitions(dw.session), "self", ok
    )
    with pytest.raises(svc.ProjectConflictError):
        checkpoints.record_decision(
            other, stale_project, stale_owner, Definitions(other), "self", ok
        )
    other.close()

    recorded = dw.session.exec(
        select(CheckpointAttempt).where(CheckpointAttempt.checkpoint_key == "self")
    ).all()
    assert len(recorded) == 1


def test_no_email_username_in_funnel_payloads(dw: DW) -> None:
    for who in ("owner", "editor", "board_member", "writer", "admin", "outsider"):
        user = dw.users[who]
        user.first_name, user.last_name = "", ""
        user.username = f"{who}.private@example.org"
        dw.session.add(user)
    dw.session.commit()
    ident = dw.project.identifier
    assert dw.call("owner", "PATCH", f"/projects/{ident}", {"title": "Renamed"}).status_code == 200
    assert dw.submit().status_code == 201
    attempt_id = str(dw.session.exec(select(CheckpointAttempt)).one().id)
    created = dw.call(
        "board_member",
        "POST",
        "/sessions",
        {"title": "Board", "held_on": "2026-12-04", "team_id": str(dw.board.id)},
    )
    assert created.status_code == 201, created.text
    session_id = created.json()["id"]
    assert dw.decide("board_member", session_id=session_id).status_code == 201
    proposal = dw.call(
        "outsider",
        "POST",
        "/proposals",
        {"title": "Mail idea", "summary": "Sense things", "method_key": "deck"},
    ).json()
    assert dw.call("outsider", "POST", f"/proposals/{proposal['id']}/submit").status_code == 200
    assert dw.call("writer", "POST", f"/proposals/{proposal['id']}/accept").status_code == 200
    imported = dw.client.post(
        "/api/methods/import",
        json={"definition": deck_definition()},
        headers=headers(dw.tokens["admin"]),
    )
    assert imported.status_code == 201, imported.text
    texts = [
        dw.call("owner", "GET", path).text
        for path in (
            f"/projects/{ident}",
            f"/projects/{ident}/events",
            "/projects",
            "/projects.csv",
            f"/attempts/{attempt_id}",
            f"/sessions/{session_id}",
            "/sessions",
            "/proposals",
            f"/proposals/{proposal['id']}",
        )
    ]
    texts.append(imported.text)
    for text in texts:
        assert "@" not in text
    assert "Unnamed user" in texts[1]


def test_unbinding_or_deleting_a_waited_on_team_is_refused(dw: DW) -> None:
    dw.submit()
    unbind = dw.client.put(
        "/api/methods/deck/bindings",
        json={"bindings": [{"authority_key": "board", "team_id": None}]},
        headers=headers(dw.tokens["admin"]),
    )
    assert unbind.status_code == 409
    assert "open submission" in unbind.json()["detail"]
    deleted = dw.client.delete(f"/api/teams/{dw.board.id}", headers=headers(dw.tokens["admin"]))
    assert deleted.status_code == 409
    assert "wait for this team's decision" in deleted.json()["detail"]
    dw.decide("board_member")
    rebound = dw.client.put(
        "/api/methods/deck/bindings",
        json={"bindings": [{"authority_key": "board", "team_id": None}]},
        headers=headers(dw.tokens["admin"]),
    )
    assert rebound.status_code == 200
