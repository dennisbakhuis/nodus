"""Proposals: triage, the proposer's lifecycle, visibility, validation and acceptance."""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.decision import ProjectProposal
from app.models.person import Person
from app.models.project import Project, ProjectEvent, ProjectRelation
from app.models.user import User, UserRole
from app.services import projects as svc
from app.services import proposals
from tests.decision_helpers import SECRET_EMAIL, fast_user, headers, publish_deck
from tests.project_helpers import technology

BASE = "/api/funnel/proposals"


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@dataclass
class PW:
    """Accounts, tokens and records for the proposal tests."""

    client: TestClient
    users: dict[str, User]
    tokens: dict[str, str]
    person: Person
    tech_id: str

    def call(self, who: str, method: str, path: str, body: Any = None) -> Any:
        h = headers(self.tokens[who]) if who != "anonymous" else {}
        return self.client.request(method, BASE + path, json=body, headers=h)


@pytest.fixture
def pw(session: Session, anon_client: TestClient) -> PW:
    publish_deck(session)
    users: dict[str, User] = {}
    tokens: dict[str, str] = {}
    for name, role in {
        "reader": UserRole.Reader,
        "reader2": UserRole.Reader,
        "writer": UserRole.Writer,
        "writer2": UserRole.Writer,
        "admin": UserRole.Admin,
    }.items():
        users[name], tokens[name] = fast_user(session, role, name.title())
    person = Person(full_name="Bea Owner", email=SECRET_EMAIL, company="Org")
    session.add(person)
    session.commit()
    tech = technology(session, "Edge AI")
    return PW(anon_client, users, tokens, person, str(tech.id))


def _draft(pw: PW, who: str = "reader", **extra: Any) -> dict[str, Any]:
    body = {"title": "Smart sensors", "summary": "Sense things", "method_key": "deck"} | extra
    response = pw.call(who, "POST", "", body)
    assert response.status_code == 201, response.text
    return response.json()


def _submitted(pw: PW, who: str = "reader", justification: str | None = None, **extra: Any) -> dict:
    draft = _draft(pw, who, **extra)
    body = {"justification": justification} if justification else None
    response = pw.call(who, "POST", f"/{draft['id']}/submit", body)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize(
    ("answers", "kind", "detail"),
    [
        ({"new": False}, "stop", {"advice": "Use the regular process."}),
        ({"new": True, "tech": True, "case": True}, "paired", {"track_key": None}),
        ({"new": True, "tech": True}, "track", {"track_key": "alpha", "track_label": "Alpha"}),
        ({"new": True, "case": True}, "method", {"method_key": "loop", "method_name": "Loop"}),
        ({"new": True}, "track", {"method_key": "deck", "track_key": "beta"}),
    ],
)
def test_triage_gives_each_result_kind(
    pw: PW, answers: dict[str, bool], kind: str, detail: dict[str, Any]
) -> None:
    body = pw.call("reader", "POST", "/triage", {"method_key": "deck", "answers": answers}).json()
    assert body["kind"] == kind
    for key, value in detail.items():
        assert body[key] == value
    if kind == "paired":
        assert [t["key"] for t in body["tracks"]] == ["alpha", "beta"]
    assert set(body["missing"]) == {"new", "tech", "case"} - set(answers)


def test_triage_stores_nothing_and_needs_a_known_method(pw: PW, session: Session) -> None:
    assert pw.call("reader", "POST", "/triage", {"answers": {}}).status_code == 422
    unknown = pw.call("reader", "POST", "/triage", {"method_key": "nope", "answers": {}})
    assert unknown.status_code == 422
    assert pw.call("reader", "GET", "").json()["total"] == 0


def test_intake_lists_published_methods_with_questions(pw: PW) -> None:
    methods = {m["key"]: m for m in pw.call("reader", "GET", "/intake").json()["methods"]}
    assert [q["key"] for q in methods["deck"]["intake"]["questions"]] == ["new", "tech", "case"]
    assert [t["key"] for t in methods["deck"]["tracks"]] == ["alpha", "beta"]
    assert methods["loop"]["intake"] is None


@pytest.mark.parametrize(("who", "code"), [("anonymous", 401)])
def test_proposals_need_funnel_access(pw: PW, who: str, code: int) -> None:
    assert pw.call(who, "GET", "").status_code == code
    assert pw.call(who, "POST", "", {"title": "x"}).status_code == code


def test_visibility_matrix(pw: PW) -> None:
    draft = _draft(pw)
    path = f"/{draft['id']}"
    assert draft["status"] == "draft"
    assert draft["proposer"]["name"] == "Reader Tester"
    for other in ("reader2", "writer", "admin"):
        assert pw.call(other, "GET", path).status_code == 404
        assert pw.call(other, "GET", "").json()["total"] == 0
    assert pw.call("reader", "GET", "").json()["total"] == 1
    assert pw.call("reader2", "PATCH", path, {"title": "Hijack"}).status_code == 404

    pw.call("reader", "POST", f"{path}/submit")
    for other, code in (("reader2", 404), ("writer", 200), ("admin", 200)):
        assert pw.call(other, "GET", path).status_code == code
    assert pw.call("reader2", "GET", "").json()["total"] == 0
    assert pw.call("writer", "GET", "").json()["total"] == 1
    assert pw.call("writer", "GET", "?mine=true").json()["total"] == 0
    assert pw.call("writer", "GET", "?status=draft").json()["total"] == 0


def test_proposer_edits_an_open_proposal_and_withdraws(pw: PW) -> None:
    draft = _draft(pw, intake_answers={"new": True})
    path = f"/{draft['id']}"
    patched = pw.call("reader", "PATCH", path, {"title": "Better sensors", "division": "Grid"})
    assert patched.status_code == 200
    assert patched.json()["title"] == "Better sensors"
    assert patched.json()["computed_result"]["result_key"] == "go-on"
    bad_track = pw.call("reader", "PATCH", path, {"suggested_track_key": "gamma"})
    assert bad_track.status_code == 422
    bad_question = pw.call("reader", "PATCH", path, {"intake_answers": {"zzz": True}})
    assert bad_question.status_code == 422
    pw.call("reader", "POST", f"{path}/submit")
    late = pw.call("reader", "PATCH", path, {"title": "Late"})
    assert late.status_code == 200
    assert late.json()["status"] == "submitted"
    assert pw.call("writer", "POST", f"{path}/withdraw").status_code == 403
    withdrawn = pw.call("reader", "POST", f"{path}/withdraw", {"reason": "Not now"})
    assert withdrawn.json()["status"] == "withdrawn"
    assert withdrawn.json()["withdraw_reason"] == "Not now"
    assert pw.call("reader", "PATCH", path, {"title": "Later"}).status_code == 409
    assert pw.call("reader", "POST", f"{path}/withdraw").status_code == 409
    assert pw.call("reader", "POST", f"{path}/submit").status_code == 409


def test_stop_result_needs_a_justification(pw: PW) -> None:
    draft = _draft(pw, intake_answers={"new": False})
    path = f"/{draft['id']}"
    assert pw.call("reader", "POST", f"{path}/submit").status_code == 422
    body = pw.call("reader", "POST", f"{path}/submit", {"justification": "It is new"}).json()
    assert body["status"] == "submitted"
    assert body["computed_result"]["kind"] == "stop"
    assert body["justification"] == "It is new"


def test_technology_needs_a_relevance_line(pw: PW) -> None:
    response = pw.call("reader", "POST", "", {"title": "From radar", "technology_id": pw.tech_id})
    assert response.status_code == 422
    ok = _draft(pw, technology_id=pw.tech_id, relevance="Uses it")
    assert ok["technology"]["name"] == "Edge AI"
    assert ok["technology"]["relevance"] == "Uses it"


def _project(session: Session, identifier: str) -> Project:
    return svc.get_project(session, identifier)


def test_accept_creates_the_project_with_the_proposer_as_owner(pw: PW, session: Session) -> None:
    proposal = _submitted(
        pw,
        intake_answers={"new": True, "tech": True},
        division="Grid",
        business_owner_person_id=str(pw.person.id),
        technology_id=pw.tech_id,
        relevance="Core",
    )
    accepted = pw.call("writer", "POST", f"/{proposal['id']}/accept")
    assert accepted.status_code == 200, accepted.text
    body = accepted.json()
    assert body["status"] == "accepted"
    assert body["final_result"] == {
        "kind": "track",
        "method_key": "deck",
        "track_key": "alpha",
        "tracks": [],
        "overridden": False,
    }
    assert body["decided_by_name"] == "Writer Tester"
    project = _project(session, body["project_identifier"])
    assert project.identifier.startswith("DCK-")
    assert project.track_key == "alpha"
    assert project.phase_key == "start"
    assert project.division == "Grid"
    assert project.business_owner_name == "Bea Owner"
    assert project.created_by_name == "Reader Tester"
    grant = svc.owner_grant(session, project)
    assert grant is not None
    assert grant.user_id == pw.users["reader"].id
    assert not svc.can_edit(session, project, pw.users["writer"])
    events = session.exec(select(ProjectEvent).where(ProjectEvent.project_id == project.id)).all()
    origin = next(e for e in events if e.kind == "created_from_proposal")
    assert "Writer Tester" in origin.summary and "Reader Tester" in origin.summary
    detail = pw.client.get(
        f"/api/funnel/projects/{project.identifier}", headers=headers(pw.tokens["reader"])
    ).json()
    assert detail["permissions"]["can_edit"] is True
    assert [t["relevance"] for t in detail["technologies"]] == ["Core"]
    assert pw.call("writer", "POST", f"/{proposal['id']}/accept").status_code == 409


def test_paired_result_creates_two_related_projects(pw: PW, session: Session) -> None:
    proposal = _submitted(pw, intake_answers={"new": True, "tech": True, "case": True})
    body = pw.call("writer", "POST", f"/{proposal['id']}/accept").json()
    first = _project(session, body["project_identifier"])
    second = _project(session, body["second_project_identifier"])
    assert {first.track_key, second.track_key} == {"alpha", "beta"}
    for project in (first, second):
        grant = svc.owner_grant(session, project)
        assert grant is not None
        assert grant.user_id == pw.users["reader"].id
    relation = session.exec(select(ProjectRelation)).one()
    assert (relation.from_project_id, relation.to_project_id, relation.kind) == (
        first.id,
        second.id,
        "paired",
    )


def test_method_result_starts_in_the_other_method(pw: PW, session: Session) -> None:
    proposal = _submitted(pw, intake_answers={"new": True, "case": True})
    body = pw.call("writer", "POST", f"/{proposal['id']}/accept").json()
    assert body["final_result"]["method_key"] == "loop"
    assert body["project_identifier"].startswith("TST-")


def test_override_needs_a_reason(pw: PW, session: Session) -> None:
    proposal = _submitted(pw, intake_answers={"new": True, "tech": True})
    path = f"/{proposal['id']}/accept"
    other_track = {"kind": "track", "track_key": "beta"}
    assert pw.call("writer", "POST", path, other_track).status_code == 422
    assert pw.call("writer", "POST", path, {"kind": "track", "track_key": "zz"}).status_code == 422
    assert (
        pw.call("writer", "POST", path, {"kind": "paired", "tracks": ["alpha"]}).status_code == 422
    )
    body = pw.call("writer", "POST", path, other_track | {"override_reason": "Beta fits"}).json()
    assert body["final_result"]["overridden"] is True
    assert body["override_reason"] == "Beta fits"
    assert _project(session, body["project_identifier"]).track_key == "beta"


def test_accepting_despite_stop_needs_a_kind_and_a_reason(pw: PW, session: Session) -> None:
    proposal = _submitted(pw, intake_answers={"new": False}, justification="Really new")
    path = f"/{proposal['id']}/accept"
    assert pw.call("writer", "POST", path).status_code == 422
    assert pw.call("writer", "POST", path, {"kind": "proceed"}).status_code == 422
    body = pw.call(
        "writer", "POST", path, {"kind": "proceed", "override_reason": "Justified"}
    ).json()
    assert body["status"] == "accepted"
    assert body["final_result"]["overridden"] is True


def test_without_intake_the_suggested_track_is_the_default(pw: PW, session: Session) -> None:
    triaged = pw.call("reader", "POST", "/triage", {"method_key": "loop", "answers": {}}).json()
    assert triaged["kind"] == "none"
    proposal = _submitted(pw, method_key="loop", suggested_track_key="beta")
    body = pw.call("writer", "POST", f"/{proposal['id']}/accept").json()
    assert body["final_result"] == {
        "kind": "track",
        "method_key": "loop",
        "track_key": "beta",
        "tracks": [],
        "overridden": False,
    }
    assert _project(session, body["project_identifier"]).track_key == "beta"


def test_proposers_cannot_accept_their_own_unless_admin(pw: PW) -> None:
    mine = _submitted(pw, "writer", intake_answers={"new": True})
    path = f"/{mine['id']}/accept"
    assert mine["permissions"]["can_accept"] is False
    assert pw.call("writer", "POST", path).status_code == 403
    assert pw.call("writer2", "POST", path).status_code == 200
    admins = _submitted(pw, "admin", intake_answers={"new": True})
    assert admins["permissions"]["can_accept"] is True
    assert pw.call("admin", "POST", f"/{admins['id']}/accept").status_code == 200


def test_readers_cannot_validate(pw: PW) -> None:
    proposal = _submitted(pw, intake_answers={"new": True})
    path = f"/{proposal['id']}"
    assert pw.call("reader", "POST", f"{path}/accept").status_code == 403
    assert pw.call("reader", "POST", f"{path}/decline", {"reason": "x"}).status_code == 403
    assert pw.call("reader2", "POST", f"{path}/accept").status_code == 404


def test_decline_and_resubmit_keep_the_history(pw: PW) -> None:
    proposal = _submitted(pw, intake_answers={"new": True})
    path = f"/{proposal['id']}"
    assert pw.call("writer", "POST", f"{path}/decline", {"reason": ""}).status_code == 422
    declined = pw.call("writer", "POST", f"{path}/decline", {"reason": "Duplicate"}).json()
    assert declined["status"] == "declined"
    assert declined["decline_reason"] == "Duplicate"
    assert declined["permissions"]["can_resubmit"] is False
    assert pw.call("reader", "GET", path).json()["permissions"]["can_resubmit"] is True
    assert pw.call("writer", "POST", f"{path}/resubmit").status_code == 403
    again = pw.call("reader", "POST", f"{path}/resubmit", {"title": "Distinct sensors"})
    assert again.status_code == 201
    fresh = again.json()
    assert fresh["status"] == "submitted"
    assert fresh["previous_id"] == proposal["id"]
    assert fresh["title"] == "Distinct sensors"
    old = pw.call("reader", "GET", path).json()
    assert old["status"] == "declined"
    assert old["next_id"] == fresh["id"]
    assert pw.call("reader", "POST", f"{path}/resubmit").status_code == 409
    as_draft = _submitted(pw, intake_answers={"new": True})
    pw.call("writer", "POST", f"/{as_draft['id']}/decline", {"reason": "Later"})
    draft = pw.call("reader", "POST", f"/{as_draft['id']}/resubmit", {"draft": True}).json()
    assert draft["status"] == "draft"


def test_my_work_counts_proposals(pw: PW) -> None:
    _draft(pw)
    waiting = _submitted(pw, intake_answers={"new": True})
    declined = _submitted(pw, intake_answers={"new": True})
    pw.call("writer", "POST", f"/{declined['id']}/decline", {"reason": "No"})
    _submitted(pw, "writer", intake_answers={"new": True})

    def work(who: str) -> dict[str, Any]:
        return pw.client.get("/api/funnel/my-work", headers=headers(pw.tokens[who])).json()

    reader = work("reader")
    assert reader["counts"]["my_open_proposals"] == 2
    assert {p["status"] for p in reader["my_proposals"]} == {"draft", "submitted", "declined"}
    assert reader["counts"]["proposals_to_validate"] == 0
    writer = work("writer")
    assert writer["counts"]["proposals_to_validate"] == 1
    assert writer["proposals_to_validate"][0]["id"] == waiting["id"]
    assert writer["counts"]["badge"] >= 1
    assert work("admin")["counts"]["proposals_to_validate"] == 2


def test_no_email_address_in_proposal_payloads(pw: PW) -> None:
    proposal = _submitted(
        pw, intake_answers={"new": True}, business_owner_person_id=str(pw.person.id)
    )
    accepted = pw.call("writer", "POST", f"/{proposal['id']}/accept").json()
    for response in (
        pw.call("writer", "GET", ""),
        pw.call("writer", "GET", f"/{proposal['id']}"),
        pw.client.get("/api/funnel/my-work", headers=headers(pw.tokens["writer"])),
    ):
        assert SECRET_EMAIL not in response.text
        assert "@" not in json.dumps(response.json())
    assert accepted["business_owner"]["name"] == "Bea Owner"


def test_accept_creates_projects_once_under_a_stale_second_request(
    pw: PW, session: Session
) -> None:
    proposal = _submitted(pw, intake_answers={"new": True, "tech": True, "case": True})
    other = Session(session.get_bind())
    stale = other.get(ProjectProposal, uuid.UUID(proposal["id"]))
    stale_writer = other.get(User, pw.users["writer2"].id)
    assert stale is not None and stale_writer is not None
    assert (stale.status, stale_writer.role) == ("submitted", "writer")

    assert pw.call("writer", "POST", f"/{proposal['id']}/accept").status_code == 200
    with pytest.raises(svc.ProjectConflictError):
        proposals.accept(other, stale, stale_writer, proposals.AcceptInput())
    other.close()

    assert len(session.exec(select(Project)).all()) == 2
    session.expire_all()
    row = session.get(ProjectProposal, uuid.UUID(proposal["id"]))
    assert row is not None and row.decided_by_name == "Writer Tester"


def test_writers_keep_the_direct_create_route(pw: PW) -> None:
    response = pw.client.post(
        "/api/funnel/projects",
        json={"title": "Direct", "method_key": "deck"},
        headers=headers(pw.tokens["writer"]),
    )
    assert response.status_code == 201
    response = pw.client.post(
        "/api/funnel/projects",
        json={"title": "Direct", "method_key": "deck"},
        headers=headers(pw.tokens["reader"]),
    )
    assert response.status_code == 403


def test_deleting_the_project_removes_the_proposal_that_led_to_it(pw: PW, session: Session) -> None:
    proposal = _submitted(pw, intake_answers={"new": True, "tech": True})
    body = pw.call("writer", "POST", f"/{proposal['id']}/accept").json()
    identifier = body["project_identifier"]
    forbidden = pw.client.delete(
        f"/api/funnel/projects/{identifier}", headers=headers(pw.tokens["writer"])
    )
    assert forbidden.status_code == 403
    deleted = pw.client.delete(
        f"/api/funnel/projects/{identifier}", headers=headers(pw.tokens["admin"])
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json() == {"identifier": identifier, "proposals_removed": 1}
    assert pw.call("reader", "GET", f"/{proposal['id']}").status_code == 404
    assert pw.call("reader", "GET", "?mine=true").json()["items"] == []


def test_a_paired_proposal_stays_until_both_projects_are_deleted(pw: PW, session: Session) -> None:
    proposal = _submitted(pw, intake_answers={"new": True, "tech": True, "case": True})
    body = pw.call("writer", "POST", f"/{proposal['id']}/accept").json()
    admin = headers(pw.tokens["admin"])
    first = pw.client.delete(f"/api/funnel/projects/{body['project_identifier']}", headers=admin)
    assert first.json()["proposals_removed"] == 0
    kept = pw.call("reader", "GET", f"/{proposal['id']}")
    assert kept.status_code == 200
    assert kept.json()["project_identifier"] is None
    assert kept.json()["second_project_identifier"] == body["second_project_identifier"]
    second = pw.client.delete(
        f"/api/funnel/projects/{body['second_project_identifier']}", headers=admin
    )
    assert second.json()["proposals_removed"] == 1
    assert pw.call("reader", "GET", f"/{proposal['id']}").status_code == 404


def test_accept_refuses_a_proposer_named_as_deciding_business_owner(
    pw: PW, session: Session
) -> None:
    pw.person.user_id = pw.users["reader"].id
    session.add(pw.person)
    session.commit()
    proposal = _submitted(
        pw, intake_answers={"new": True, "tech": True}, business_owner_person_id=str(pw.person.id)
    )
    accepted = pw.call("writer", "POST", f"/{proposal['id']}/accept")
    assert accepted.status_code == 403, accepted.text


def test_accept_refuses_a_proposal_changed_since_it_was_opened(pw: PW) -> None:
    proposal = _submitted(pw, intake_answers={"new": True, "tech": True})
    seen = proposal["updated_at"]
    edited = pw.call("reader", "PATCH", f"/{proposal['id']}", {"summary": "Changed after review"})
    assert edited.status_code == 200, edited.text
    stale = pw.call("writer", "POST", f"/{proposal['id']}/accept", {"seen_updated_at": seen})
    assert stale.status_code == 409
    fresh = pw.call(
        "writer",
        "POST",
        f"/{proposal['id']}/accept",
        {"seen_updated_at": edited.json()["updated_at"]},
    )
    assert fresh.status_code == 200, fresh.text
