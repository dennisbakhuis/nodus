"""Intake per method (direct or validated, who may start) and editing or deleting proposals."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.decision import ProjectProposal
from app.models.person import Person
from app.models.project import (
    Project,
    ProjectEvent,
    ProjectRelation,
    ProjectRoleAssignment,
    ProjectTechnology,
)
from app.models.user import User, UserRole
from app.services import methods as method_service
from app.services import projects as svc
from app.services import proposals
from app.services.method_validation import validate_definition
from tests.decision_helpers import deck_definition, fast_user, headers, publish_deck
from tests.project_helpers import loop_definition, technology

BASE = "/api/funnel/proposals"
TECH = {"new": True, "tech": True, "case": False}
PAIRED = {"new": True, "tech": True, "case": True}
STOP = {"new": False, "tech": False, "case": False}
ELSEWHERE = {"new": True, "tech": False, "case": True}


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@dataclass
class IW:
    """Accounts, tokens and records for the intake tests."""

    session: Session
    client: TestClient
    users: dict[str, User]
    tokens: dict[str, str]
    person: Person
    tech_id: str

    def call(self, who: str, method: str, path: str, body: Any = None) -> Any:
        """Call the proposals API as ``who``."""
        return self.client.request(
            method, BASE + path, json=body, headers=headers(self.tokens[who])
        )

    def draft(self, who: str = "reader", **extra: Any) -> dict[str, Any]:
        """Create a deck draft as ``who``."""
        body = {"title": "Smart sensors", "summary": "Sense things", "method_key": "deck"} | extra
        response = self.call(who, "POST", "", body)
        assert response.status_code == 201, response.text
        return response.json()

    def submit(self, proposal: dict[str, Any], who: str = "reader", body: Any = None) -> Any:
        """Submit a proposal as ``who``."""
        return self.call(who, "POST", f"/{proposal['id']}/submit", body)

    def projects(self) -> list[Project]:
        """Return every project."""
        return list(self.session.exec(select(Project)).all())


def set_intake(session: Session, mode: str = "validated", who: str = "reader") -> None:
    """Publish a new deck version with the given intake settings."""
    definition = deck_definition()
    definition["intake"] |= {"mode": mode, "who_may_start": who}
    method_service.import_definition(
        session, method_service.parse_document(definition), publish=True
    )


def set_loop_intake(session: Session, intake: dict[str, Any] | None) -> None:
    """Publish a new loop version with ``intake``."""
    definition = loop_definition()
    if intake is not None:
        definition["intake"] = intake
    method_service.import_definition(
        session, method_service.parse_document(definition), publish=True
    )


@pytest.fixture
def iw(session: Session, anon_client: TestClient) -> IW:
    publish_deck(session)
    users: dict[str, User] = {}
    tokens: dict[str, str] = {}
    for name, role in {
        "reader": UserRole.Reader,
        "reader2": UserRole.Reader,
        "writer": UserRole.Writer,
        "admin": UserRole.Admin,
    }.items():
        users[name], tokens[name] = fast_user(session, role, name.title())
    person = Person(full_name="Bea Owner", email="bea@example.org", company="Org")
    session.add(person)
    session.commit()
    tech = technology(session, "Edge AI")
    return IW(session, anon_client, users, tokens, person, str(tech.id))


def test_direct_submit_creates_one_project_with_the_proposer_as_owner(iw: IW) -> None:
    set_intake(iw.session, "direct")
    draft = iw.draft(
        intake_answers=TECH,
        division="Grid",
        business_owner_person_id=str(iw.person.id),
        technology_id=iw.tech_id,
        relevance="Core",
    )
    response = iw.submit(draft)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "accepted"
    assert body["direct"] is True
    assert body["final_result"]["direct"] is True
    assert body["final_result"]["track_key"] == "alpha"
    assert body["decided_by_name"] is None
    assert body["submitted_at"] is not None and body["decided_at"] is not None
    assert body["second_project_identifier"] is None
    assert body["permissions"]["can_edit"] is False
    assert body["permissions"]["can_delete"] is False
    [project] = iw.projects()
    assert body["project_identifier"] == project.identifier
    assert (project.track_key, project.division, project.business_owner_name) == (
        "alpha",
        "Grid",
        "Bea Owner",
    )
    assert project.created_by_name == "Reader Tester"
    grant = svc.owner_grant(iw.session, project)
    assert grant is not None and grant.user_id == iw.users["reader"].id
    link = iw.session.exec(select(ProjectTechnology)).one()
    assert (link.project_id, link.relevance) == (project.id, "Core")
    origin = iw.session.exec(
        select(ProjectEvent).where(ProjectEvent.kind == "created_from_proposal")
    ).one()
    assert "directly" in origin.summary
    assert '"direct": true' in origin.detail


@pytest.mark.parametrize("mode", ["validated", "direct"])
def test_projects_from_a_proposal_hold_the_business_owner_role(iw: IW, mode: str) -> None:
    set_intake(iw.session, mode)
    draft = iw.draft(intake_answers=TECH, business_owner_person_id=str(iw.person.id))
    body = iw.submit(draft).json()
    if mode == "validated":
        body = iw.call("writer", "POST", f"/{body['id']}/accept").json()
    project = svc.get_project(iw.session, body["project_identifier"])
    rows = iw.session.exec(
        select(ProjectRoleAssignment).where(ProjectRoleAssignment.project_id == project.id)
    ).all()
    assert [(r.role_key, r.person_id) for r in rows] == [("business-owner", iw.person.id)]
    svc.add_role(
        iw.session,
        project,
        iw.users["admin"],
        svc.Definitions(iw.session),
        role_key="business-owner",
        name="Second",
    )
    iw.session.refresh(project)
    assert project.business_owner_name == "Bea Owner"


def test_direct_paired_result_creates_two_related_projects(iw: IW) -> None:
    set_intake(iw.session, "direct")
    body = iw.submit(iw.draft(intake_answers=PAIRED)).json()
    first = svc.get_project(iw.session, body["project_identifier"])
    second = svc.get_project(iw.session, body["second_project_identifier"])
    assert {first.track_key, second.track_key} == {"alpha", "beta"}
    for project in (first, second):
        grant = svc.owner_grant(iw.session, project)
        assert grant is not None and grant.user_id == iw.users["reader"].id
    relation = iw.session.exec(select(ProjectRelation)).one()
    assert (relation.from_project_id, relation.to_project_id, relation.kind) == (
        first.id,
        second.id,
        "paired",
    )


def test_direct_stop_result_is_refused_with_its_advice(iw: IW) -> None:
    set_intake(iw.session, "direct")
    draft = iw.draft(intake_answers=STOP)
    for body in (None, {"justification": "It really is new"}):
        response = iw.submit(draft, body=body)
        assert response.status_code == 422
        detail = response.json()["detail"]
        assert "Improvement" in detail and "Use the regular process." in detail
    assert iw.call("reader", "GET", f"/{draft['id']}").json()["status"] == "draft"
    assert iw.call("reader", "GET", f"/{draft['id']}").json()["computed_result"]["kind"] == "stop"
    assert iw.projects() == []


def test_direct_submit_refuses_unanswered_intake_questions(iw: IW) -> None:
    set_intake(iw.session, "direct")
    for answers, count in (
        ({}, "3 intake questions are"),
        ({"new": True, "tech": True}, "1 intake question is"),
    ):
        draft = iw.draft(intake_answers=answers)
        response = iw.submit(draft)
        assert response.status_code == 422
        assert response.json()["detail"].startswith(count + " unanswered")
        assert iw.call("reader", "GET", f"/{draft['id']}").json()["status"] == "draft"
    assert iw.projects() == []


def test_validated_submit_still_accepts_unanswered_intake_questions(iw: IW) -> None:
    body = iw.submit(iw.draft(intake_answers={"new": True, "tech": True})).json()
    assert body["status"] == "submitted"
    assert body["computed_result"]["missing"] == ["case"]


def test_direct_method_result_starts_in_the_other_method_while_it_is_published(iw: IW) -> None:
    set_intake(iw.session, "direct")
    set_loop_intake(iw.session, {"mode": "direct"})
    body = iw.submit(iw.draft(intake_answers=ELSEWHERE)).json()
    assert body["status"] == "accepted"
    assert body["final_result"]["method_key"] == "loop"
    assert body["project_identifier"].startswith("TST-")

    set_loop_intake(iw.session, {"mode": "validated"})
    waiting = iw.submit(iw.draft(intake_answers=ELSEWHERE))
    assert waiting.status_code == 200, waiting.text
    body = waiting.json()
    assert (body["status"], body["direct"], body["project_identifier"]) == (
        "submitted",
        False,
        None,
    )
    assert body["computed_result"]["method_key"] == "loop"
    assert len(iw.projects()) == 1
    accepted = iw.call("writer", "POST", f"/{body['id']}/accept").json()
    assert accepted["status"] == "accepted"
    assert accepted["final_result"]["method_key"] == "loop"
    assert accepted["decided_by_name"] == "Writer Tester"

    method_service.archive_method(iw.session, method_service.get_method(iw.session, "loop"))
    response = iw.submit(iw.draft(intake_answers=ELSEWHERE))
    assert response.status_code == 422
    assert "'loop'" in response.json()["detail"]
    assert "not published" in response.json()["detail"]


def test_direct_hand_over_respects_who_may_start_in_the_other_method(iw: IW) -> None:
    set_intake(iw.session, "direct")
    set_loop_intake(iw.session, {"mode": "direct", "who_may_start": "writer"})
    response = iw.submit(iw.draft(intake_answers=ELSEWHERE))
    assert response.status_code == 403
    assert iw.projects() == []


def test_validated_mode_is_unchanged(iw: IW) -> None:
    body = iw.submit(iw.draft(intake_answers=TECH)).json()
    assert (body["status"], body["direct"], body["project_identifier"]) == (
        "submitted",
        False,
        None,
    )
    assert iw.projects() == []
    accepted = iw.call("writer", "POST", f"/{body['id']}/accept").json()
    assert accepted["direct"] is False
    assert accepted["decided_by_name"] == "Writer Tester"
    assert "direct" not in accepted["final_result"]


@pytest.mark.parametrize("mode", ["validated", "direct"])
def test_reader_may_start_when_the_method_says_reader(iw: IW, mode: str) -> None:
    set_intake(iw.session, mode, "reader")
    response = iw.submit(iw.draft(intake_answers=TECH))
    assert response.status_code == 200, response.text
    assert response.json()["status"] == ("accepted" if mode == "direct" else "submitted")


@pytest.mark.parametrize("mode", ["validated", "direct"])
def test_only_writers_start_when_the_method_says_writer(iw: IW, mode: str) -> None:
    set_intake(iw.session, mode, "writer")
    body = {"title": "Sensors", "method_key": "deck", "intake_answers": TECH}
    refused = iw.call("reader", "POST", "", body)
    assert refused.status_code == 403
    assert "writers and admins" in refused.json()["detail"]
    for who in ("writer", "admin"):
        draft = iw.draft(who, intake_answers=TECH)
        assert draft["permissions"]["can_submit"] is True
        response = iw.submit(draft, who)
        assert response.status_code == 200, response.text
    assert len(iw.projects()) == (2 if mode == "direct" else 0)


def test_who_may_start_is_checked_on_submit_edit_and_resubmit(iw: IW) -> None:
    draft = iw.draft(intake_answers=TECH)
    on_loop = iw.draft(method_key="loop")
    declined = iw.submit(iw.draft(intake_answers=TECH)).json()
    iw.call("writer", "POST", f"/{declined['id']}/decline", {"reason": "Not yet"})
    set_intake(iw.session, "validated", "writer")

    assert iw.call("reader", "GET", f"/{draft['id']}").json()["permissions"]["can_submit"] is False
    assert iw.submit(draft).status_code == 403
    assert (
        iw.call("reader", "PATCH", f"/{on_loop['id']}", {"method_key": "deck"}).status_code == 403
    )
    assert (
        iw.call("reader", "PATCH", f"/{on_loop['id']}", {"title": "Still loop"}).status_code == 200
    )
    assert iw.call("reader", "POST", f"/{declined['id']}/resubmit").status_code == 403
    as_draft = iw.call("reader", "POST", f"/{declined['id']}/resubmit", {"draft": True})
    assert as_draft.status_code == 403


def test_intake_endpoint_reports_mode_and_who_may_start(iw: IW) -> None:
    set_intake(iw.session, "direct", "writer")

    def methods(who: str) -> dict[str, dict[str, Any]]:
        return {m["key"]: m for m in iw.call(who, "GET", "/intake").json()["methods"]}

    reader, writer = methods("reader"), methods("writer")
    assert (reader["deck"]["mode"], reader["deck"]["who_may_start"]) == ("direct", "writer")
    assert reader["deck"]["can_start"] is False
    assert writer["deck"]["can_start"] is True
    assert methods("admin")["deck"]["can_start"] is True
    assert (reader["loop"]["mode"], reader["loop"]["who_may_start"]) == ("validated", "reader")
    assert reader["loop"]["can_start"] is True


def test_direct_start_without_intake_questions(iw: IW) -> None:
    set_loop_intake(iw.session, {"mode": "direct"})
    triaged = iw.call("reader", "POST", "/triage", {"method_key": "loop", "answers": {}}).json()
    assert triaged["kind"] == "none"
    methods = {m["key"]: m for m in iw.call("reader", "GET", "/intake").json()["methods"]}
    assert methods["loop"]["mode"] == "direct"
    assert methods["loop"]["intake"] == {"questions": []}
    body = iw.submit(iw.draft(method_key="loop", suggested_track_key="beta")).json()
    assert body["status"] == "accepted"
    assert svc.get_project(iw.session, body["project_identifier"]).track_key == "beta"


def test_direct_reader_cannot_name_themselves_deciding_business_owner(iw: IW) -> None:
    set_intake(iw.session, "direct")
    me = Person(full_name="Reader Tester", company="Org", user_id=iw.users["reader"].id)
    iw.session.add(me)
    iw.session.commit()
    response = iw.submit(iw.draft(intake_answers=TECH, business_owner_person_id=str(me.id)))
    assert response.status_code == 403
    assert iw.projects() == []
    assert iw.session.exec(select(ProjectProposal)).one().status == "draft"


def test_a_stale_second_direct_submit_creates_nothing(iw: IW) -> None:
    set_intake(iw.session, "direct")
    draft = iw.draft(intake_answers=PAIRED)
    other = Session(iw.session.get_bind())
    stale = other.get(ProjectProposal, uuid.UUID(draft["id"]))
    stale_reader = other.get(User, iw.users["reader"].id)
    assert stale is not None and stale_reader is not None
    assert stale.status == "draft"

    assert iw.submit(draft).status_code == 200
    with pytest.raises(svc.ProjectConflictError):
        proposals.submit(other, stale, stale_reader)
    other.close()

    assert len(iw.projects()) == 2
    assert iw.submit(draft).status_code == 409
    assert len(iw.projects()) == 2


def test_a_stale_edit_after_acceptance_changes_nothing(iw: IW) -> None:
    submitted = iw.submit(iw.draft(intake_answers=TECH)).json()
    other = Session(iw.session.get_bind())
    stale = other.get(ProjectProposal, uuid.UUID(submitted["id"]))
    stale_reader = other.get(User, iw.users["reader"].id)
    assert stale is not None and stale_reader is not None
    assert stale.status == "submitted"

    assert iw.call("writer", "POST", f"/{submitted['id']}/accept").status_code == 200
    with pytest.raises(svc.ProjectConflictError):
        proposals.update(other, stale, stale_reader, proposals.ProposalInput(title="Late"))
    other.close()

    iw.session.expire_all()
    row = iw.session.get(ProjectProposal, uuid.UUID(submitted["id"]))
    assert row is not None
    assert (row.status, row.title, row.edited_at) == ("accepted", "Smart sensors", None)


def test_a_stale_edit_of_a_draft_submitted_meanwhile_is_refused(iw: IW) -> None:
    draft = iw.draft(intake_answers=TECH)
    other = Session(iw.session.get_bind())
    stale = other.get(ProjectProposal, uuid.UUID(draft["id"]))
    stale_reader = other.get(User, iw.users["reader"].id)
    assert stale is not None and stale_reader is not None

    assert iw.submit(draft).status_code == 200
    with pytest.raises(svc.ProjectConflictError):
        proposals.update(other, stale, stale_reader, proposals.ProposalInput(intake_answers=STOP))
    other.close()
    shown = iw.call("reader", "GET", f"/{draft['id']}").json()
    assert (shown["intake_answers"], shown["computed_result"]["kind"]) == (TECH, "track")


def test_a_stale_delete_after_acceptance_keeps_the_proposal(iw: IW) -> None:
    submitted = iw.submit(iw.draft(intake_answers=TECH)).json()
    other = Session(iw.session.get_bind())
    stale = other.get(ProjectProposal, uuid.UUID(submitted["id"]))
    stale_reader = other.get(User, iw.users["reader"].id)
    assert stale is not None and stale_reader is not None

    assert iw.call("writer", "POST", f"/{submitted['id']}/accept").status_code == 200
    with pytest.raises(svc.ProjectConflictError):
        proposals.delete(other, stale, stale_reader)
    other.close()

    iw.session.expire_all()
    row = iw.session.get(ProjectProposal, uuid.UUID(submitted["id"]))
    assert row is not None and row.status == "accepted"
    assert len(iw.projects()) == 1


def test_editing_a_submitted_proposal_recomputes_triage(iw: IW) -> None:
    draft = iw.draft(intake_answers=TECH)
    path = f"/{draft['id']}"
    edited_draft = iw.call("reader", "PATCH", path, {"summary": "More"}).json()
    assert edited_draft["edited_at"] is None
    submitted = iw.submit(draft).json()
    assert submitted["computed_result"]["result_key"] == "alpha"
    assert submitted["permissions"]["can_edit"] is True

    response = iw.call("reader", "PATCH", path, {"intake_answers": PAIRED, "title": "Pair"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "submitted"
    assert body["title"] == "Pair"
    assert body["computed_result"]["kind"] == "paired"
    assert body["edited_at"] is not None
    assert iw.call("writer", "GET", path).json()["computed_result"]["kind"] == "paired"

    assert iw.call("reader", "PATCH", path, {"intake_answers": STOP}).status_code == 422
    assert iw.call("reader", "GET", path).json()["computed_result"]["kind"] == "paired"
    justified = iw.call("reader", "PATCH", path, {"intake_answers": STOP, "justification": "New"})
    assert justified.status_code == 200
    assert justified.json()["computed_result"]["kind"] == "stop"
    assert justified.json()["justification"] == "New"
    assert iw.call("reader2", "PATCH", path, {"title": "Mine"}).status_code == 404
    assert iw.call("writer", "PATCH", path, {"title": "Mine"}).status_code == 403


def test_accepted_and_declined_proposals_cannot_be_edited(iw: IW) -> None:
    accepted = iw.submit(iw.draft(intake_answers=TECH)).json()
    iw.call("writer", "POST", f"/{accepted['id']}/accept")
    declined = iw.submit(iw.draft(intake_answers=TECH)).json()
    iw.call("writer", "POST", f"/{declined['id']}/decline", {"reason": "No"})
    for row in (accepted, declined):
        assert iw.call("reader", "PATCH", f"/{row['id']}", {"title": "Late"}).status_code == 409


@pytest.mark.parametrize("status", ["draft", "submitted", "withdrawn"])
def test_proposer_deletes_an_open_or_withdrawn_proposal(iw: IW, status: str) -> None:
    draft = iw.draft(intake_answers=TECH)
    path = f"/{draft['id']}"
    if status != "draft":
        iw.submit(draft)
    if status == "withdrawn":
        iw.call("reader", "POST", f"{path}/withdraw")
    shown = iw.call("reader", "GET", path).json()
    assert (shown["status"], shown["permissions"]["can_delete"]) == (status, True)
    assert iw.call("reader2", "DELETE", path).status_code == 404
    if status != "draft":
        assert iw.call("writer", "GET", path).json()["permissions"]["can_delete"] is False
        assert iw.call("writer", "DELETE", path).status_code == 403
        assert iw.call("admin", "DELETE", path).status_code == 403
    response = iw.call("reader", "DELETE", path)
    assert response.status_code == 204
    assert iw.call("reader", "GET", path).status_code == 404
    assert iw.session.exec(select(ProjectProposal)).all() == []


def test_accepted_and_declined_proposals_cannot_be_deleted(iw: IW) -> None:
    accepted = iw.submit(iw.draft(intake_answers=TECH)).json()
    iw.call("writer", "POST", f"/{accepted['id']}/accept")
    declined = iw.submit(iw.draft(intake_answers=TECH)).json()
    iw.call("writer", "POST", f"/{declined['id']}/decline", {"reason": "No"})
    for row in (accepted, declined):
        path = f"/{row['id']}"
        assert iw.call("reader", "GET", path).json()["permissions"]["can_delete"] is False
        assert iw.call("reader", "DELETE", path).status_code == 409
        assert iw.call("admin", "DELETE", path).status_code == 403
    assert len(iw.session.exec(select(ProjectProposal)).all()) == 2


def test_deleting_a_resubmission_frees_the_declined_proposal(iw: IW) -> None:
    declined = iw.submit(iw.draft(intake_answers=TECH)).json()
    path = f"/{declined['id']}"
    iw.call("writer", "POST", f"{path}/decline", {"reason": "No"})
    fresh = iw.call("reader", "POST", f"{path}/resubmit").json()
    assert iw.call("reader", "GET", path).json()["next_id"] == fresh["id"]
    assert iw.call("reader", "DELETE", f"/{fresh['id']}").status_code == 204
    old = iw.call("reader", "GET", path).json()
    assert old["next_id"] is None
    assert old["permissions"]["can_resubmit"] is True


def test_method_files_keep_the_intake_settings(session: Session) -> None:
    data = deck_definition()
    data["intake"] |= {"mode": "direct", "who_may_start": "writer"}
    publish_deck(session)
    method = method_service.get_method(session, "deck")
    draft = method_service.save_draft(session, method, method_service.parse_document(data))
    assert method_service.stored_definition(draft).intake is not None
    published = method_service.publish_version(session, method, draft.version)
    exported = method_service.parse_document(method_service.export_document(published, "0.9.3"))
    assert exported.intake is not None
    assert (exported.intake.mode, exported.intake.who_may_start) == ("direct", "writer")
    again = method_service.import_definition(session, exported, publish=True)
    assert method_service.definition_json(again) == method_service.definition_json(published)

    plain = method_service.parse_document(deck_definition())
    assert plain.intake is not None
    assert (plain.intake.mode, plain.intake.who_may_start) == ("validated", "reader")
    wrong = deck_definition()
    wrong["intake"]["mode"] = "instant"
    with pytest.raises(method_service.MethodSchemaError):
        method_service.parse_document(wrong)


def test_an_intake_with_only_settings_is_valid() -> None:
    data = loop_definition()
    data["intake"] = {"mode": "direct"}
    issues = validate_definition(method_service.parse_document(data))
    assert [i for i in issues if i.severity == "error"] == []
    data["intake"] = {"mode": "direct", "questions": [{"key": "q", "text": "Q?"}]}
    issues = validate_definition(method_service.parse_document(data))
    assert "intake_no_default" in {i.code for i in issues}


DIVISIONS = [
    {"key": "onshore", "label": "Onshore"},
    {"key": "offshore", "label": "Offshore"},
]


def set_division_field(session: Session, mode: str = "validated", kind: str = "select") -> None:
    """Publish a new deck version with a ``division`` field of ``kind``."""
    definition = deck_definition()
    definition["intake"] |= {"mode": mode, "who_may_start": "reader"}
    field: dict[str, Any] = {"key": "division", "label": "Division", "type": kind}
    if kind == "select":
        field["options"] = DIVISIONS
    definition["fields"].append(field)
    method_service.import_definition(
        session, method_service.parse_document(definition), publish=True
    )


def test_intake_endpoint_describes_the_division_field(iw: IW) -> None:
    set_intake(iw.session, "direct")
    deck = {m["key"]: m for m in iw.call("reader", "GET", "/intake").json()["methods"]}["deck"]
    assert deck["division_field"] is None

    set_division_field(iw.session, "direct")
    deck = {m["key"]: m for m in iw.call("reader", "GET", "/intake").json()["methods"]}["deck"]
    assert deck["division_field"]["label"] == "Division"
    assert deck["division_field"]["options"] == DIVISIONS

    set_division_field(iw.session, "direct", kind="text")
    deck = {m["key"]: m for m in iw.call("reader", "GET", "/intake").json()["methods"]}["deck"]
    assert deck["division_field"] is None


def test_direct_intake_writes_the_division_label_and_the_method_field(iw: IW) -> None:
    set_division_field(iw.session, "direct")
    draft = iw.draft(intake_answers=TECH, division="offshore")
    assert draft["division"] == "Offshore"
    body = iw.submit(draft).json()
    project = svc.get_project(iw.session, body["project_identifier"])
    assert project.division == "Offshore"
    assert svc.loads(project.field_values)["division"] == "offshore"


def test_accepted_proposal_writes_the_division_field_on_every_project(iw: IW) -> None:
    set_division_field(iw.session, "validated")
    draft = iw.draft(intake_answers=PAIRED, division="Onshore")
    submitted = iw.submit(draft).json()
    body = iw.call("writer", "POST", f"/{submitted['id']}/accept").json()
    for identifier in (body["project_identifier"], body["second_project_identifier"]):
        project = svc.get_project(iw.session, identifier)
        assert project.division == "Onshore"
        assert svc.loads(project.field_values)["division"] == "onshore"


def test_a_division_outside_the_options_is_refused(iw: IW) -> None:
    set_division_field(iw.session, "direct")
    response = iw.call(
        "reader", "POST", "", {"title": "T", "method_key": "deck", "division": "Moon base"}
    )
    assert response.status_code == 422, response.text


def test_a_draft_keeps_a_division_it_already_holds(iw: IW) -> None:
    set_intake(iw.session, "direct")
    draft = iw.draft(division="Grid")
    set_division_field(iw.session, "direct")
    path = f"/{draft['id']}"
    kept = iw.call("reader", "PATCH", path, {"title": "Better sensors", "division": "Grid"})
    assert kept.status_code == 200, kept.text
    assert kept.json()["division"] == "Grid"
    other = iw.call("reader", "PATCH", path, {"division": "Moon base"})
    assert other.status_code == 422, other.text


def test_without_a_division_field_the_free_text_stays(iw: IW) -> None:
    set_intake(iw.session, "direct")
    body = iw.submit(iw.draft(intake_answers=TECH, division="Grid")).json()
    project = svc.get_project(iw.session, body["project_identifier"])
    assert project.division == "Grid"
    assert "division" not in svc.loads(project.field_values)


@pytest.mark.parametrize("mode", ["validated", "direct"])
def test_paired_projects_both_hold_the_business_owner_role(iw: IW, mode: str) -> None:
    set_intake(iw.session, mode)
    draft = iw.draft(intake_answers=PAIRED, business_owner_person_id=str(iw.person.id))
    body = iw.submit(draft).json()
    if mode == "validated":
        body = iw.call("writer", "POST", f"/{body['id']}/accept").json()
    for identifier in (body["project_identifier"], body["second_project_identifier"]):
        project = svc.get_project(iw.session, identifier)
        rows = iw.session.exec(
            select(ProjectRoleAssignment).where(ProjectRoleAssignment.project_id == project.id)
        ).all()
        assert [(r.role_key, r.person_id) for r in rows] == [("business-owner", iw.person.id)]
        assert project.business_owner_name == "Bea Owner"


def test_a_typed_business_owner_name_becomes_the_role_holder(iw: IW) -> None:
    set_intake(iw.session, "direct")
    draft = iw.draft(intake_answers=TECH, business_owner_name="Chris Typed")
    body = iw.submit(draft).json()
    project = svc.get_project(iw.session, body["project_identifier"])
    rows = iw.session.exec(
        select(ProjectRoleAssignment).where(ProjectRoleAssignment.project_id == project.id)
    ).all()
    assert [(r.role_key, r.name) for r in rows] == [("business-owner", "Chris Typed")]
