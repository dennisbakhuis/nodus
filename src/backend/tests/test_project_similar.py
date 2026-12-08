"""Similar items: projects and visible submitted proposals that look like a title."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import config
from app.services import projects as svc
from app.services import proposals as proposal_service
from app.services.project_similar import score, similar_items, tokens
from app.services.projects import Definitions
from tests.portfolio_helpers import PW, portfolio_world
from tests.project_helpers import new_project


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def pw(session: Session, anon_client: TestClient) -> PW:
    return portfolio_world(session, anon_client)


def _propose(pw: PW, who: str, title: str, *, submit: bool) -> str:
    proposal = proposal_service.create(
        pw.session,
        pw.users[who],
        proposal_service.ProposalInput(method_key="loop", title=title, summary=""),
    )
    if submit:
        proposal_service.submit(pw.session, proposal, pw.users[who])
    return str(proposal.id)


def test_tokens_drop_stop_words_and_plurals() -> None:
    assert tokens("The inspections of Power-Lines") == {"inspection", "power", "line"}


def test_scores_rank_close_titles_first() -> None:
    assert score("Grid sensor pilot", "", "Grid sensor pilot", "") == 1.0
    close = score("Drone inspection of power lines", "", "Drone-based line inspection", "")
    far = score("Drone inspection of power lines", "", "Battery storage pilot", "")
    assert 0.5 < close < 1.0 and far < 0.3
    plain = score("Battery storage", "", "Substation energy storage", "")
    helped = score(
        "Battery storage",
        "Store energy in batteries at substations",
        "Substation energy storage",
        "Batteries placed at substations to store energy",
    )
    assert helped > plain


def test_projects_match_best_first_with_their_phase(session: Session, pw: PW) -> None:
    stopped = new_project(session, pw.users["writer"], title="Grid sensors", division="Planning")
    svc.stop(
        session, stopped, pw.users["writer"], Definitions(session), reason="No", lesson_learned="Y"
    )
    archived = new_project(session, pw.users["writer"], title="Grid sensor pilot")
    svc.archive(session, archived, pw.users["writer"])
    new_project(session, pw.users["writer"], title="Battery storage")
    response = pw.call("reader", "GET", "/similar?title=Grid%20sensor%20pilot")
    assert response.status_code == 200
    items = response.json()["items"]
    assert [i["identifier"] for i in items] == [pw.project.identifier, stopped.identifier]
    assert items[0] == {
        "kind": "project",
        "identifier": pw.project.identifier,
        "proposal_id": None,
        "title": "Grid sensor pilot",
        "status": "active",
        "phase_label": "Start",
        "division": None,
        "score": 1.0,
    }
    assert items[1]["status"] == "stopped" and items[1]["division"] == "Planning"
    assert 0 < items[1]["score"] < 1


def test_exclude_short_titles_and_the_limit(session: Session, pw: PW) -> None:
    for number in range(6):
        new_project(session, pw.users["writer"], title=f"Grid sensor pilot {number}")
    items = similar_items(session, pw.users["reader"], title="Grid sensor pilot")
    assert len(items) == 5
    assert items[0]["identifier"] == pw.project.identifier
    excluded = similar_items(
        session,
        pw.users["reader"],
        title="Grid sensor pilot",
        exclude=pw.project.identifier.lower(),
    )
    assert pw.project.identifier not in [i["identifier"] for i in excluded]
    assert similar_items(session, pw.users["reader"], title="") == []
    assert similar_items(session, pw.users["reader"], title="Gr") == []
    assert similar_items(session, pw.users["reader"], title="of the") == []


def test_proposals_follow_the_visibility_rules(pw: PW) -> None:
    submitted = _propose(pw, "reader", "Grid sensor rollout", submit=True)
    _propose(pw, "reader", "Grid sensor draft", submit=False)

    def proposals(who: str) -> list[str]:
        response = pw.call(who, "GET", "/similar?title=Grid%20sensor%20rollout")
        assert response.status_code == 200
        return [i["proposal_id"] for i in response.json()["items"] if i["kind"] == "proposal"]

    assert proposals("writer") == [submitted]
    assert proposals("reader") == [submitted]
    assert proposals("editor") == []
    item = next(
        i
        for i in pw.call("writer", "GET", "/similar?title=Grid%20sensor%20rollout").json()["items"]
        if i["kind"] == "proposal"
    )
    assert (item["identifier"], item["status"], item["phase_label"]) == (None, "submitted", None)


def test_public_and_anonymous_callers_get_nothing(pw: PW) -> None:
    assert pw.call("public", "GET", "/similar?title=Grid").status_code == 403
    assert pw.call(None, "GET", "/similar?title=Grid").status_code == 401
