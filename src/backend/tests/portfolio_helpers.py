"""Shared set-up for the portfolio tests: priorities, overview, similar items and pairing."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from fastapi.testclient import TestClient
from sqlmodel import Session

from app.models.project import Project
from app.models.user import User, UserRole
from app.services import projects as svc
from tests.decision_helpers import fast_user, headers
from tests.project_helpers import enable_funnel, new_project, publish_loop

ROLES = {
    "admin": UserRole.Admin,
    "writer": UserRole.Writer,
    "other_writer": UserRole.Writer,
    "editor": UserRole.Reader,
    "reader": UserRole.Reader,
    "public": UserRole.PublicReader,
}


@dataclass
class PW:
    """A loop project owned by a writer, with a reader as editor, and a token per role."""

    session: Session
    client: TestClient
    project: Project
    users: dict[str, User]
    tokens: dict[str, str]

    def call(self, who: str | None, method: str, path: str, body: Any = None) -> Any:
        return self.client.request(
            method,
            "/api/funnel" + path,
            json=body,
            headers=headers(self.tokens[who]) if who else {},
        )

    def detail(self, who: str = "writer", project: Project | None = None) -> dict[str, Any]:
        identifier = (project or self.project).identifier
        response = self.call(who, "GET", f"/projects/{identifier}")
        assert response.status_code == 200, response.text
        return response.json()


def portfolio_world(session: Session, client: TestClient) -> PW:
    """Publish the loop method, switch the funnel on and create the users and a project."""
    publish_loop(session)
    enable_funnel(session)
    users: dict[str, User] = {}
    tokens: dict[str, str] = {}
    for name, role in ROLES.items():
        users[name], tokens[name] = fast_user(session, role, name.replace("_", "").title())
    project = new_project(
        session, users["writer"], title="Grid sensor pilot", summary="Sensors on cables"
    )
    svc.add_editor(session, project, users["writer"], users["editor"].id)
    return PW(session, client, project, users, tokens)
