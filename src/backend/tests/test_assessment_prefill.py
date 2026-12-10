"""Prefill of a self-assessment from the same questionnaire at another checkpoint, and the answered count."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, func, select

from app.models.project import CheckpointAttempt
from tests.assessment_helpers import SAFE, SW, sa_world

FIRST = "Architecture and security self-assessment"


@pytest.fixture
def w(session: Session, client: TestClient, monkeypatch: pytest.MonkeyPatch) -> SW:
    return sa_world(session, client, monkeypatch, second_assessment=True)


def _view(w: SW, key: str) -> dict:
    response = w.call("editor", "GET", w.cp(key, "/assessment"))
    assert response.status_code == 200, response.text
    return response.json()


def test_second_checkpoint_with_the_same_questionnaire_starts_prefilled(w: SW) -> None:
    w.save(SAFE | {"setup": "Lab set-up"}, notes={"hosting": "Sandbox is enough"})
    assert w.submit().status_code == 201

    view = _view(w, "sa-pilot")
    assert view["status"] == "new"
    assert view["prefilled"] is True
    assert view["previous_checkpoint_key"] == "sa-check"
    assert view["previous_checkpoint_label"] == FIRST
    questions = {q["key"]: q for q in view["questionnaires"][0]["questions"]}
    assert questions["hosting"]["answer"] == "sandbox"
    assert questions["hosting"]["note"] == "Sandbox is enough"
    assert questions["setup"]["answer"] == "Lab set-up"
    assert view["changed_questions"] == []
    assert w.session.exec(select(func.count()).select_from(CheckpointAttempt)).one() == 1


def test_changed_answers_are_marked_against_the_earlier_checkpoint(w: SW) -> None:
    w.save(SAFE)
    assert w.submit().status_code == 201

    view = w.save({"hosting": "cloud"}, key="sa-pilot").json()
    assert view["status"] == "draft"
    assert view["previous_checkpoint_label"] == FIRST
    assert view["changed_questions"] == [
        {"questionnaire_key": "arch-sec", "question_key": "hosting"}
    ]
    hosting = next(q for q in view["questionnaires"][0]["questions"] if q["key"] == "hosting")
    assert (hosting["previous_answer"], hosting["changed"]) == ("sandbox", True)
    assert w.session.exec(select(func.count()).select_from(CheckpointAttempt)).one() == 2

    again = _view(w, "sa-pilot")
    assert again["previous_checkpoint_label"] == FIRST
    assert again["prefilled"] is True


def test_nothing_is_prefilled_without_an_earlier_submission(w: SW) -> None:
    w.save(SAFE)
    view = _view(w, "sa-pilot")
    assert view["prefilled"] is False
    assert view["previous_checkpoint_label"] is None
    assert all(q["answer"] is None for q in view["questionnaires"][0]["questions"])


def test_optional_questions_do_not_count_as_answered_or_total(w: SW) -> None:
    view = _view(w, "sa-check")
    assert (view["answered"], view["total"]) == (0, 3)
    assert (view["questionnaires"][0]["answered"], view["questionnaires"][0]["total"]) == (0, 3)

    view = w.save({"setup": "Only the optional one"}).json()
    assert (view["answered"], view["total"]) == (0, 3)
    assert view["missing_questions"] and all(
        m["question_key"] != "setup" for m in view["missing_questions"]
    )

    view = w.save(SAFE).json()
    assert (view["answered"], view["total"]) == (3, 3)
    assert view["missing_questions"] == []

    summary = w.checkpoint("sa-check")["assessment"]
    assert (summary["answered"], summary["total"]) == (3, 3)


def test_prefilled_assessment_can_be_submitted_unchanged(w: SW) -> None:
    w.save(SAFE | {"setup": "Lab set-up"})
    assert w.submit().status_code == 201

    response = w.submit("sa-pilot")
    assert response.status_code == 201, response.text


def test_submitting_without_answers_or_prefill_is_refused(w: SW) -> None:
    response = w.submit()
    assert response.status_code == 409
    assert "Fill in the self-assessment first" in response.text
