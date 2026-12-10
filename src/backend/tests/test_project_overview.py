"""Portfolio overview: totals, phases, divisions, priorities, upcoming and open decisions."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import config
from app.models.project import Project
from app.services import project_checkpoints as cp
from app.services import project_overview
from app.services import projects as svc
from app.services import strategic_priorities as priorities
from app.services.projects import Definitions
from app.time_utils import now_utc
from tests.portfolio_helpers import PW, portfolio_world
from tests.project_helpers import new_project, pass_check, publish_loop


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def pw(session: Session, anon_client: TestClient) -> PW:
    return portfolio_world(session, anon_client)


def _go(session: Session, project: Project, pw: PW) -> None:
    pass_check(session, project, pw.users["writer"])
    cp.record_decision(
        session,
        project,
        pw.users["writer"],
        Definitions(session),
        "a-gate",
        cp.DecisionInput(outcome_key="go"),
    )


def _entered(session: Session, project: Project, days: int) -> None:
    project.phase_entered_at = now_utc() - timedelta(days=days)
    session.add(project)
    session.commit()


def _phase(body: dict[str, Any], key: str) -> dict[str, Any]:
    return next(p for p in body["phases"] if p["key"] == key)


def test_overview_counts(session: Session, pw: PW) -> None:
    writer = pw.users["writer"]
    grid = priorities.create_priority(session, pw.users["admin"], name="Grid capacity")
    safety = priorities.create_priority(session, pw.users["admin"], name="Safety")
    svc.update_project(
        session, pw.project, writer, {"division": "Operations"}, Definitions(session)
    )
    advanced = new_project(session, writer, title="Advanced", division="Operations")
    held = new_project(session, writer, title="Held", division="Planning")
    stopped = new_project(session, writer, title="Stopped")
    archived = new_project(session, writer, title="Archived")
    _go(session, advanced, pw)
    svc.hold(session, held, writer, "Budget")
    svc.stop(session, stopped, writer, Definitions(session), reason="No", lesson_learned="Earlier")
    svc.archive(session, archived, writer)
    _entered(session, pw.project, 10)
    _entered(session, held, 30)
    priorities.link_project(session, pw.project, writer, grid.id, "")
    priorities.link_project(session, pw.project, writer, safety.id, "")
    priorities.link_project(session, held, writer, safety.id, "")
    priorities.link_project(session, stopped, writer, grid.id, "")

    response = pw.call("reader", "GET", "/overview")
    assert response.status_code == 200
    body = response.json()
    assert body["method"] == {"key": "loop", "name": "Loop"}
    assert body["totals"] == {
        "planned": 0,
        "active": 2,
        "on_hold": 1,
        "stopped": 1,
        "completed": 0,
    }
    assert [p["key"] for p in body["phases"]] == ["start", "build", "close"]
    start = _phase(body, "start")
    assert start == {
        "key": "start",
        "label": "Start",
        "index": 0,
        "active": 1,
        "on_hold": 1,
        "median_days_in_phase": 20,
        "longest": {"identifier": held.identifier, "title": "Held", "days": 30},
        "advanced": 1,
        "stopped": 1,
    }
    build = _phase(body, "build")
    assert (build["active"], build["advanced"], build["longest"]["identifier"]) == (
        1,
        0,
        advanced.identifier,
    )
    assert _phase(body, "close")["median_days_in_phase"] is None
    assert body["divisions"] == [
        {"name": "Operations", "count": 2, "by_phase": {"start": 1, "build": 1, "close": 0}},
        {"name": "Planning", "count": 1, "by_phase": {"start": 1, "build": 0, "close": 0}},
    ]
    assert body["priorities"] == [
        {
            "id": str(grid.id),
            "name": "Grid capacity",
            "count": 1,
            "by_phase": {"start": 1, "build": 0, "close": 0},
        },
        {
            "id": str(safety.id),
            "name": "Safety",
            "count": 2,
            "by_phase": {"start": 2, "build": 0, "close": 0},
        },
    ]
    assert body["without_priority"] == 1
    assert body["open_decisions"] == 0
    assert body["stale"] == 0


def test_divisions_list_projects_without_one_under_an_empty_name(session: Session, pw: PW) -> None:
    body = project_overview.overview(session)
    assert body["divisions"] == [
        {"name": "", "count": 1, "by_phase": {"start": 1, "build": 0, "close": 0}}
    ]


def test_upcoming_decisions_open_submissions_and_stale(session: Session, pw: PW) -> None:
    writer = pw.users["writer"]
    later = new_project(session, writer, title="Later")
    defs = Definitions(session)
    today = now_utc().date()
    svc.update_project(
        session, pw.project, writer, {"next_decision_date": today - timedelta(days=2)}, defs
    )
    svc.update_project(session, later, writer, {"next_decision_date": today + timedelta(5)}, defs)
    later.created_at = now_utc() - timedelta(days=90)
    session.add(later)
    session.commit()
    body = project_overview.overview(session, "loop")
    assert [
        (u["identifier"], u["phase_label"], u["overdue"]) for u in body["upcoming_decisions"]
    ] == [(pw.project.identifier, "Start", True), (later.identifier, "Start", False)]
    assert body["stale"] == 1


def test_overview_counts_open_submissions(session: Session, anon_client: TestClient) -> None:
    from tests.decision_helpers import decision_world

    dw = decision_world(session, anon_client)
    assert dw.submit().status_code == 201
    body = project_overview.overview(session, "deck")
    assert body["open_decisions"] == 1
    assert body["method"]["key"] == "deck"


def test_default_method_has_most_projects(session: Session, pw: PW) -> None:
    publish_loop(session, key="alt", prefix="ALT")
    assert project_overview.overview(session)["method"]["key"] == "loop"
    for title in ("One", "Two"):
        new_project(session, pw.users["writer"], title=title, method_key="alt")
    assert project_overview.overview(session)["method"]["key"] == "alt"


def test_unknown_method_and_access(pw: PW) -> None:
    assert pw.call("reader", "GET", "/overview?method=nope").status_code == 404
    assert pw.call("public", "GET", "/overview").status_code == 403
    assert pw.call(None, "GET", "/overview").status_code == 401


def test_no_method_gives_an_empty_overview(session: Session) -> None:
    body = project_overview.overview(session)
    assert body["method"] is None
    assert body["phases"] == [] and body["upcoming_decisions"] == []
