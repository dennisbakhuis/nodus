"""Shared helpers for the proposal and authority-decision tests.

The ``deck`` method has two tracks, an intake whose rules reach every result
kind, and checkpoints decided by a team, by two teams together, and by a
project role. Its Self-check is optional, so the Board gate can be submitted
straight away; the order of checkpoints is tested in ``test_checkpoint_order``.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlmodel import Session

from app.auth import generate_token, hash_token
from app.models.auth_session import AuthSession
from app.models.method import Method
from app.models.person import Person
from app.models.project import Project
from app.models.team import Team
from app.models.user import User, UserRole
from app.services import methods as method_service
from app.services import projects as svc
from app.services import teams as team_service
from app.services.projects import Definitions
from app.time_utils import now_utc
from tests.project_helpers import enable_funnel, publish_loop

DECK = "deck"
SECRET_EMAIL = "secret.mail@example.org"


def deck_definition(*, allow_editor_approval: bool = False) -> dict[str, Any]:
    """Return the deck method definition."""
    go = {"key": "go", "label": "Go", "effect": "advance", "allows_conditions": True}
    hold = {"key": "hold", "label": "Hold", "effect": "hold"}
    back = {"key": "back", "label": "Back", "effect": "return", "target_phase": "start"}
    stop = {"key": "stop", "label": "Stop", "effect": "stop", "end_state": "stopped"}
    return {
        "format": "nodus.method",
        "schema_version": 1,
        "meta": {"key": DECK, "name": "Deck", "description": "Decision test method"},
        "settings": {
            "identifier_prefix": "DCK",
            "review_period_days": 30,
            "allow_editor_approval": allow_editor_approval,
        },
        "tracks": [{"key": "alpha", "label": "Alpha"}, {"key": "beta", "label": "Beta"}],
        "roles": [
            {"key": "business-owner", "label": "Business owner"},
            {"key": "sponsor", "label": "Sponsor"},
        ],
        "authorities": [
            {"key": "board", "label": "Decision board", "kind": "team"},
            {"key": "security", "label": "Security team", "kind": "team"},
            {
                "key": "owner",
                "label": "Business owner",
                "kind": "role",
                "role_key": "business-owner",
            },
        ],
        "fields": [{"key": "budget", "label": "Budget", "type": "number"}],
        "phases": [
            {
                "key": "start",
                "label": "Start",
                "steps": [
                    {
                        "key": "s1",
                        "label": "Write plan",
                        "deliverables": [{"key": "plan", "label": "Plan", "kind": "link"}],
                    }
                ],
                "checkpoints": [
                    {
                        "key": "self",
                        "label": "Self-check",
                        "position": {"after_step": "s1"},
                        "rule": "team_records",
                        "required": False,
                        "outcomes": [{"key": "ok", "label": "OK", "effect": "advance"}],
                    },
                    {
                        "key": "board-gate",
                        "label": "Board gate",
                        "rule": "authority_decides",
                        "authorities": ["board"],
                        "outcomes": [go, hold, stop],
                    },
                ],
            },
            {
                "key": "middle",
                "label": "Middle",
                "steps": [{"key": "m1", "label": "Build"}],
                "checkpoints": [
                    {
                        "key": "dual-gate",
                        "label": "Dual gate",
                        "rule": "authority_decides",
                        "authorities": ["board", "security"],
                        "outcomes": [go, hold, back, stop],
                    }
                ],
            },
            {
                "key": "owned",
                "label": "Owned",
                "steps": [{"key": "o1", "label": "Prepare"}],
                "checkpoints": [
                    {
                        "key": "owner-gate",
                        "label": "Owner gate",
                        "rule": "authority_decides",
                        "authorities": ["owner"],
                        "outcomes": [go, stop],
                    }
                ],
            },
            {
                "key": "end",
                "label": "End",
                "steps": [{"key": "e1", "label": "Close"}],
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
        "intake": {
            "questions": [
                {"key": "new", "text": "Is it new?"},
                {"key": "tech", "text": "Is the technology new?"},
                {"key": "case", "text": "Is there a use case?"},
            ],
            "rules": [
                {
                    "key": "not-new",
                    "label": "Not new",
                    "conditions": [{"question": "new", "answer": False}],
                    "result": "improve",
                },
                {
                    "key": "both",
                    "label": "Both",
                    "conditions": [
                        {"question": "tech", "answer": True},
                        {"question": "case", "answer": True},
                    ],
                    "result": "pair",
                },
                {
                    "key": "tech-only",
                    "label": "Technology",
                    "conditions": [{"question": "tech", "answer": True}],
                    "result": "alpha",
                },
                {
                    "key": "case-only",
                    "label": "Use case",
                    "conditions": [{"question": "case", "answer": True}],
                    "result": "elsewhere",
                },
                {"key": "rest", "label": "Otherwise", "result": "go-on"},
            ],
            "results": [
                {
                    "key": "improve",
                    "label": "Improvement",
                    "kind": "stop",
                    "advice": "Use the regular process.",
                },
                {
                    "key": "pair",
                    "label": "Two projects",
                    "kind": "paired",
                    "tracks": ["alpha", "beta"],
                },
                {"key": "alpha", "label": "Alpha track", "kind": "track", "track": "alpha"},
                {"key": "elsewhere", "label": "Other method", "kind": "method", "method": "loop"},
                {"key": "go-on", "label": "Beta track", "kind": "track", "track": "beta"},
            ],
        },
    }


def publish_deck(session: Session, *, allow_editor_approval: bool = False) -> Method:
    """Publish the loop method (target of an intake result) and the deck method."""
    if method_service.find_method(session, "loop") is None:
        publish_loop(session)
    method_service.import_definition(
        session,
        method_service.parse_document(deck_definition(allow_editor_approval=allow_editor_approval)),
        publish=True,
    )
    method = method_service.get_method(session, DECK)
    enable_funnel(session)
    return method


def fast_user(session: Session, role: UserRole, first_name: str) -> tuple[User, str]:
    """Create an account and a session token without hashing a password."""
    user = User(
        username=f"{first_name.lower()}-{role.value}",
        first_name=first_name,
        last_name="Tester",
        role=role.value,
        password_hash="x",
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    token = generate_token()
    session.add(
        AuthSession(
            token_hash=hash_token(token),
            user_id=user.id,
            expires_at=now_utc() + timedelta(days=1),
        )
    )
    session.commit()
    return user, token


def team_with(session: Session, name: str, members: list[User]) -> Team:
    """Create a team with the given members."""
    team = team_service.create_team(session, name)
    return team_service.set_team_members(session, team, [m.id for m in members])


def bind(session: Session, method: Method, authority_key: str, team: Team | None) -> None:
    """Bind (or unbind with None) a team authority of a method."""
    method_service.set_bindings(session, method, [(authority_key, team.id if team else None)])


def headers(token: str) -> dict[str, str]:
    """Return an Authorization header."""
    return {"Authorization": f"Bearer {token}"}


ROLES = {
    "owner": UserRole.Writer,
    "editor": UserRole.Reader,
    "board_member": UserRole.Reader,
    "board_member2": UserRole.Reader,
    "board_editor": UserRole.Reader,
    "security_member": UserRole.Reader,
    "bo_user": UserRole.Reader,
    "writer": UserRole.Writer,
    "outsider": UserRole.Reader,
    "admin": UserRole.Admin,
}


@dataclass
class DW:
    """A deck project with a board, a security team and a linked business owner."""

    session: Session
    client: TestClient
    method: Method
    project: Project
    users: dict[str, User]
    tokens: dict[str, str]
    board: Team
    security: Team
    person: Person

    def call(self, who: str, method: str, path: str, body: Any = None) -> Any:
        return self.client.request(
            method, "/api/funnel" + path, json=body, headers=headers(self.tokens[who])
        )

    def cp(self, who: str, key: str, action: str, body: Any = None) -> Any:
        return self.call(
            who, "POST", f"/projects/{self.project.identifier}/checkpoints/{key}/{action}", body
        )

    def submit(self, key: str = "board-gate", who: str = "editor", **extra: Any) -> Any:
        body = {
            "recommendation": "Go ahead",
            "evidence": [{"label": "Plan", "url": "https://example.org/plan"}],
        }
        return self.cp(who, key, "submit", body | extra)

    def decide(self, who: str, outcome: str = "go", key: str = "board-gate", **extra: Any) -> Any:
        return self.cp(who, key, "decisions", {"outcome_key": outcome} | extra)

    def detail(self, who: str = "editor", project: Project | None = None) -> dict[str, Any]:
        identifier = (project or self.project).identifier
        return self.call(who, "GET", f"/projects/{identifier}").json()

    def refresh(self) -> Project:
        self.session.refresh(self.project)
        return self.project

    def to_phase(self, phase: str) -> None:
        svc.correct_phase(
            self.session,
            self.project,
            self.users["admin"],
            Definitions(self.session),
            phase_key=phase,
            reason="Test setup",
        )


def decision_world(session: Session, client: TestClient, *, allow: bool = False) -> DW:
    method = publish_deck(session, allow_editor_approval=allow)
    users: dict[str, User] = {}
    tokens: dict[str, str] = {}
    for name, role in ROLES.items():
        users[name], tokens[name] = fast_user(session, role, name.replace("_", "").title())
    board = team_with(
        session,
        "Decision board",
        [users["board_member"], users["board_member2"], users["board_editor"]],
    )
    security = team_with(session, "Security", [users["security_member"]])
    bind(session, method, "board", board)
    bind(session, method, "security", security)
    person = Person(
        full_name="Bea Owner", email=SECRET_EMAIL, company="Org", user_id=users["bo_user"].id
    )
    session.add(person)
    session.commit()
    owner = users["owner"]
    project = svc.create_project(
        session,
        owner,
        svc.ProjectInput(
            title="Grid sensors",
            method_key="deck",
            track_key="alpha",
            business_owner_person_id=person.id,
        ),
    )
    svc.add_editor(session, project, owner, users["editor"].id)
    svc.add_editor(session, project, owner, users["board_editor"].id)
    return DW(session, client, method, project, users, tokens, board, security, person)
