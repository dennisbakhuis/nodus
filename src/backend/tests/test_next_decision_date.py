"""The expected date of the next decision: setting it, overdue, clearing, sort and CSV."""

from __future__ import annotations

import csv
import io
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.project import Project, ProjectEvent
from app.services import project_checkpoints as cp
from app.services import projects as svc
from app.services.projects import Definitions
from app.time_utils import now_utc
from tests.portfolio_helpers import PW, portfolio_world
from tests.project_helpers import new_project


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def pw(session: Session, anon_client: TestClient) -> PW:
    return portfolio_world(session, anon_client)


def _set(session: Session, project: Project, pw: PW, days: int | None) -> None:
    value = now_utc().date() + timedelta(days=days) if days is not None else None
    svc.update_project(
        session, project, pw.users["writer"], {"next_decision_date": value}, Definitions(session)
    )


def _decide(session: Session, project: Project, pw: PW, checkpoint: str, outcome: str) -> None:
    cp.record_decision(
        session,
        project,
        pw.users["writer"],
        Definitions(session),
        checkpoint,
        cp.DecisionInput(outcome_key=outcome, stop_reason="No", lesson_learned="Yes"),
    )


def test_editors_set_and_clear_the_date_with_an_event(session: Session, pw: PW) -> None:
    path = f"/projects/{pw.project.identifier}"
    assert pw.call("reader", "PATCH", path, {"next_decision_date": "2027-01-15"}).status_code == 403
    response = pw.call("editor", "PATCH", path, {"next_decision_date": "2027-01-15"})
    assert response.status_code == 200
    body = response.json()
    assert body["next_decision_date"] == "2027-01-15"
    assert body["next_decision_overdue"] is False
    assert pw.call("editor", "PATCH", path, {"next_decision_date": "2027-01-15"}).status_code == 200
    cleared = pw.call("editor", "PATCH", path, {"next_decision_date": None}).json()
    assert cleared["next_decision_date"] is None
    assert pw.call("editor", "PATCH", path, {"next_decision_date": "15-01-2027"}).status_code == 422
    events = session.exec(
        select(ProjectEvent).where(ProjectEvent.kind == "next_decision_date_changed")
    ).all()
    assert [e.summary for e in events] == [
        "Expected decision date set to 2027-01-15",
        "Expected decision date cleared",
    ]


def test_overdue_only_while_active_or_planned(session: Session, pw: PW) -> None:
    _set(session, pw.project, pw, -1)
    assert pw.detail()["next_decision_overdue"] is True
    svc.hold(session, pw.project, pw.users["writer"], "Budget")
    row = pw.call("reader", "GET", "/projects").json()["items"][0]
    assert (row["next_decision_date"], row["next_decision_overdue"]) == (
        (now_utc().date() - timedelta(days=1)).isoformat(),
        False,
    )
    svc.resume(session, pw.project, pw.users["writer"])
    _set(session, pw.project, pw, 0)
    assert pw.detail()["next_decision_overdue"] is False


def test_a_phase_change_clears_the_date(session: Session, pw: PW) -> None:
    _set(session, pw.project, pw, 10)
    _decide(session, pw.project, pw, "a-check", "revise")
    assert pw.project.next_decision_date is not None
    _decide(session, pw.project, pw, "a-check", "ok")
    _decide(session, pw.project, pw, "a-gate", "go-build")
    session.refresh(pw.project)
    assert pw.project.phase_key == "build"
    assert pw.project.next_decision_date is None


def test_hold_keeps_the_date_and_advance_clears_it(session: Session, pw: PW) -> None:
    _set(session, pw.project, pw, 10)
    svc.hold(session, pw.project, pw.users["writer"], "Budget")
    assert pw.project.next_decision_date is not None
    svc.resume(session, pw.project, pw.users["writer"])
    _decide(session, pw.project, pw, "a-check", "ok")
    _decide(session, pw.project, pw, "a-gate", "go")
    _set(session, pw.project, pw, 10)
    cp.advance(session, pw.project, pw.users["writer"], Definitions(session))
    session.refresh(pw.project)
    assert (pw.project.phase_key, pw.project.next_decision_date) == ("close", None)


def test_stopping_completing_and_correcting_clear_the_date(session: Session, pw: PW) -> None:
    _set(session, pw.project, pw, 10)
    svc.stop(
        session,
        pw.project,
        pw.users["writer"],
        Definitions(session),
        reason="No value",
        lesson_learned="Ask earlier",
    )
    assert pw.project.next_decision_date is None

    completed = new_project(session, pw.users["writer"], title="Completed")
    svc.correct_phase(
        session,
        completed,
        pw.users["admin"],
        Definitions(session),
        phase_key="close",
        reason="Setup",
    )
    _set(session, completed, pw, 5)
    _decide(session, completed, pw, "c-gate", "done")
    session.refresh(completed)
    assert (completed.status, completed.next_decision_date) == ("completed", None)

    corrected = new_project(session, pw.users["writer"], title="Corrected")
    _set(session, corrected, pw, 5)
    svc.correct_phase(
        session, corrected, pw.users["admin"], Definitions(session), phase_key="start", reason="X"
    )
    assert corrected.next_decision_date is not None
    svc.correct_phase(
        session, corrected, pw.users["admin"], Definitions(session), phase_key="build", reason="X"
    )
    assert corrected.next_decision_date is None


def test_sort_puts_projects_without_a_date_last_and_csv_shows_it(session: Session, pw: PW) -> None:
    later = new_project(session, pw.users["writer"], title="Later")
    undated = new_project(session, pw.users["writer"], title="Undated")
    _set(session, pw.project, pw, 3)
    _set(session, later, pw, 9)
    for sort, expected in (
        ("next_decision_date", [pw.project, later, undated]),
        ("-next_decision_date", [later, pw.project, undated]),
    ):
        items = pw.call("reader", "GET", f"/projects?sort={sort}").json()["items"]
        assert [i["identifier"] for i in items] == [p.identifier for p in expected]
    document = pw.call("reader", "GET", "/projects.csv?sort=next_decision_date").text
    rows = list(csv.DictReader(io.StringIO(document)))
    assert rows[0]["next_decision_date"] == (now_utc().date() + timedelta(days=3)).isoformat()
    assert rows[2]["next_decision_date"] == ""
