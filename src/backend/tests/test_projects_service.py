"""Projects: identifiers, editing rules, checkpoint outcomes, status rules and staleness."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from datetime import date, timedelta

import pytest
from sqlmodel import Session, select

from app.auth import synthetic_admin
from app.models.project import (
    CheckpointAttempt,
    Project,
    ProjectAction,
    ProjectCounter,
    ProjectEvent,
)
from app.models.user import User, UserRole
from app.services import grants
from app.services import methods as method_service
from app.services import project_checkpoints as cp
from app.services import project_views as views
from app.services import projects as svc
from app.services.projects import (
    ActionInput,
    Definitions,
    ProjectConflictError,
    ProjectForbiddenError,
    ProjectInputError,
    TechnologyInput,
)
from app.time_utils import now_utc
from tests.project_helpers import LOOP_KEY, new_project, pass_check, publish_loop, technology

MakeUser = Callable[..., tuple[User, str]]


@pytest.fixture
def writer(session: Session, make_user: MakeUser) -> User:
    publish_loop(session)
    return make_user(role=UserRole.Writer, first_name="Wanda", last_name="Writer")[0]


def _decide(
    session: Session, project: Project, actor: User, checkpoint: str, outcome: str, **kw: object
) -> CheckpointAttempt:
    data = cp.DecisionInput(outcome_key=outcome, **kw)  # type: ignore[arg-type]
    return cp.record_decision(session, project, actor, Definitions(session), checkpoint, data)


def _events(session: Session, project: Project) -> list[str]:
    rows = session.exec(select(ProjectEvent).where(ProjectEvent.project_id == project.id)).all()
    return [row.kind for row in rows]


def test_create_starts_active_in_the_first_phase_and_makes_the_creator_owner(
    session: Session, writer: User
) -> None:
    project = new_project(session, writer, track_key="alpha", field_values={"size": "s"})

    assert project.identifier == "TST-0001"
    assert (project.phase_key, project.status, project.track_key) == ("start", "active", "alpha")
    assert grants.user_level(session, "project", project.id, writer) == "owner"
    assert _events(session, project) == ["created"]
    assert svc.loads(project.field_values) == {"size": "s"}


def test_identifiers_are_sequential_per_prefix(session: Session, writer: User) -> None:
    publish_loop(session, key="other", prefix="ALT")
    first = new_project(session, writer)
    second = new_project(session, writer)
    third = new_project(session, writer, method_key="other")

    assert [first.identifier, second.identifier, third.identifier] == [
        "TST-0001",
        "TST-0002",
        "ALT-0001",
    ]
    counter = session.get(ProjectCounter, "TST")
    assert counter is not None and counter.next_value == 3


def test_identifier_skips_numbers_already_taken(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    counter = session.get(ProjectCounter, "TST")
    assert counter is not None
    counter.next_value = 1
    session.add(counter)
    session.commit()

    again = new_project(session, writer)

    assert (project.identifier, again.identifier) == ("TST-0001", "TST-0002")


def test_identifier_collision_is_retried(
    session: Session, writer: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    new_project(session, writer)
    counter = session.get(ProjectCounter, "TST")
    assert counter is not None
    counter.next_value = 1
    session.add(counter)
    session.commit()
    real = svc._identifier_taken
    calls = {"n": 0}

    def racy(session: Session, identifier: str) -> bool:
        calls["n"] += 1
        return False if calls["n"] == 1 else real(session, identifier)

    monkeypatch.setattr(svc, "_identifier_taken", racy)

    project = new_project(session, writer, title="Second")

    assert project.identifier == "TST-0002"
    assert len(session.exec(select(Project)).all()) == 2


def test_only_writers_and_admins_create(session: Session, make_user: MakeUser) -> None:
    publish_loop(session)
    reader = make_user(role=UserRole.Reader)[0]
    with pytest.raises(ProjectForbiddenError):
        new_project(session, reader)
    admin_project = new_project(session, synthetic_admin())
    assert admin_project.identifier == "TST-0001"
    assert grants.list_grants(session, "project", admin_project.id) == []


def test_create_picks_the_only_published_method_and_checks_input(
    session: Session, writer: User
) -> None:
    project = svc.create_project(session, writer, svc.ProjectInput(title="Default"))
    assert method_service.get_method(session, LOOP_KEY).id == project.method_id

    with pytest.raises(ProjectInputError):
        new_project(session, writer, track_key="gamma")
    with pytest.raises(ProjectInputError):
        new_project(session, writer, field_values={"size": "xl"})
    with pytest.raises(ProjectInputError):
        new_project(session, writer, field_values={"unknown": 1})
    publish_loop(session, key="other", prefix="ALT")
    with pytest.raises(ProjectInputError):
        svc.create_project(session, writer, svc.ProjectInput(title="Which one?"))


def test_a_writer_without_a_grant_cannot_edit(
    session: Session, writer: User, make_user: MakeUser
) -> None:
    project = new_project(session, writer)
    other_writer = make_user(role=UserRole.Writer)[0]
    reader = make_user(role=UserRole.Reader)[0]
    defs = Definitions(session)

    with pytest.raises(ProjectForbiddenError):
        svc.update_project(session, project, other_writer, {"title": "Mine now"}, defs)

    svc.add_editor(session, project, writer, reader.id)
    svc.update_project(session, project, reader, {"title": "Edited by a reader"}, defs)
    assert project.title == "Edited by a reader"
    with pytest.raises(ProjectForbiddenError):
        svc.add_editor(session, project, reader, other_writer.id)


def test_ownership_transfer_keeps_the_old_owner_as_editor(
    session: Session, writer: User, make_user: MakeUser
) -> None:
    project = new_project(session, writer)
    reader = make_user(role=UserRole.Reader)[0]

    svc.transfer_owner(session, project, writer, reader.id)

    assert grants.user_level(session, "project", project.id, reader) == "owner"
    assert grants.user_level(session, "project", project.id, writer) == "editor"
    with pytest.raises(ProjectConflictError):
        svc.remove_editor(session, project, reader, reader.id)


def test_at_most_five_technologies_with_a_relevance_line(session: Session, writer: User) -> None:
    techs = [technology(session, f"Tech {i}") for i in range(6)]
    project = new_project(
        session, writer, technologies=tuple(TechnologyInput(t.id, "Why") for t in techs[:5])
    )

    with pytest.raises(ProjectConflictError):
        svc.link_technology(session, project, writer, TechnologyInput(techs[5].id, "Sixth"))
    with pytest.raises(ProjectConflictError):
        svc.link_technology(session, project, writer, TechnologyInput(techs[0].id, "Again"))
    with pytest.raises(ProjectConflictError):
        new_project(
            session, writer, technologies=tuple(TechnologyInput(t.id, "Why") for t in techs)
        )
    other = new_project(session, writer, title="Other")
    with pytest.raises(ProjectInputError):
        svc.link_technology(session, other, writer, TechnologyInput(techs[0].id, "  "))


def test_links_accept_http_and_https_only(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    svc.add_link(session, project, writer, label="Plan", url="https://example.org/plan")
    for bad in ("javascript:alert(1)", "ftp://example.org", "/relative"):
        with pytest.raises(ProjectInputError):
            svc.add_link(session, project, writer, label="Bad", url=bad)


def test_steps_can_be_filled_in_any_order_with_warnings(session: Session, writer: User) -> None:
    project = new_project(session, writer, track_key="alpha")
    defs = Definitions(session)

    warnings = svc.update_step(session, project, writer, defs, "c1", done=True)
    assert any("belongs to phase" in w for w in warnings)
    warnings = svc.update_step(session, project, writer, defs, "s2", done=True)
    assert any("track" in w for w in warnings)
    svc.update_step(
        session, project, writer, defs, "s1", deliverables={"d1": "https://example.org/plan"}
    )
    with pytest.raises(ProjectInputError):
        svc.update_step(session, project, writer, defs, "s1", deliverables={"d1": "not a url"})

    progress = svc.loads(project.progress)
    assert progress["c1"]["done"] is True
    assert progress["s1"]["deliverables"] == {"d1": "https://example.org/plan"}


def test_steps_and_checkpoints_follow_track_and_paths(session: Session, writer: User) -> None:
    alpha = new_project(session, writer, track_key="alpha")
    beta = new_project(session, writer, track_key="beta")

    alpha_steps = views.project_detail(session, alpha, writer)["current_phase"]["steps"]
    beta_steps = views.project_detail(session, beta, writer)["current_phase"]["steps"]
    assert [s["key"] for s in alpha_steps] == ["s1"]
    assert [s["key"] for s in beta_steps] == ["s1", "s2"]

    pass_check(session, alpha, writer)
    _decide(session, alpha, writer, "a-gate", "go-buy")
    detail = views.project_detail(session, alpha, writer)
    assert alpha.phase_key == "build"
    assert detail["paths"] == {"way": "buy"}
    assert [s["key"] for s in detail["current_phase"]["steps"]] == ["b-buy"]
    assert [c["key"] for c in detail["current_phase"]["checkpoints"]] == ["b-gate-buy"]
    assert detail["next_checkpoint"]["key"] == "b-gate-buy"


def test_advance_at_a_phase_end_moves_to_the_next_phase(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    pass_check(session, project, writer)
    attempt = _decide(session, project, writer, "a-gate", "go", decision_date=date(2026, 11, 30))

    assert (project.phase_key, project.status) == ("build", "active")
    assert (attempt.phase_before, attempt.phase_after) == ("start", "build")
    assert (attempt.phase_before_label, attempt.phase_after_label) == ("Start", "Build")
    assert attempt.decision_date == date(2026, 11, 30)
    assert attempt.checkpoint_label == "Start gate" and attempt.outcome_label == "Go"
    assert attempt.admin_override is False
    assert "decision_recorded" in _events(session, project)


def test_advance_after_a_step_stays_in_the_phase(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    _decide(session, project, writer, "a-check", "ok")

    detail = views.project_detail(session, project, writer)
    assert project.phase_key == "start"
    checks = {c["key"]: c["passed"] for c in detail["current_phase"]["checkpoints"]}
    assert checks == {"a-check": True, "a-gate": False}
    assert detail["next_checkpoint"]["key"] == "a-gate"


def test_stay_changes_nothing(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    _decide(session, project, writer, "a-check", "revise")
    assert (project.phase_key, project.status) == ("start", "active")


def test_hold_needs_a_rationale(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    with pytest.raises(ProjectInputError):
        _decide(session, project, writer, "a-gate", "hold")
    _decide(session, project, writer, "a-gate", "hold", rationale="Waiting for budget")
    assert (project.status, project.status_reason) == ("on_hold", "Waiting for budget")


def test_return_goes_back_and_keeps_the_path(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    pass_check(session, project, writer)
    _decide(session, project, writer, "a-gate", "go-buy")
    _decide(session, project, writer, "b-gate-buy", "back")

    assert (project.phase_key, project.status) == ("start", "active")
    assert svc.loads(project.paths) == {"way": "buy"}


def test_stop_needs_reason_and_lesson(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    with pytest.raises(ProjectInputError):
        _decide(session, project, writer, "a-gate", "stop", rationale="No value")
    _decide(
        session,
        project,
        writer,
        "a-gate",
        "stop",
        rationale="No value",
        stop_reason="No business case",
        lesson_learned="Ask the business owner earlier",
    )
    assert (project.status, project.end_state_key) == ("stopped", "stopped")
    assert project.lesson_learned == "Ask the business owner earlier"
    with pytest.raises(ProjectConflictError):
        _decide(session, project, writer, "a-check", "ok")


def test_complete_ends_the_project(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    pass_check(session, project, writer)
    _decide(session, project, writer, "a-gate", "go")
    cp.advance(session, project, writer, Definitions(session), "No gate in build")
    assert project.phase_key == "close"
    _decide(session, project, writer, "c-gate", "done")
    assert (project.status, project.end_state_key) == ("completed", "completed")


def test_conditions_become_actions(session: Session, writer: User, make_user: MakeUser) -> None:
    project = new_project(session, writer)
    owner = make_user(role=UserRole.Reader, first_name="Ole", last_name="Owner")[0]
    with pytest.raises(ProjectInputError):
        _decide(session, project, writer, "a-check", "ok", conditions=(ActionInput(text="x"),))
    pass_check(session, project, writer)
    attempt = _decide(
        session,
        project,
        writer,
        "a-gate",
        "go",
        conditions=(
            ActionInput(text="Involve security", owner_user_id=owner.id, due_date=date.today()),
        ),
    )

    action = session.exec(select(ProjectAction)).one()
    assert (action.kind, action.source_attempt_id, action.owner_name) == (
        "condition",
        attempt.id,
        "Ole Owner",
    )


def test_checkpoint_outside_the_current_phase_is_refused(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    with pytest.raises(ProjectConflictError):
        _decide(session, project, writer, "c-gate", "done")


def test_authority_checkpoints_need_an_admin_record(
    session: Session, writer: User, make_user: MakeUser
) -> None:
    project = new_project(session, writer)
    pass_check(session, project, writer)
    _decide(session, project, writer, "a-gate", "go-build")
    with pytest.raises(ProjectConflictError, match="needs a decision by its authority"):
        _decide(session, project, writer, "b-gate-build", "go")
    admin = make_user(role=UserRole.Admin)[0]
    with pytest.raises(ProjectInputError):
        _decide(session, project, admin, "b-gate-build", "go")

    attempt = _decide(session, project, admin, "b-gate-build", "go", on_behalf="Board, 4 Dec")

    assert attempt.admin_override is True
    assert (attempt.on_behalf, attempt.authority_key, attempt.authority_label) == (
        "Board, 4 Dec",
        "board",
        "Board",
    )
    assert project.phase_key == "close"


def test_supersede_applies_the_new_effect_from_the_current_state(
    session: Session, writer: User
) -> None:
    project = new_project(session, writer)
    pass_check(session, project, writer)
    first = _decide(session, project, writer, "a-gate", "go")
    assert project.phase_key == "build"

    second = _decide(
        session, project, writer, "a-gate", "hold", rationale="Wrong call", supersedes_id=first.id
    )

    assert second.supersedes_id == first.id
    assert (project.phase_key, project.status) == ("build", "on_hold")
    with pytest.raises(ProjectConflictError):
        _decide(session, project, writer, "a-gate", "go", supersedes_id=first.id)
    detail = views.project_detail(session, project, writer)
    by_id = {d["id"]: d for d in detail["decisions"]}
    assert by_id[first.id]["superseded_by_id"] == second.id
    assert session.get(CheckpointAttempt, first.id) is not None
    assert "decision_superseded" in _events(session, project)


def test_only_the_latest_decision_can_be_superseded(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    first = _decide(session, project, writer, "a-check", "revise")
    _decide(session, project, writer, "a-check", "ok")
    with pytest.raises(ProjectConflictError, match="latest"):
        _decide(session, project, writer, "a-check", "ok", supersedes_id=first.id)


def test_advance_without_checkpoint_only_where_none_applies(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    defs = Definitions(session)
    with pytest.raises(ProjectConflictError):
        cp.advance(session, project, writer, defs)
    pass_check(session, project, writer)
    _decide(session, project, writer, "a-gate", "go")
    attempt = cp.advance(session, project, writer, defs)
    assert (attempt.kind, attempt.phase_before, attempt.phase_after) == (
        "advance",
        "build",
        "close",
    )
    assert "phase_advanced" in _events(session, project)


def test_hold_resume_stop_and_reopen_rules(
    session: Session, writer: User, make_user: MakeUser
) -> None:
    project = new_project(session, writer)
    defs = Definitions(session)
    reader = make_user(role=UserRole.Reader)[0]
    svc.add_editor(session, project, writer, reader.id)

    svc.hold(session, project, reader, "Budget")
    with pytest.raises(ProjectConflictError):
        svc.hold(session, project, reader, "Again")
    svc.resume(session, project, reader)
    svc.stop(session, project, reader, defs, reason="No value", lesson_learned="Check earlier")
    assert (project.status, project.end_state_key) == ("stopped", "stopped")

    with pytest.raises(ProjectForbiddenError):
        svc.reopen(session, project, reader, "Try again")
    with pytest.raises(ProjectConflictError):
        svc.resume(session, project, reader)
    other_writer = make_user(role=UserRole.Writer)[0]
    svc.reopen(session, project, other_writer, "New funding")
    assert (project.status, project.phase_key, project.end_state_key) == ("active", "start", None)


def test_admin_phase_correction_needs_admin_and_reason(
    session: Session, writer: User, make_user: MakeUser
) -> None:
    project = new_project(session, writer)
    defs = Definitions(session)
    with pytest.raises(ProjectForbiddenError):
        svc.correct_phase(session, project, writer, defs, phase_key="close", reason="Fix")
    admin = make_user(role=UserRole.Admin)[0]
    with pytest.raises(ProjectInputError):
        svc.correct_phase(session, project, admin, defs, phase_key="nowhere", reason="Fix")
    svc.correct_phase(session, project, admin, defs, phase_key="close", reason="Imported late")
    assert project.phase_key == "close"
    assert "admin_correction" in _events(session, project)


def test_stale_after_the_review_period(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    defs = Definitions(session)
    definition = defs.of(project)
    assert svc.is_stale(project, definition) is False

    project.created_at = now_utc() - timedelta(days=31)
    session.add(project)
    session.commit()
    assert svc.is_stale(project, definition) is True

    svc.mark_reviewed(session, project, writer)
    assert svc.is_stale(project, definition) is False
    project.last_reviewed_at = now_utc() - timedelta(days=40)
    project.status = "stopped"
    assert svc.is_stale(project, definition) is False


def test_archived_projects_are_read_only(
    session: Session, writer: User, make_user: MakeUser
) -> None:
    project = new_project(session, writer)
    reader = make_user(role=UserRole.Reader)[0]
    svc.add_editor(session, project, writer, reader.id)
    with pytest.raises(ProjectForbiddenError):
        svc.archive(session, project, reader)
    svc.archive(session, project, writer, "Duplicate")
    with pytest.raises(ProjectConflictError):
        svc.mark_reviewed(session, project, writer)
    with pytest.raises(ProjectForbiddenError):
        svc.unarchive(session, project, writer)
    svc.unarchive(session, project, make_user(role=UserRole.Admin)[0])
    assert project.archived_at is None


def test_field_save_merges_into_the_values_stored_now(session: Session, writer: User) -> None:
    project = new_project(session, writer, field_values={"size": "s"})
    assert svc.loads(project.field_values) == {"size": "s"}
    with Session(session.get_bind()) as other:
        row = other.get(Project, project.id)
        assert row is not None
        row.field_values = svc.dumps({"size": "s", "note": "From another tab"})
        other.add(row)
        other.commit()

    svc.update_project(
        session, project, writer, {"field_values": {"size": "m"}}, Definitions(session)
    )

    assert svc.loads(project.field_values) == {"size": "m", "note": "From another tab"}


def test_every_change_writes_an_event(session: Session, writer: User) -> None:
    tech = technology(session, "Edge AI")
    project = new_project(session, writer)
    defs = Definitions(session)
    svc.update_project(
        session, project, writer, {"summary": "New", "field_values": {"size": "m"}}, defs
    )
    link = svc.link_technology(session, project, writer, TechnologyInput(tech.id, "Core"))
    svc.update_technology(session, project, writer, link.id, "Still core")
    svc.unlink_technology(session, project, writer, link.id)
    action = svc.add_action(session, project, writer, ActionInput(text="Call vendor"))
    svc.close_action(session, project, writer, action.id, "done")
    svc.add_role(session, project, writer, defs, role_key="sponsor", name="Sam Sponsor")

    assert _events(session, project) == [
        "created",
        "fields_updated",
        "updated",
        "technology_linked",
        "technology_updated",
        "technology_unlinked",
        "action_added",
        "action_closed",
        "role_added",
    ]


def test_methods_count_their_projects_and_refuse_deleting(session: Session, writer: User) -> None:
    method = method_service.get_method(session, LOOP_KEY)
    assert method_service.project_count(session, method) == 0
    new_project(session, writer)
    assert method_service.project_count(session, method) == 1
    with pytest.raises(method_service.MethodConflictError):
        method_service.delete_method(session, method)
    assert method_service.archive_method(session, method).archived_at is not None
    publish_loop(session, key="unused", prefix="UNU")
    unused = method_service.get_method(session, "unused")
    method_service.delete_method(session, unused)
    assert method_service.find_method(session, "unused") is None


def test_unknown_relation_target_and_self_relation(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    other = new_project(session, writer, title="Partner")
    with pytest.raises(ProjectInputError):
        svc.add_relation(session, project, writer, to_identifier=project.identifier, kind="paired")
    svc.add_relation(
        session, project, writer, to_identifier=other.identifier.lower(), kind="paired"
    )
    with pytest.raises(ProjectConflictError):
        svc.add_relation(session, project, writer, to_identifier=other.identifier, kind="paired")
    relations = views.project_detail(session, other, writer)["relations"]
    assert [(r["direction"], r["other"]["identifier"]) for r in relations] == [
        ("incoming", project.identifier)
    ]
    assert uuid.UUID(str(relations[0]["id"]))
