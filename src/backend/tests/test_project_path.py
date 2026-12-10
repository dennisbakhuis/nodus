"""The project page follows the process: path, step state, readiness, waiting and the record."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.method import Method
from app.models.project import CheckpointAttempt, Project
from app.models.team import Team
from app.models.user import User, UserRole
from app.services import methods as method_service
from app.services import project_checkpoints as cp
from app.services import projects as svc
from app.services.project_views import project_detail
from app.services.projects import Definitions
from tests.assessment_helpers import SAFE, sa_definition, sa_world
from tests.decision_helpers import bind, fast_user, headers, team_with
from tests.project_helpers import enable_funnel, new_project, pass_check, publish_loop

KEY = "path"


def path_definition() -> dict[str, Any]:
    """Return a method whose first phase has bound fields, documents and three checkpoints."""
    return {
        "format": "nodus.method",
        "schema_version": 1,
        "meta": {"key": KEY, "name": "Path", "description": "Path test method"},
        "settings": {"identifier_prefix": "PTH", "review_period_days": 30},
        "tracks": [{"key": "alpha", "label": "Alpha"}, {"key": "beta", "label": "Beta"}],
        "roles": [
            {
                "key": "lead",
                "label": "Lead",
                "filled_by": {"alpha": "Innovation team", "beta": "Division"},
            },
            {"key": "business-owner", "label": "Business owner"},
        ],
        "authorities": [{"key": "hub", "label": "Hub", "kind": "team"}],
        "fields": [
            {
                "key": "division",
                "label": "Division",
                "type": "select",
                "options": [{"key": "dtt", "label": "DTT"}, {"key": "gso", "label": "GSO"}],
                "example": "Pick yours",
            },
            {"key": "budget", "label": "Budget", "type": "number"},
            {
                "key": "tags",
                "label": "Tags",
                "type": "multi_select",
                "options": [{"key": "a", "label": "Alpha tag"}, {"key": "b", "label": "Beta tag"}],
            },
            {
                "key": "handover",
                "label": "Receiving team",
                "type": "text",
                "required_from_phase": "build",
            },
        ],
        "phases": [
            {
                "key": "explore",
                "label": "Explore",
                "raci": {"lead": "R", "business-owner": "A"},
                "steps": [
                    {"key": "intake", "label": "Intake", "fields": ["division"]},
                    {"key": "plain", "label": "Talk to people"},
                    {
                        "key": "proposal",
                        "label": "Write the proposal",
                        "deliverables": [
                            {
                                "key": "proposal-doc",
                                "label": "Proposal",
                                "description": "What you will try",
                                "template_url": "https://example.org/template",
                            }
                        ],
                    },
                    {
                        "key": "run",
                        "label": "Run it",
                        "deliverables": [{"key": "results", "label": "Results"}],
                    },
                ],
                "checkpoints": [
                    {
                        "key": "self-check",
                        "label": "Self-check",
                        "position": {"after_step": "proposal"},
                        "rule": "team_records",
                        "form": {
                            "deliverables": ["proposal-doc"],
                            "criteria": [
                                {"key": "short", "label": "Short"},
                                {"key": "safe", "label": "Safe"},
                            ],
                        },
                        "outcomes": [
                            {"key": "met", "label": "Met", "effect": "advance"},
                            {
                                "key": "not-met",
                                "label": "Not met",
                                "effect": "stay",
                                "requires_rationale": True,
                            },
                        ],
                    },
                    {
                        "key": "hub-look",
                        "label": "Hub look",
                        "position": {"after_step": "proposal"},
                        "rule": "objection_window",
                        "authorities": ["hub"],
                        "wait_days": 5,
                        "required": False,
                        "outcomes": [
                            {"key": "fine", "label": "Fine", "effect": "advance"},
                            {"key": "halt", "label": "Halt", "effect": "hold"},
                        ],
                    },
                    {
                        "key": "gate",
                        "label": "Gate",
                        "rule": "authority_decides",
                        "authorities": ["hub"],
                        "form": {
                            "fields": ["division", "budget"],
                            "deliverables": ["results", "proposal-doc"],
                        },
                        "outcomes": [
                            {"key": "go", "label": "Go", "effect": "advance"},
                            {"key": "hold", "label": "Hold", "effect": "hold"},
                        ],
                    },
                ],
            },
            {
                "key": "build",
                "label": "Build",
                "steps": [{"key": "b1", "label": "Build"}],
                "checkpoints": [
                    {
                        "key": "done",
                        "label": "Done",
                        "rule": "team_records",
                        "outcomes": [
                            {
                                "key": "complete",
                                "label": "Complete",
                                "effect": "complete",
                                "end_state": "completed",
                            }
                        ],
                    }
                ],
            },
        ],
        "end_states": [{"key": "completed", "label": "Completed", "kind": "completed"}],
    }


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@dataclass
class PW:
    """A project on the path method, its people and a client."""

    session: Session
    client: TestClient
    method: Method
    project: Project
    users: dict[str, User]
    tokens: dict[str, str]
    hub: Team

    def call(self, who: str, method: str, path: str, body: Any = None) -> Any:
        return self.client.request(
            method, "/api/funnel" + path, json=body, headers=headers(self.tokens[who])
        )

    def detail(self, who: str = "owner") -> dict[str, Any]:
        response = self.call(who, "GET", f"/projects/{self.project.identifier}")
        assert response.status_code == 200, response.text
        return response.json()

    def step(self, key: str, **body: Any) -> Any:
        return self.call("owner", "PUT", f"/projects/{self.project.identifier}/steps/{key}", body)

    def fields(self, **values: Any) -> Any:
        return self.call(
            "owner", "PATCH", f"/projects/{self.project.identifier}", {"field_values": values}
        )

    def cp(self, who: str, key: str, action: str, body: Any = None) -> Any:
        path = f"/projects/{self.project.identifier}/checkpoints/{key}/{action}"
        return self.call(who, "POST", path, body)


@pytest.fixture
def pw(session: Session, anon_client: TestClient) -> PW:
    method_service.import_definition(
        session, method_service.parse_document(path_definition()), publish=True
    )
    method = method_service.get_method(session, KEY)
    enable_funnel(session)
    users: dict[str, User] = {}
    tokens: dict[str, str] = {}
    for name, role in {
        "owner": UserRole.Writer,
        "editor": UserRole.Reader,
        "hub_member": UserRole.Reader,
        "admin": UserRole.Admin,
    }.items():
        users[name], tokens[name] = fast_user(session, role, name.replace("_", "").title())
    hub = team_with(session, "Innovation Hub", [users["hub_member"]])
    project = svc.create_project(
        session,
        users["owner"],
        svc.ProjectInput(title="Sensors", method_key=KEY, track_key="alpha"),
    )
    svc.add_editor(session, project, users["owner"], users["editor"].id)
    return PW(session, anon_client, method, project, users, tokens, hub)


def _steps(detail: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {s["key"]: s for s in detail["current_phase"]["steps"]}


def _checkpoints(detail: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {c["key"]: c for c in detail["current_phase"]["checkpoints"]}


def _gate_attempt(pw: PW) -> CheckpointAttempt:
    return pw.session.exec(
        select(CheckpointAttempt).where(CheckpointAttempt.checkpoint_key == "gate")
    ).one()


def _path(detail: dict[str, Any]) -> list[tuple[str, str, str]]:
    return [(i["kind"], i["key"], i["state"]) for i in detail["current_phase"]["path"]]


def test_path_places_checkpoints_after_their_step_and_at_the_phase_end(pw: PW) -> None:
    detail = pw.detail()
    assert _path(detail) == [
        ("step", "intake", "current"),
        ("step", "plain", "later"),
        ("step", "proposal", "later"),
        ("checkpoint", "self-check", "later"),
        ("checkpoint", "hub-look", "later"),
        ("step", "run", "later"),
        ("checkpoint", "gate", "later"),
    ]
    items = {i["key"]: i for i in detail["current_phase"]["path"]}
    assert items["proposal"]["after_checkpoint"] is None
    assert items["self-check"]["after_checkpoint"] is None
    assert items["hub-look"]["after_checkpoint"] is None
    assert items["hub-look"]["optional"] is True
    assert items["run"]["after_checkpoint"] == {"key": "self-check", "label": "Self-check"}
    assert items["gate"]["after_checkpoint"] == {"key": "self-check", "label": "Self-check"}
    assert [s["key"] for s in detail["current_phase"]["steps"]] == [
        "intake",
        "plain",
        "proposal",
        "run",
    ]


def test_path_moves_on_as_steps_complete_and_checkpoints_pass(pw: PW) -> None:
    assert pw.fields(division="dtt").status_code == 200
    assert pw.step("plain", done=True).status_code == 200
    assert pw.step("proposal", deliverables={"proposal-doc": "https://e.org/p"}).status_code == 200
    detail = pw.detail()
    assert [state for _, _, state in _path(detail)][:4] == ["done", "done", "done", "current"]
    assert pw.cp("owner", "self-check", "decisions", {"outcome_key": "met"}).status_code == 201
    detail = pw.detail()
    items = {i["key"]: i for i in detail["current_phase"]["path"]}
    assert items["self-check"]["state"] == "done"
    assert items["hub-look"]["state"] == "later"
    assert items["run"]["state"] == "current"
    assert items["run"]["after_checkpoint"] is None
    assert items["gate"]["after_checkpoint"] is None


def test_step_done_by_field(pw: PW) -> None:
    step = _steps(pw.detail())["intake"]
    assert step["done"] is False
    assert step["fields"] == ["division"]
    assert step["missing_fields"] == ["division"]
    assert step["contents"] == {"filled": 0, "total": 1}
    pw.fields(division="gso")
    step = _steps(pw.detail())["intake"]
    assert step["done"] is True
    assert step["done_source"] == "contents"
    assert step["manual"] is None
    assert step["done_by_name"] is None


def test_step_done_by_deliverable(pw: PW) -> None:
    step = _steps(pw.detail())["proposal"]
    assert step["deliverables"] == [
        {
            "key": "proposal-doc",
            "label": "Proposal",
            "kind": "link",
            "description": "What you will try",
            "template_url": "https://example.org/template",
            "filled": False,
        }
    ]
    pw.step("proposal", deliverables={"proposal-doc": "https://e.org/p"})
    step = _steps(pw.detail())["proposal"]
    assert step["done"] is True
    assert step["done_source"] == "contents"
    assert step["deliverables"][0]["filled"] is True


def test_step_without_contents_is_done_by_hand_only(pw: PW) -> None:
    assert _steps(pw.detail())["plain"]["done"] is False
    pw.step("plain", done=True)
    step = _steps(pw.detail())["plain"]
    assert (step["done"], step["done_source"], step["manual"]) == (True, "manual", "done")
    assert step["done_by_name"] == "Owner Tester"
    assert step["manual_by_name"] == "Owner Tester"
    pw.step("plain", done=False)
    step = _steps(pw.detail())["plain"]
    assert (step["done"], step["done_source"], step["manual"]) == (False, None, None)


def test_mark_done_anyway_and_untick_a_complete_step(pw: PW) -> None:
    pw.step("proposal", done=True)
    step = _steps(pw.detail())["proposal"]
    assert (step["done"], step["done_source"], step["manual"]) == (True, "manual", "done")
    pw.step("proposal", done=False)
    assert _steps(pw.detail())["proposal"]["manual"] is None
    pw.step("proposal", deliverables={"proposal-doc": "https://e.org/p"})
    assert _steps(pw.detail())["proposal"]["done_source"] == "contents"
    pw.step("proposal", done=False)
    step = _steps(pw.detail())["proposal"]
    assert (step["done"], step["done_source"], step["manual"]) == (False, None, "not_done")
    assert step["manual_by_name"] == "Owner Tester"
    pw.step("proposal", done=True)
    step = _steps(pw.detail())["proposal"]
    assert (step["done"], step["done_source"], step["manual"]) == (True, "contents", None)


def test_a_tick_stored_before_overrides_existed_still_counts(pw: PW) -> None:
    pw.project.progress = json.dumps(
        {"plain": {"done": True, "done_at": "2026-01-02T00:00:00+00:00", "done_by_name": "Old"}}
    )
    pw.session.add(pw.project)
    pw.session.commit()
    step = _steps(pw.detail())["plain"]
    assert (step["done"], step["manual"], step["done_by_name"]) == (True, "done", "Old")
    assert step["done_at"] == "2026-01-02T00:00:00+00:00"


def test_counts_next_step_and_snapshot_agree(pw: PW) -> None:
    pw.fields(division="dtt")
    pw.step("proposal", deliverables={"proposal-doc": "https://e.org/p"})
    pw.step("plain", done=True)
    pw.step("run", done=True)
    detail = pw.detail()
    shown = sum(1 for s in detail["current_phase"]["steps"] if s["done"])
    assert shown == 4
    assert detail["next_step"]["steps_done"] == 4
    assert detail["next_step"]["steps_total"] == 4
    listed = pw.call("owner", "GET", "/projects").json()["items"][0]["next_step"]
    assert listed["steps_done"] == 4
    assert pw.cp("owner", "self-check", "decisions", {"outcome_key": "met"}).status_code == 201
    response = pw.cp("owner", "gate", "submit", {"recommendation": "Go"})
    assert response.status_code == 201, response.text
    attempt = pw.session.exec(select(CheckpointAttempt).where(CheckpointAttempt.status == "open"))
    snapshot = json.loads(attempt.one().evidence)["snapshot"]
    assert [s["done"] for s in snapshot["steps"]] == [True, True, True, True]
    assert [s["done_source"] for s in snapshot["steps"]] == [
        "contents",
        "manual",
        "contents",
        "manual",
    ]


def test_readiness_lists_what_the_decision_rests_on(pw: PW) -> None:
    gate = _checkpoints(pw.detail())["gate"]["readiness"]
    keys = [(i["kind"], i["key"], i["present"], i["reason"]) for i in gate["items"]]
    assert keys == [
        ("field", "division", False, "form"),
        ("field", "budget", False, "form"),
        ("deliverable", "results", False, "form"),
        ("deliverable", "proposal-doc", False, "form"),
        ("field", "handover", False, "expected_from_phase"),
    ]
    by_key = {i["key"]: i for i in gate["items"]}
    assert by_key["division"]["step_key"] == "intake"
    assert by_key["budget"]["step_key"] is None and by_key["budget"]["field_key"] == "budget"
    assert by_key["results"]["step_key"] == "run"
    assert by_key["handover"]["phase_key"] == "build"
    assert (gate["item_count"], gate["missing_count"], gate["ready"]) == (5, 5, False)
    pw.fields(division="dtt", budget=10, handover="Ops")
    gate = _checkpoints(pw.detail())["gate"]["readiness"]
    assert gate["missing_count"] == 2
    assert {i["key"] for i in gate["missing"]} == {"results", "proposal-doc"}


def test_criteria_and_questionnaires_are_listed_but_never_missing(pw: PW) -> None:
    check = _checkpoints(pw.detail())["self-check"]
    readiness = check["readiness"]
    criteria = [i for i in readiness["items"] if i["kind"] == "criterion"]
    assert [(c["key"], c["present"]) for c in criteria] == [("short", None), ("safe", None)]
    assert readiness["item_count"] == 1
    assert check["criteria"][0] == {"key": "short", "label": "Short", "description": ""}
    assert check["outcome_hint"] == {"passing": "met", "failing": "not-met"}
    assert _checkpoints(pw.detail())["gate"]["outcome_hint"] is None


def test_next_step_tells_ready_from_missing_items(pw: PW) -> None:
    facts = pw.detail()["next_step"]
    assert facts["checkpoint"]["key"] == "self-check"
    assert (facts["ready"], facts["steps_open_before_checkpoint"]) == (False, 3)
    assert (facts["missing_count"], facts["item_count"]) == (1, 1)
    pw.fields(division="dtt")
    pw.step("plain", done=True)
    pw.step("proposal", done=True)
    facts = pw.detail()["next_step"]
    assert facts["steps_open_before_checkpoint"] == 0
    assert facts["ready"] is False
    assert [m["key"] for m in facts["missing"]] == ["proposal-doc"]
    pw.step("proposal", deliverables={"proposal-doc": "https://e.org/p"})
    facts = pw.detail()["next_step"]
    assert (facts["ready"], facts["missing_count"]) == (True, 0)


def test_missing_items_travel_with_the_submission(pw: PW) -> None:
    pw.cp("owner", "self-check", "decisions", {"outcome_key": "met"})
    pw.fields(division="dtt")
    assert pw.cp("owner", "gate", "submit", {"recommendation": "Go"}).status_code == 201
    attempt_id = _gate_attempt(pw).id
    view = pw.call("admin", "GET", f"/attempts/{attempt_id}").json()
    missing = [m["key"] for m in view["snapshot"]["missing"]]
    assert missing == ["budget", "results", "proposal-doc", "handover"]
    assert view["missing_at_submission"] == view["snapshot"]["missing"]
    assert view["snapshot"]["readiness"]["missing_count"] == 4
    assert view["readiness"]["missing_count"] == 4
    pw.fields(budget=5)
    view = pw.call("admin", "GET", f"/attempts/{attempt_id}").json()
    assert view["readiness"]["missing_count"] == 3
    assert len(view["snapshot"]["missing"]) == 4
    assert view["rule"] == "authority_decides"
    assert view["blocked_by"] == []
    email = pw.call("admin", "GET", f"/attempts/{attempt_id}/email").json()
    assert email["decide_path"] == f"/projects/{pw.project.identifier}/decide/gate"
    assert "- Receiving team" in email["body"]
    assert email["decide_path"] in email["body"]


def test_a_passing_outcome_with_unticked_criteria_needs_a_rationale(pw: PW) -> None:
    body = {"outcome_key": "met", "criteria_ticked": ["short"]}
    response = pw.cp("owner", "self-check", "decisions", body)
    assert response.status_code == 422
    assert "Safe" in response.json()["detail"]
    assert "rationale" in response.json()["detail"]
    response = pw.cp("owner", "self-check", "decisions", body | {"rationale": "Safe enough"})
    assert response.status_code == 201
    decision = response.json()["decisions"][0]
    assert decision["criteria"] == {"ticked": ["short"], "unticked": ["safe"]}


def test_ticked_criteria_or_no_ticks_need_no_rationale(pw: PW, session: Session) -> None:
    all_ticked = {"outcome_key": "met", "criteria_ticked": ["short", "safe"]}
    assert pw.cp("owner", "self-check", "decisions", all_ticked).status_code == 201
    other = svc.create_project(
        session, pw.users["owner"], svc.ProjectInput(title="Other", method_key=KEY)
    )
    response = pw.call(
        "owner",
        "POST",
        f"/projects/{other.identifier}/checkpoints/self-check/decisions",
        {"outcome_key": "met"},
    )
    assert response.status_code == 201
    assert response.json()["decisions"][0]["criteria"] is None
    failing = {"outcome_key": "not-met", "criteria_ticked": [], "rationale": "Too long"}
    response = pw.call(
        "owner",
        "POST",
        f"/projects/{other.identifier}/checkpoints/self-check/decisions",
        failing,
    )
    assert response.status_code == 201


def test_criteria_of_a_submitted_decision_are_stored_and_need_no_rationale(
    pw: PW, session: Session
) -> None:
    data = path_definition()
    gate = next(c for c in data["phases"][0]["checkpoints"] if c["key"] == "gate")
    gate["form"]["criteria"] = [
        {"key": "value", "label": "Clear value"},
        {"key": "team", "label": "Receiving team"},
    ]
    method_service.import_definition(session, method_service.parse_document(data), publish=True)
    bind(session, pw.method, "hub", pw.hub)
    other = svc.create_project(
        session, pw.users["owner"], svc.ProjectInput(title="Other", method_key=KEY)
    )
    base = f"/projects/{other.identifier}/checkpoints"
    passed = pw.call("owner", "POST", f"{base}/self-check/decisions", {"outcome_key": "met"})
    assert passed.status_code == 201, passed.text
    submitted = pw.call("owner", "POST", f"{base}/gate/submit", {"recommendation": "Go"})
    assert submitted.status_code == 201, submitted.text
    body = {"outcome_key": "go", "criteria_ticked": ["value"]}
    response = pw.call("hub_member", "POST", f"{base}/gate/decisions", body)
    assert response.status_code == 201, response.text
    decision = next(d for d in response.json()["decisions"] if d["checkpoint_key"] == "gate")
    assert decision["criteria"] == {"ticked": ["value"], "unticked": ["team"]}
    assert decision["rationale"] is None


def test_meanwhile_during_a_waiting_period(pw: PW) -> None:
    bind(pw.session, pw.method, "hub", pw.hub)
    detail = pw.detail()
    assert detail["next_step"]["waiting"] is None
    assert detail["next_step"]["meanwhile"] == []
    assert pw.cp("owner", "hub-look", "submit", {"recommendation": "Look"}).status_code == 201
    facts = pw.detail()["next_step"]
    waiting = facts["waiting"]
    assert waiting["checkpoint_key"] == "hub-look"
    assert waiting["rule"] == "objection_window"
    assert waiting["due_at"] is not None
    assert waiting["decider_names"] == ["Innovation Hub"]
    assert waiting["caller_role"] == "none"
    assert [(m["kind"], m["key"], m["action"]) for m in facts["meanwhile"]] == [
        ("step", "intake", "step"),
        ("step", "plain", "step"),
        ("step", "proposal", "step"),
        ("checkpoint", "self-check", "record"),
    ]


def test_meanwhile_skips_optional_checkpoints_and_follows_continuing_at_risk(
    session: Session, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = sa_world(session, client, monkeypatch)
    data = sa_definition(second_assessment=True)
    checkpoints = data["phases"][0]["checkpoints"]
    pilot = checkpoints.pop()
    pilot["position"] = {"after_step": "s1"}
    checkpoints.insert(0, pilot)
    method_service.import_definition(session, method_service.parse_document(data), publish=True)
    owner = w.users["owner"]
    w.project = svc.create_project(session, owner, svc.ProjectInput(title="Pilot", method_key="sa"))
    svc.add_editor(session, w.project, owner, w.users["editor"].id)
    path = [(i["key"], i["optional"]) for i in w.detail()["current_phase"]["path"]]
    assert path[:3] == [("s1", False), ("sa-pilot", True), ("sa-check", False)]

    w.fill(SAFE | {"hosting": "supplier"})
    facts = w.detail()["next_step"]
    assert facts["waiting"]["checkpoint_key"] == "sa-check"
    assert [(m["key"], m["action"]) for m in facts["meanwhile"]] == [("s1", "step")]

    response = w.call(
        "editor", "POST", w.cp("sa-check", "/continue-at-risk"), {"reason": "Pilot date fixed"}
    )
    assert response.status_code == 200, response.text
    meanwhile = w.detail()["next_step"]["meanwhile"]
    assert [(m["key"], m["action"]) for m in meanwhile] == [
        ("s1", "step"),
        ("s2", "step"),
        ("notify", "submit"),
    ]


def test_decider_wording_for_a_decider_and_for_an_admin(pw: PW) -> None:
    bind(pw.session, pw.method, "hub", pw.hub)
    pw.cp("owner", "self-check", "decisions", {"outcome_key": "met"})
    assert pw.cp("owner", "gate", "submit", {"recommendation": "Go"}).status_code == 201
    member = pw.detail("hub_member")["next_step"]["waiting"]
    assert (member["caller_role"], member["can_record"]) == ("decider", True)
    admin = pw.detail("admin")["next_step"]["waiting"]
    assert (admin["caller_role"], admin["can_record"]) == ("admin", True)
    assert admin["on_behalf_default"] == "Innovation Hub"
    owner = pw.detail("owner")["next_step"]["waiting"]
    assert (owner["caller_role"], owner["can_record"]) == ("none", False)
    meanwhile = pw.detail()["next_step"]["meanwhile"]
    assert [(m["key"], m["action"]) for m in meanwhile] == [
        ("intake", "step"),
        ("plain", "step"),
        ("proposal", "step"),
        ("run", "step"),
    ]


def test_unlinked_team_is_a_flag_for_admins(pw: PW) -> None:
    gate = _checkpoints(pw.detail())["gate"]
    assert gate["deciders"][0]["admin_hint"] == "team_not_linked"
    assert gate["deciders"][0]["note"]
    bind(pw.session, pw.method, "hub", pw.hub)
    assert _checkpoints(pw.detail())["gate"]["deciders"][0]["admin_hint"] is None


def test_choice_fields_show_their_labels(pw: PW) -> None:
    pw.fields(division="dtt", tags=["a", "b"], budget=12)
    fields = {f["key"]: f for f in pw.detail()["fields"]}
    assert fields["division"]["display"] == "DTT"
    assert fields["division"]["example"] == "Pick yours"
    assert fields["tags"]["display"] == "Alpha tag, Beta tag"
    assert fields["budget"]["display"] == "12"
    assert fields["handover"]["display"] is None and fields["handover"]["filled"] is False
    pw.cp("owner", "self-check", "decisions", {"outcome_key": "met"})
    pw.cp("owner", "gate", "submit", {"recommendation": "Go"})
    attempt_id = _gate_attempt(pw).id
    snapshot = pw.call("admin", "GET", f"/attempts/{attempt_id}").json()["snapshot"]
    shown = {f["key"]: f["display"] for f in snapshot["fields"]}
    assert shown == {"division": "DTT", "budget": "12", "tags": "Alpha tag, Beta tag"}


def test_older_snapshots_get_labels_too(pw: PW) -> None:
    pw.fields(division="dtt")
    pw.cp("owner", "self-check", "decisions", {"outcome_key": "met"})
    pw.cp("owner", "gate", "submit", {"recommendation": "Go"})
    attempt = pw.session.exec(
        select(CheckpointAttempt).where(CheckpointAttempt.checkpoint_key == "gate")
    ).one()
    evidence = json.loads(attempt.evidence)
    for row in evidence["snapshot"]["fields"]:
        row.pop("display")
    attempt.evidence = json.dumps(evidence)
    pw.session.add(attempt)
    pw.session.commit()
    snapshot = pw.call("admin", "GET", f"/attempts/{attempt.id}").json()["snapshot"]
    assert snapshot["fields"][0]["display"] == "DTT"


def test_other_details_hold_the_fields_bound_to_no_step(pw: PW) -> None:
    phase = pw.detail()["current_phase"]
    assert phase["field_keys"] == ["division", "budget", "handover"]
    assert phase["other_fields"] == ["budget", "handover"]


def test_roles_carry_raci_and_filled_by_per_track(pw: PW, session: Session) -> None:
    roles = {r["key"]: r for r in pw.detail()["roles_available"]}
    assert roles["business-owner"]["raci"] == "A"
    assert roles["lead"]["raci"] == "R"
    assert roles["lead"]["filled_by"] == [
        {"track_key": "alpha", "track_label": "Alpha", "label": "Innovation team"}
    ]
    assert roles["business-owner"]["filled_by"] == []
    loose = svc.create_project(
        session, pw.users["owner"], svc.ProjectInput(title="No track", method_key=KEY)
    )
    roles = {
        r["key"]: r for r in project_detail(session, loose, pw.users["owner"])["roles_available"]
    }
    assert [f["track_key"] for f in roles["lead"]["filled_by"]] == ["alpha", "beta"]


def test_a_completed_project_returns_its_record(session: Session) -> None:
    publish_loop(session)
    enable_funnel(session)
    owner, _ = fast_user(session, UserRole.Writer, "Recorder")
    project = new_project(session, owner)
    defs = Definitions(session)
    assert project_detail(session, project, owner)["record"] is None
    svc.update_step(session, project, owner, defs, "s1", deliverables={"d1": "https://e.org/d"})
    pass_check(session, project, owner)
    cp.record_decision(session, project, owner, defs, "a-gate", cp.DecisionInput(outcome_key="go"))
    cp.advance(session, project, owner, defs)
    cp.record_decision(
        session, project, owner, defs, "c-gate", cp.DecisionInput(outcome_key="done")
    )
    record = project_detail(session, project, owner)["record"]
    assert record["status"] == "completed"
    assert record["end_state_label"] == "Completed"
    assert [d["checkpoint_key"] for d in record["decisions"]] == [
        "a-check",
        "a-gate",
        None,
        "c-gate",
    ]
    assert [d["outcome_label"] for d in record["decisions"]][-1] == "Done"
    assert record["deliverables"] == [
        {
            "phase_key": "start",
            "phase_label": "Start",
            "step_key": "s1",
            "step_label": "First step",
            "key": "d1",
            "label": "Plan",
            "kind": "link",
            "value": "https://e.org/d",
        }
    ]


def test_an_old_definition_keeps_its_view(session: Session) -> None:
    publish_loop(session)
    enable_funnel(session)
    owner, _ = fast_user(session, UserRole.Writer, "Keeper")
    project = new_project(session, owner)
    defs = Definitions(session)
    body = project_detail(session, project, owner)
    step = body["current_phase"]["steps"][0]
    assert {k: step[k] for k in ("key", "label", "fields", "done", "done_at", "done_by_name")} == {
        "key": "s1",
        "label": "First step",
        "fields": [],
        "done": False,
        "done_at": None,
        "done_by_name": None,
    }
    assert step["deliverable_values"] == {}
    assert {k: step["deliverables"][0][k] for k in ("key", "label", "kind")} == {
        "key": "d1",
        "label": "Plan",
        "kind": "link",
    }
    checks = {c["key"]: c for c in body["current_phase"]["checkpoints"]}
    assert checks["a-check"]["criteria"] == []
    assert checks["a-check"]["position"] == {"after_step": "s1"}
    assert [f["key"] for f in body["fields"]] == ["size", "note"]
    assert {k: body["fields"][0][k] for k in ("type", "missing", "help")} == {
        "type": "select",
        "missing": False,
        "help": "",
    }
    assert body["fields"][0]["example"] is None
    assert body["roles_available"] == [
        {"key": "sponsor", "label": "Sponsor", "description": "", "raci": "A", "filled_by": []}
    ]
    svc.update_step(session, project, owner, defs, "s1", done=True)
    step = project_detail(session, project, owner)["current_phase"]["steps"][0]
    assert step["done"] is True and step["done_by_name"] == "Keeper Tester"
    assert body["next_step"]["steps_total"] == 1
    assert body["next_step"]["checkpoint"]["key"] == "a-check"
