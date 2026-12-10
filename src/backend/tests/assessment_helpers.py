"""Shared helpers for the self-assessment and objection-window tests.

The ``sa`` method has one phase with an after-step self-assessment reviewed by
an architecture and a security team, an after-step objection window decided
by a board, and a phase-end self-assessment that passes by itself when safe.
Time for the objection clock comes from a :class:`Clock` patched into
``app.time_utils.now_utc``.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import time_utils
from app.models.method import Method
from app.models.person import Person
from app.models.project import Project
from app.models.team import Team
from app.models.user import User, UserRole
from app.services import methods as method_service
from app.services import projects as svc
from tests.decision_helpers import SECRET_EMAIL, bind, fast_user, headers, team_with
from tests.project_helpers import enable_funnel

SA = "sa"
MONDAY = datetime(2026, 12, 7, 9, 0, tzinfo=UTC)


def sa_definition(
    *,
    on_safe: str = "notify_wait",
    on_flagged: str = "decide",
    always_review: list[str] | None = None,
    setup_text: str = "Describe the set-up.",
    extra_question: bool = False,
    second_assessment: bool = False,
) -> dict[str, Any]:
    """Return the ``sa`` method definition.

    With ``second_assessment`` a checkpoint "sa-pilot" asks the same
    questionnaire as "sa-check" after the second step.
    """
    go = {"key": "go", "label": "Cleared", "effect": "advance", "allows_conditions": True}
    revise = {"key": "revise", "label": "Revise", "effect": "stay"}
    stop = {"key": "stop", "label": "Stop", "effect": "stop", "end_state": "stopped"}
    questions: list[dict[str, Any]] = [
        {
            "key": "new-tech",
            "text": "Does it introduce new technology?",
            "type": "yes_no",
            "safe": False,
            "guidance": "Tell the architecture team early.",
            "authority": "architecture",
        },
        {
            "key": "integrations",
            "text": "How many systems does it connect to?",
            "type": "number",
            "safe": {"min": 0, "max": 1},
            "authority": "architecture",
        },
        {
            "key": "hosting",
            "text": "Where does it run?",
            "type": "choice",
            "options": [
                {"key": "sandbox", "label": "Sandbox"},
                {"key": "cloud", "label": "Approved cloud"},
                {"key": "supplier", "label": "Supplier"},
            ],
            "safe": ["sandbox", "cloud"],
            "authority": "security",
        },
        {"key": "setup", "text": setup_text, "type": "text", "required": False},
    ]
    if extra_question:
        questions.append(
            {
                "key": "data",
                "text": "Does it use personal data?",
                "type": "yes_no",
                "safe": False,
                "authority": "security",
            }
        )
    pilot = [
        {
            "key": "sa-pilot",
            "label": "Pilot self-assessment",
            "position": {"after_step": "s2"},
            "form": {"questionnaires": ["arch-sec"]},
            "rule": "auto_if_safe",
            "required": False,
            "outcomes": [go, revise, stop],
        }
    ]
    definition = {
        "format": "nodus.method",
        "schema_version": 1,
        "meta": {"key": SA, "name": "Self-assessment test", "description": "Assessment tests"},
        "settings": {"identifier_prefix": "SAT", "review_period_days": 30},
        "authorities": [
            {"key": "architecture", "label": "Architecture team", "kind": "team"},
            {"key": "security", "label": "Security team", "kind": "team"},
            {"key": "board", "label": "Decision board", "kind": "team"},
        ],
        "questionnaires": [
            {
                "key": "arch-sec",
                "label": "Architecture and security",
                "questions": questions,
                "on_safe": on_safe,
                "on_flagged": on_flagged,
                "wait_days": 5,
                "always_review": always_review or [],
            },
            {
                "key": "quick",
                "label": "Quick check",
                "questions": [
                    {
                        "key": "data",
                        "text": "Personal data?",
                        "type": "yes_no",
                        "safe": False,
                        "authority": "security",
                    }
                ],
                "on_safe": "pass",
                "on_flagged": "objection_window",
                "wait_days": 2,
            },
        ],
        "phases": [
            {
                "key": "explore",
                "label": "Explore",
                "steps": [
                    {"key": "s1", "label": "Proposal"},
                    {"key": "s2", "label": "Build"},
                ],
                "checkpoints": [
                    {
                        "key": "sa-check",
                        "label": "Architecture and security self-assessment",
                        "position": {"after_step": "s1"},
                        "form": {"questionnaires": ["arch-sec"]},
                        "rule": "auto_if_safe",
                        "outcomes": [go, revise, stop],
                    },
                    {
                        "key": "notify",
                        "label": "Notify the board",
                        "position": {"after_step": "s2"},
                        "rule": "objection_window",
                        "authorities": ["board"],
                        "wait_days": 3,
                        "outcomes": [
                            {"key": "ok", "label": "No objection", "effect": "advance"},
                            {"key": "object", "label": "Objection", "effect": "stay"},
                        ],
                    },
                    {
                        "key": "gate",
                        "label": "Exit check",
                        "position": "phase_end",
                        "form": {"questionnaires": ["quick"]},
                        "rule": "auto_if_safe",
                        "outcomes": [
                            {"key": "go", "label": "Go", "effect": "advance"},
                            {"key": "back", "label": "Not yet", "effect": "stay"},
                        ],
                    },
                ],
            },
            {
                "key": "next",
                "label": "Next",
                "steps": [{"key": "n1", "label": "Close"}],
                "checkpoints": [
                    {
                        "key": "close",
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
    if second_assessment:
        definition["phases"][0]["checkpoints"].extend(pilot)
    return definition


def publish_sa(session: Session, **options: Any) -> Method:
    """Publish (a new version of) the ``sa`` method."""
    method_service.import_definition(
        session, method_service.parse_document(sa_definition(**options)), publish=True
    )
    enable_funnel(session)
    return method_service.get_method(session, SA)


class Clock:
    """A settable clock patched into ``app.time_utils.now_utc``."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, start: datetime = MONDAY) -> None:
        self.now = start
        monkeypatch.setattr(time_utils, "now_utc", lambda: self.now)

    def advance(self, days: float = 0, hours: float = 0) -> None:
        """Move the clock forward."""
        self.now = self.now + timedelta(days=days, hours=hours)


ROLES = {
    "owner": UserRole.Writer,
    "editor": UserRole.Reader,
    "arch_member": UserRole.Reader,
    "arch_editor": UserRole.Reader,
    "sec_member": UserRole.Reader,
    "board_member": UserRole.Reader,
    "outsider": UserRole.Reader,
    "admin": UserRole.Admin,
}


@dataclass
class SW:
    """An ``sa`` project with architecture, security and board teams."""

    session: Session
    client: TestClient
    method: Method
    project: Project
    users: dict[str, User]
    tokens: dict[str, str]
    teams: dict[str, Team]
    clock: Clock

    def call(self, who: str, method: str, path: str, body: Any = None) -> Any:
        return self.client.request(
            method, "/api/funnel" + path, json=body, headers=headers(self.tokens[who])
        )

    def cp(self, key: str, action: str = "") -> str:
        return f"/projects/{self.project.identifier}/checkpoints/{key}" + action

    def save(
        self,
        answers: dict[str, Any],
        key: str = "sa-check",
        who: str = "editor",
        qnr: str = "arch-sec",
        notes: dict[str, Any] | None = None,
    ) -> Any:
        body: dict[str, Any] = {"answers": {qnr: answers}}
        if notes is not None:
            body["notes"] = {qnr: notes}
        return self.call(who, "PUT", self.cp(key, "/assessment"), body)

    def submit(self, key: str = "sa-check", who: str = "editor", **body: Any) -> Any:
        return self.call(who, "POST", self.cp(key, "/assessment/submit"), body)

    def fill(self, answers: dict[str, Any], key: str = "sa-check", qnr: str = "arch-sec") -> Any:
        saved = self.save(answers, key=key, qnr=qnr)
        assert saved.status_code == 200, saved.text
        response = self.submit(key)
        assert response.status_code == 201, response.text
        return response.json()

    def review(self, who: str, attempt_id: Any, result: str, **body: Any) -> Any:
        return self.call(who, "POST", f"/attempts/{attempt_id}/reviews", {"result": result} | body)

    def detail(self, who: str = "editor") -> dict[str, Any]:
        response = self.call(who, "GET", f"/projects/{self.project.identifier}")
        assert response.status_code == 200, response.text
        return response.json()

    def checkpoint(self, key: str, who: str = "editor") -> dict[str, Any]:
        detail = self.detail(who)
        return next(c for c in detail["current_phase"]["checkpoints"] if c["key"] == key)

    def attempt(self, attempt_id: Any, who: str = "editor") -> dict[str, Any]:
        response = self.call(who, "GET", f"/attempts/{attempt_id}")
        assert response.status_code == 200, response.text
        return response.json()

    def refresh(self) -> Project:
        self.session.refresh(self.project)
        return self.project


SAFE = {"new-tech": False, "integrations": 1, "hosting": "sandbox"}


def pass_after_step_checks(w: SW) -> None:
    """Record the two required after-step checkpoints, so the Exit check may move the project on.

    An admin records them as decisions taken elsewhere; the clock does not move.
    """
    from app.services import project_checkpoints as cp

    for key, outcome in (("sa-check", "go"), ("notify", "ok")):
        cp.record_decision(
            w.session,
            w.project,
            w.users["admin"],
            svc.Definitions(w.session),
            key,
            cp.DecisionInput(outcome_key=outcome, on_behalf="Test set-up"),
        )


def sa_world(
    session: Session, client: TestClient, monkeypatch: pytest.MonkeyPatch, **options: Any
) -> SW:
    """Publish the method, create the teams and a project with an owner and two editors."""
    clock = Clock(monkeypatch)
    method = publish_sa(session, **options)
    users: dict[str, User] = {}
    tokens: dict[str, str] = {}
    for name, role in ROLES.items():
        users[name], tokens[name] = fast_user(session, role, name.replace("_", "").title())
    teams = {
        "architecture": team_with(
            session, "Architecture", [users["arch_member"], users["arch_editor"]]
        ),
        "security": team_with(session, "Security", [users["sec_member"]]),
        "board": team_with(session, "Board", [users["board_member"]]),
    }
    for key, team in teams.items():
        bind(session, method, key, team)
    person = Person(full_name="Bea Owner", email=SECRET_EMAIL, company="Org")
    session.add(person)
    session.commit()
    owner = users["owner"]
    project = svc.create_project(
        session,
        owner,
        svc.ProjectInput(title="Edge sensors", method_key=SA, business_owner_person_id=person.id),
    )
    svc.add_editor(session, project, owner, users["editor"].id)
    svc.add_editor(session, project, owner, users["arch_editor"].id)
    return SW(session, client, method, project, users, tokens, teams, clock)
