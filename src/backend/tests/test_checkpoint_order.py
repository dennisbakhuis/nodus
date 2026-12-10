"""Order of checkpoints in a phase: the phase end waits for every required earlier checkpoint.

The ``order`` method mirrors the TenneT demonstration and gate phases: a required
mid-phase authority checkpoint, an optional one, a path-specific and a
track-specific one, and phase-end checkpoints recorded by the team, decided by
an authority, and passed by an objection window.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.project import AttemptStatus, CheckpointAttempt, Project
from app.models.user import User, UserRole
from app.services import methods as method_service
from app.services import projects as svc
from app.services.projects import Definitions
from app.time_utils import now_utc
from tests.decision_helpers import bind, fast_user, headers, team_with
from tests.project_helpers import enable_funnel

ORDER = "order"
GO = {"key": "go", "label": "Go", "effect": "advance"}
HOLD = {"key": "hold", "label": "Hold", "effect": "hold"}
STOP = {"key": "stop", "label": "Stop", "effect": "stop", "end_state": "stopped"}
OK = {"key": "ok", "label": "OK", "effect": "advance"}
PLAN_BLOCKED = "Pilot completed cannot go ahead yet: Pilot Plan approval has not passed"
GATE_BLOCKED = "The Gate cannot go ahead yet: EA and SRC review has not passed"


def order_definition() -> dict[str, Any]:
    """Return the ``order`` method definition."""
    return {
        "format": "nodus.method",
        "schema_version": 1,
        "meta": {"key": ORDER, "name": "Order", "description": "Checkpoint order"},
        "settings": {"identifier_prefix": "ORD"},
        "tracks": [{"key": "alpha", "label": "Alpha"}, {"key": "beta", "label": "Beta"}],
        "path_groups": [
            {
                "key": "way",
                "label": "Way",
                "paths": [{"key": "build", "label": "Build"}, {"key": "buy", "label": "Buy"}],
            }
        ],
        "authorities": [
            {"key": "hub", "label": "Innovation Hub", "kind": "team"},
            {"key": "board", "label": "Board", "kind": "team"},
            {"key": "ea", "label": "EA and SRC", "kind": "team"},
        ],
        "phases": [
            {
                "key": "demo",
                "label": "Demonstration",
                "steps": [
                    {"key": "define-test-plan", "label": "Define the test plan"},
                    {"key": "run-pilot", "label": "Run the pilot"},
                ],
                "checkpoints": [
                    {
                        "key": "plan-approval",
                        "label": "Pilot Plan approval",
                        "position": {"after_step": "define-test-plan"},
                        "rule": "authority_decides",
                        "authorities": ["hub"],
                        "outcomes": [
                            GO,
                            {
                                "key": "go-build",
                                "label": "Go: build",
                                "effect": "advance",
                                "sets_path": "build",
                            },
                            HOLD,
                            STOP,
                        ],
                    },
                    {
                        "key": "poc-hub",
                        "label": "Hub approval of the PoC proposal",
                        "position": {"after_step": "define-test-plan"},
                        "rule": "authority_decides",
                        "authorities": ["hub"],
                        "required": False,
                        "outcomes": [GO, HOLD],
                    },
                    {
                        "key": "build-check",
                        "label": "Build check",
                        "position": {"after_step": "run-pilot"},
                        "rule": "team_records",
                        "paths": ["build"],
                        "outcomes": [OK],
                    },
                    {
                        "key": "beta-check",
                        "label": "Beta check",
                        "position": {"after_step": "run-pilot"},
                        "rule": "team_records",
                        "tracks": ["beta"],
                        "outcomes": [OK],
                    },
                    {
                        "key": "pilot-completed",
                        "label": "Pilot completed",
                        "rule": "team_records",
                        "outcomes": [GO, HOLD, STOP],
                    },
                ],
            },
            {
                "key": "gate-phase",
                "label": "Scale-up",
                "steps": [{"key": "approach", "label": "Write the scale-up approach"}],
                "checkpoints": [
                    {
                        "key": "ea-review",
                        "label": "EA and SRC review",
                        "position": {"after_step": "approach"},
                        "rule": "objection_window",
                        "authorities": ["ea"],
                        "wait_days": 2,
                        "outcomes": [OK, {"key": "object", "label": "Object", "effect": "stay"}],
                    },
                    {
                        "key": "the-gate",
                        "label": "The Gate",
                        "rule": "authority_decides",
                        "authorities": ["board"],
                        "outcomes": [GO, HOLD, STOP],
                    },
                ],
            },
            {
                "key": "notice",
                "label": "Notice",
                "steps": [{"key": "prepare", "label": "Prepare"}],
                "checkpoints": [
                    {
                        "key": "prep",
                        "label": "Preparation check",
                        "position": {"after_step": "prepare"},
                        "rule": "team_records",
                        "outcomes": [OK, {"key": "revise", "label": "Revise", "effect": "stay"}],
                    },
                    {
                        "key": "closing-window",
                        "label": "Closing notice",
                        "rule": "objection_window",
                        "authorities": ["board"],
                        "wait_days": 2,
                        "outcomes": [GO, {"key": "object", "label": "Object", "effect": "stay"}],
                    },
                ],
            },
            {
                "key": "final",
                "label": "Final",
                "steps": [{"key": "close", "label": "Close"}],
                "checkpoints": [
                    {
                        "key": "closure",
                        "label": "Closure",
                        "rule": "team_records",
                        "outcomes": [
                            {
                                "key": "done",
                                "label": "Done",
                                "effect": "complete",
                                "end_state": "completed",
                            }
                        ],
                    }
                ],
            },
        ],
        "end_states": [
            {"key": "completed", "label": "Completed", "kind": "completed"},
            {"key": "stopped", "label": "Stopped", "kind": "stopped"},
        ],
    }


@dataclass
class OW:
    """An ``order`` project with a hub, a board and an EA team."""

    session: Session
    client: TestClient
    project: Project
    users: dict[str, User]
    tokens: dict[str, str]

    def call(self, who: str, method: str, path: str, body: Any = None) -> Any:
        return self.client.request(
            method, "/api/funnel" + path, json=body, headers=headers(self.tokens[who])
        )

    def cp(self, who: str, key: str, action: str, body: Any = None) -> Any:
        return self.call(
            who, "POST", f"/projects/{self.project.identifier}/checkpoints/{key}/{action}", body
        )

    def submit(self, key: str, who: str = "editor") -> Any:
        return self.cp(who, key, "submit", {"recommendation": "Please decide"})

    def decide(self, who: str, key: str, outcome: str, **extra: Any) -> Any:
        return self.cp(who, key, "decisions", {"outcome_key": outcome} | extra)

    def detail(self, who: str = "editor") -> dict[str, Any]:
        response = self.call(who, "GET", f"/projects/{self.project.identifier}")
        assert response.status_code == 200, response.text
        return response.json()

    def checkpoint(self, key: str, who: str = "editor") -> dict[str, Any]:
        detail = self.detail(who)
        return next(c for c in detail["current_phase"]["checkpoints"] if c["key"] == key)

    def to_phase(self, phase: str) -> None:
        svc.correct_phase(
            self.session,
            self.project,
            self.users["admin"],
            Definitions(self.session),
            phase_key=phase,
            reason="Test set-up",
        )

    def refresh(self) -> Project:
        self.session.refresh(self.project)
        return self.project

    def attempts(self, key: str) -> list[CheckpointAttempt]:
        return list(
            self.session.exec(
                select(CheckpointAttempt)
                .where(CheckpointAttempt.project_id == self.project.id)
                .where(CheckpointAttempt.checkpoint_key == key)
                .execution_options(populate_existing=True)
            ).all()
        )


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def ow(session: Session, anon_client: TestClient) -> OW:
    method_service.import_definition(
        session, method_service.parse_document(order_definition()), publish=True
    )
    method = method_service.get_method(session, ORDER)
    enable_funnel(session)
    users: dict[str, User] = {}
    tokens: dict[str, str] = {}
    roles = {
        "owner": UserRole.Writer,
        "editor": UserRole.Reader,
        "hub_member": UserRole.Reader,
        "board_member": UserRole.Reader,
        "ea_member": UserRole.Reader,
        "admin": UserRole.Admin,
    }
    for name, role in roles.items():
        users[name], tokens[name] = fast_user(session, role, name.replace("_", "").title())
    for key, member in (("hub", "hub_member"), ("board", "board_member"), ("ea", "ea_member")):
        bind(session, method, key, team_with(session, key.title(), [users[member]]))
    owner = users["owner"]
    project = svc.create_project(
        session, owner, svc.ProjectInput(title="Pilot", method_key=ORDER, track_key="alpha")
    )
    svc.add_editor(session, project, owner, users["editor"].id)
    return OW(session, anon_client, project, users, tokens)


def _pass_plan(ow: OW) -> None:
    assert ow.submit("plan-approval").status_code == 201
    assert ow.decide("hub_member", "plan-approval", "go").status_code == 201


def test_forward_outcome_is_refused_while_a_required_checkpoint_was_never_started(
    ow: OW,
) -> None:
    response = ow.decide("editor", "pilot-completed", "go")

    assert response.status_code == 409
    assert response.json()["detail"] == PLAN_BLOCKED
    assert ow.refresh().phase_key == "demo"


def test_forward_outcome_is_refused_while_the_required_checkpoint_is_open(ow: OW) -> None:
    assert ow.submit("plan-approval").status_code == 201

    response = ow.decide("editor", "pilot-completed", "go")

    assert response.status_code == 409
    assert response.json()["detail"] == PLAN_BLOCKED
    assert ow.refresh().phase_key == "demo"
    assert [a.status for a in ow.attempts("plan-approval")] == [AttemptStatus.Open.value]


def test_forward_outcome_is_refused_while_the_required_checkpoint_did_not_pass(ow: OW) -> None:
    assert ow.submit("plan-approval").status_code == 201
    held = ow.decide("hub_member", "plan-approval", "hold", rationale="Plan is thin")
    assert held.status_code == 201
    assert ow.checkpoint("plan-approval")["state"] == "not_passed"

    response = ow.decide("editor", "pilot-completed", "go")

    assert response.status_code == 409
    assert response.json()["detail"] == PLAN_BLOCKED


def test_forward_outcome_goes_ahead_once_the_required_checkpoint_passed(ow: OW) -> None:
    _pass_plan(ow)
    assert ow.submit("poc-hub").status_code == 201
    assert ow.checkpoint("pilot-completed")["blocked_by"] == []

    response = ow.decide("editor", "pilot-completed", "go")

    assert response.status_code == 201, response.text
    assert ow.refresh().phase_key == "gate-phase"
    optional = ow.attempts("poc-hub")
    assert [a.status for a in optional] == [AttemptStatus.Withdrawn.value]


def test_hold_and_stop_stay_allowed_while_blocked(ow: OW) -> None:
    held = ow.decide("editor", "pilot-completed", "hold", rationale="Waiting for the plan")
    assert held.status_code == 201, held.text
    assert ow.refresh().status == "on_hold"

    stopped = ow.decide(
        "editor",
        "pilot-completed",
        "stop",
        rationale="No pilot site",
        stop_reason="No pilot site",
        lesson_learned="Book a site first",
    )
    assert stopped.status_code == 201, stopped.text
    assert ow.refresh().status == "stopped"


def test_an_admin_record_taken_elsewhere_cannot_move_on_while_blocked(ow: OW) -> None:
    refused = ow.decide("admin", "pilot-completed", "go")
    assert refused.status_code == 409
    assert refused.json()["detail"] == PLAN_BLOCKED

    ow.to_phase("gate-phase")
    behalf = ow.decide("admin", "the-gate", "go", on_behalf="Board, 4 Dec")
    assert behalf.status_code == 409
    assert behalf.json()["detail"] == GATE_BLOCKED
    held = ow.decide("admin", "the-gate", "hold", on_behalf="Board, 4 Dec", rationale="Wait")
    assert held.status_code == 201, held.text
    assert (ow.refresh().phase_key, ow.project.status) == ("gate-phase", "on_hold")


def test_submitting_a_phase_end_authority_checkpoint_is_refused_while_blocked(ow: OW) -> None:
    ow.to_phase("gate-phase")
    gate = ow.checkpoint("the-gate")
    assert gate["blocked_by"] == [{"key": "ea-review", "label": "EA and SRC review"}]
    assert gate["can_submit"] is False

    refused = ow.submit("the-gate")
    assert refused.status_code == 409
    assert refused.json()["detail"] == GATE_BLOCKED
    assert ow.attempts("the-gate") == []

    assert ow.submit("ea-review").status_code == 201
    window = ow.attempts("ea-review")[0]
    window.due_at = now_utc() - timedelta(minutes=1)
    ow.session.add(window)
    ow.session.commit()
    assert ow.checkpoint("ea-review")["passed"] is True

    gate = ow.checkpoint("the-gate")
    assert (gate["blocked_by"], gate["can_submit"]) == ([], True)
    assert ow.submit("the-gate").status_code == 201
    assert ow.decide("board_member", "the-gate", "go").status_code == 201
    assert ow.refresh().phase_key == "notice"


def test_a_decider_on_an_open_submission_cannot_move_on_once_it_is_blocked(ow: OW) -> None:
    ow.to_phase("gate-phase")
    review = ow.decide("admin", "ea-review", "ok", on_behalf="EA, 3 Dec")
    assert review.status_code == 201
    assert ow.submit("the-gate").status_code == 201
    reverted = ow.decide(
        "admin",
        "ea-review",
        "object",
        on_behalf="EA, 4 Dec",
        rationale="Recorded too early",
        supersedes_id=review.json()["decisions"][0]["id"],
    )
    assert reverted.status_code == 201, reverted.text

    for who, extra in (("board_member", {}), ("admin", {"on_behalf": "Board, 5 Dec"})):
        refused = ow.decide(who, "the-gate", "go", **extra)
        assert refused.status_code == 409, who
        assert refused.json()["detail"] == GATE_BLOCKED
    assert ow.refresh().phase_key == "gate-phase"
    held = ow.decide("board_member", "the-gate", "hold", rationale="Wait for EA")
    assert held.status_code == 201, held.text
    assert ow.refresh().status == "on_hold"


def test_admin_set_phase_stays_the_escape_hatch(ow: OW) -> None:
    assert ow.submit("plan-approval").status_code == 201

    ow.to_phase("gate-phase")

    assert ow.refresh().phase_key == "gate-phase"
    assert [a.status for a in ow.attempts("plan-approval")] == [AttemptStatus.Withdrawn.value]


def test_checkpoints_that_do_not_apply_do_not_block(ow: OW) -> None:
    keys = [c["key"] for c in ow.detail()["current_phase"]["checkpoints"]]
    assert "build-check" not in keys and "beta-check" not in keys
    assert ow.checkpoint("pilot-completed")["blocked_by"] == [
        {"key": "plan-approval", "label": "Pilot Plan approval"}
    ]

    assert ow.submit("plan-approval").status_code == 201
    assert ow.decide("hub_member", "plan-approval", "go-build").status_code == 201
    assert ow.checkpoint("pilot-completed")["blocked_by"] == [
        {"key": "build-check", "label": "Build check"}
    ]
    refused = ow.decide("editor", "pilot-completed", "go")
    assert refused.status_code == 409
    assert refused.json()["detail"] == (
        "Pilot completed cannot go ahead yet: Build check has not passed"
    )
    assert ow.decide("editor", "build-check", "ok").status_code == 201
    assert ow.decide("editor", "pilot-completed", "go").status_code == 201
    assert ow.refresh().phase_key == "gate-phase"


def test_view_lists_blockers_only_on_the_phase_end_and_skips_optional_next(ow: OW) -> None:
    detail = ow.detail()
    by_key = {c["key"]: c for c in detail["current_phase"]["checkpoints"]}
    assert by_key["plan-approval"]["blocked_by"] == []
    assert by_key["poc-hub"]["blocked_by"] == []
    assert by_key["pilot-completed"]["blocked_by"] == [
        {"key": "plan-approval", "label": "Pilot Plan approval"}
    ]
    assert by_key["pilot-completed"]["can_decide"] is True
    assert detail["next_checkpoint"]["key"] == "plan-approval"

    _pass_plan(ow)
    detail = ow.detail()
    assert detail["next_checkpoint"]["key"] == "pilot-completed"
    assert detail["next_step"]["checkpoint"]["key"] == "pilot-completed"
    row = ow.call("editor", "GET", "/projects").json()["items"][0]
    assert row["next_step"]["checkpoint"]["key"] == "pilot-completed"


def test_an_expired_window_at_the_phase_end_waits_for_its_blocker(ow: OW) -> None:
    ow.to_phase("notice")
    check = ow.decide("editor", "prep", "ok")
    assert check.status_code == 201
    assert ow.submit("closing-window").status_code == 201
    reverted = ow.decide(
        "editor", "prep", "revise", supersedes_id=check.json()["decisions"][0]["id"]
    )
    assert reverted.status_code == 201, reverted.text
    window = ow.attempts("closing-window")[0]
    window.due_at = now_utc() - timedelta(days=1)
    ow.session.add(window)
    ow.session.commit()

    closing = ow.checkpoint("closing-window")
    assert closing["state"] == "open"
    assert closing["blocked_by"] == [{"key": "prep", "label": "Preparation check"}]
    assert ow.refresh().phase_key == "notice"

    assert ow.decide("editor", "prep", "ok").status_code == 201
    assert ow.detail()["phase_key"] == "final"
    decided = ow.attempts("closing-window")[0]
    assert (decided.status, decided.effect) == (AttemptStatus.Decided.value, "advance")


def test_the_bundled_method_runs_end_to_end_in_checkpoint_order(
    session: Session, make_user: Any
) -> None:
    from app.services import project_checkpoints as cp

    method_service.seed_bundled_method(session)
    enable_funnel(session)
    writer = make_user(role=UserRole.Writer)[0]
    admin = make_user(role=UserRole.Admin)[0]
    project = svc.create_project(
        session, writer, svc.ProjectInput(title="Bundled", method_key="five-phase-funnel")
    )

    def record(key: str, outcome: str) -> None:
        actor = writer if key in ("poc-self-check", "demonstration-complete") else admin
        behalf = None if actor is writer else "Recorded in the test"
        cp.record_decision(
            session,
            project,
            actor,
            Definitions(session),
            key,
            cp.DecisionInput(outcome_key=outcome, on_behalf=behalf),
        )

    record("ideation-decision", "go")
    with pytest.raises(svc.ProjectConflictError) as refused:
        record("exploration-decision", "go-build")
    assert str(refused.value) == (
        "Exploration decision cannot go ahead yet: Proof-of-concept self-check and "
        "Architecture and security self-assessment have not passed"
    )
    record("poc-self-check", "go")
    record("architecture-security-check", "go")
    record("exploration-decision", "go-build")
    with pytest.raises(svc.ProjectConflictError, match="Pilot plan approval has not passed"):
        record("demonstration-complete", "go")
    record("pilot-plan-approval", "go")
    record("demonstration-complete", "go")
    record("evaluation-decision", "go")
    with pytest.raises(svc.ProjectConflictError, match="Portfolio board approval has not"):
        record("project-closure", "complete")
    record("portfolio-approval", "go")
    record("project-closure", "complete")

    session.refresh(project)
    assert (project.phase_key, project.status) == ("implementation", "completed")
