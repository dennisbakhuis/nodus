"""Running projects when a method changes: upgrade, defer, migrate, preview and later moves."""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

import pytest
from sqlmodel import Session, select

from app.models.method import Method, MethodVersion
from app.models.project import AttemptStatus, CheckpointAttempt, Project, ProjectEvent
from app.models.user import User, UserRole
from app.services import method_migration as mig
from app.services import methods as method_service
from app.services import project_checkpoints as cp
from app.services import projects as svc
from app.services.method_migration import (
    MappingIncompleteError,
    MigrationMapping,
    MigrationRequiredError,
    Strategy,
)
from app.services.methods import MethodConflictError
from app.services.projects import Definitions
from tests.project_helpers import LOOP_KEY, new_project, pass_check, publish_loop

MakeUser = Callable[..., tuple[User, str]]
Mutate = Callable[[dict[str, Any]], None]

FULL_MAPPING = MigrationMapping(
    phases={"build": "make"}, tracks={"beta": "gamma"}, paths={"buy": "lease"}
)


@pytest.fixture
def writer(session: Session, make_user: MakeUser) -> User:
    publish_loop(session)
    return make_user(role=UserRole.Writer, first_name="Wanda", last_name="Writer")[0]


def _method(session: Session, key: str = LOOP_KEY) -> Method:
    return method_service.get_method(session, key)


def _draft(session: Session, mutate: Mutate, key: str = LOOP_KEY) -> int:
    method = _method(session, key)
    published = method_service.published_of(session, method)
    assert published is not None
    data = json.loads(published.definition)
    mutate(data)
    draft = method_service.save_draft(session, method, method_service.parse_document(data))
    errors = [
        i for i in method_service.version_issues(session, method, draft) if i.severity == "error"
    ]
    assert not errors, errors
    return draft.version


def _relabel(data: dict[str, Any]) -> None:
    data["phases"][0]["label"] = "Kick-off"
    data["phases"][0]["steps"].append({"key": "s3", "label": "New step"})


def _breaking(data: dict[str, Any]) -> None:
    data["tracks"] = [{"key": "alpha", "label": "Alpha"}, {"key": "gamma", "label": "Gamma"}]
    data["phases"][0]["steps"][1]["tracks"] = ["gamma"]
    data["path_groups"][0]["paths"] = [
        {"key": "build", "label": "Build"},
        {"key": "lease", "label": "Lease"},
    ]
    start_gate = data["phases"][0]["checkpoints"][1]
    next(o for o in start_gate["outcomes"] if o["key"] == "go-buy")["sets_path"] = "lease"
    build = data["phases"][1]
    build["key"] = "make"
    build["label"] = "Make"
    build["steps"][1]["paths"] = ["lease"]
    build["checkpoints"][0]["paths"] = ["lease"]
    data["fields"][0] = {"key": "size", "label": "Size", "type": "number"}
    data["fields"][1]["required_from_phase"] = "make"


def _publish(session: Session, number: int, **kwargs: Any) -> mig.MigrationResult:
    _, result = method_service.publish_with_migration(session, _method(session), number, **kwargs)
    return result


def _version(session: Session, project: Project) -> int:
    session.refresh(project)
    row = session.get(MethodVersion, project.method_version_id)
    assert row is not None
    return row.version


def _events(session: Session, project: Project, kind: str) -> list[ProjectEvent]:
    return list(
        session.exec(
            select(ProjectEvent)
            .where(ProjectEvent.project_id == project.id)
            .where(ProjectEvent.kind == kind)
        ).all()
    )


def _open_attempt(session: Session, project: Project) -> CheckpointAttempt:
    attempt = CheckpointAttempt(
        project_id=project.id,
        checkpoint_key="a-gate",
        method_version_id=project.method_version_id,
        status=AttemptStatus.Open.value,
    )
    session.add(attempt)
    session.commit()
    return attempt


def _close(session: Session, attempt: CheckpointAttempt) -> None:
    attempt.status = AttemptStatus.Withdrawn.value
    session.add(attempt)
    session.commit()


def _end(session: Session, project: Project, status: str) -> None:
    project.status = status
    session.add(project)
    session.commit()


def _in_build_on_buy(session: Session, writer: User, title: str = "Buyer") -> Project:
    project = new_project(session, writer, title, track_key="beta", field_values={"size": "s"})
    svc.update_step(session, project, writer, Definitions(session), "s1", done=True)
    pass_check(session, project, writer)
    cp.record_decision(
        session,
        project,
        writer,
        Definitions(session),
        "a-gate",
        cp.DecisionInput(outcome_key="go-buy"),
    )
    session.refresh(project)
    assert (project.phase_key, svc.loads(project.paths)) == ("build", {"way": "buy"})
    return project


def test_compatible_publish_upgrades_running_projects_with_events(
    session: Session, writer: User
) -> None:
    active = new_project(session, writer, "Active")
    held = new_project(session, writer, "Held")
    svc.hold(session, held, writer, "Waiting for budget")
    stopped = new_project(session, writer, "Stopped")
    _end(session, stopped, "stopped")
    completed = new_project(session, writer, "Completed")
    _end(session, completed, "completed")

    result = _publish(session, _draft(session, _relabel), change_summary="Clearer labels")

    assert result.strategy is Strategy.Upgrade
    assert sorted(result.upgraded) == sorted([active.identifier, held.identifier])
    assert (_version(session, active), _version(session, held)) == (2, 2)
    assert (_version(session, stopped), _version(session, completed)) == (1, 1)
    events = _events(session, active, mig.UPGRADED_EVENT)
    assert [e.summary for e in events] == ["Upgraded to version 2: Clearer labels"]
    assert json.loads(events[0].detail)["from_version"] == 1
    assert not _events(session, stopped, mig.UPGRADED_EVENT)
    published = method_service.published_of(session, _method(session))
    assert published is not None
    assert published.change_summary == "Clearer labels\n\nRunning projects: 2 upgraded."


def _help_only(data: dict[str, Any]) -> None:
    data["meta"]["overview"] = "How this process works."
    data["meta"]["editor_note"] = "Check with the board before changing the gate."
    data["phases"][0]["help"] = "What this phase is for."
    data["phases"][0]["steps"][0]["help"] = "What done looks like."
    data["phases"][0]["checkpoints"][0]["help"] = "Who to ask."


def test_help_only_publish_upgrades_running_projects(session: Session, writer: User) -> None:
    project = new_project(session, writer)

    result = _publish(session, _draft(session, _help_only), change_summary="Help added")

    assert result.strategy is Strategy.Upgrade
    assert result.upgraded == [project.identifier]
    assert _version(session, project) == 2
    assert [e.summary for e in _events(session, project, mig.UPGRADED_EVENT)] == [
        "Upgraded to version 2: Help added"
    ]


def test_open_attempt_defers_the_upgrade_until_it_closes(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    attempt = _open_attempt(session, project)

    result = _publish(session, _draft(session, _relabel))

    assert result.waiting == [project.identifier]
    assert _version(session, project) == 1
    assert len(_events(session, project, mig.PENDING_EVENT)) == 1
    assert mig.upgrade_if_possible(session, project) is False

    _close(session, attempt)
    assert mig.upgrade_if_possible(session, project, writer) is True
    session.commit()
    assert _version(session, project) == 2
    assert _events(session, project, mig.UPGRADED_EVENT)[0].actor_name == "Wanda Writer"
    assert mig.upgrade_if_possible(session, project) is False


def test_pending_upgrade_follows_a_second_compatible_publish(
    session: Session, writer: User
) -> None:
    project = new_project(session, writer)
    attempt = _open_attempt(session, project)
    _publish(session, _draft(session, _relabel))

    def again(data: dict[str, Any]) -> None:
        data["phases"][0]["label"] = "Start again"

    result = _publish(session, _draft(session, again))

    assert result.waiting == [project.identifier]
    _close(session, attempt)
    assert mig.upgrade_if_possible(session, project) is True
    assert _version(session, project) == 3


def test_projects_without_a_pending_event_are_not_upgraded_lazily(
    session: Session, writer: User
) -> None:
    project = new_project(session, writer)
    _publish(session, _draft(session, _relabel), strategy=Strategy.NewProjectsOnly)

    assert _version(session, project) == 1
    assert mig.upgrade_if_possible(session, project) is False


def test_breaking_publish_without_strategy_is_refused_and_nothing_changes(
    session: Session, writer: User
) -> None:
    project = new_project(session, writer)
    number = _draft(session, _breaking)

    with pytest.raises(MigrationRequiredError) as caught:
        _publish(session, number)

    assert not caught.value.preview.comparison.compatible
    assert caught.value.preview.would_move == [project.identifier]
    published = method_service.published_of(session, _method(session))
    assert published is not None and published.version == 1
    assert method_service.get_version(session, _method(session), number).status == "draft"


def test_breaking_publish_without_running_projects_needs_no_strategy(
    session: Session, writer: User
) -> None:
    project = new_project(session, writer)
    _end(session, project, "stopped")

    result = _publish(session, _draft(session, _breaking))

    assert result.strategy is Strategy.NewProjectsOnly
    assert _version(session, project) == 1


def test_new_projects_only_keeps_existing_projects(session: Session, writer: User) -> None:
    project = new_project(session, writer)

    result = _publish(session, _draft(session, _breaking), strategy=Strategy.NewProjectsOnly)

    assert (result.upgraded, result.migrated, result.waiting) == ([], [], [])
    assert _version(session, project) == 1
    assert not _events(session, project, mig.MIGRATED_EVENT)
    published = method_service.published_of(session, _method(session))
    assert published is not None
    assert published.change_summary == "Running projects: 1 kept on version 1."
    fresh = new_project(session, writer, "Fresh")
    assert _version(session, fresh) == 2


def test_migrate_maps_phase_track_and_path_and_keeps_progress_values_and_decisions(
    session: Session, writer: User
) -> None:
    moved = _in_build_on_buy(session, writer)
    plain = new_project(session, writer, "Plain", track_key="alpha")
    stopped = _in_build_on_buy(session, writer, "Stopped")
    _end(session, stopped, "stopped")
    decision = session.exec(
        select(CheckpointAttempt)
        .where(CheckpointAttempt.project_id == moved.id)
        .where(CheckpointAttempt.checkpoint_key == "a-gate")
    ).one()
    progress_before = svc.loads(moved.progress)

    result = _publish(
        session,
        _draft(session, _breaking),
        strategy=Strategy.Migrate,
        mapping=FULL_MAPPING,
    )

    assert sorted(result.migrated) == sorted([moved.identifier, plain.identifier])
    session.refresh(moved)
    assert _version(session, moved) == 2
    assert (moved.phase_key, moved.track_key) == ("make", "gamma")
    assert svc.loads(moved.paths) == {"way": "lease"}
    assert svc.loads(moved.progress) == progress_before
    assert svc.loads(moved.field_values) == {"size@v1": "s"}
    event = _events(session, moved, mig.MIGRATED_EVENT)[0]
    assert event.summary == "Migrated from version 1 to version 2"
    detail = json.loads(event.detail)
    assert detail["phase"] == ["build", "make"]
    assert detail["track"] == ["beta", "gamma"]
    assert detail["paths"] == {"buy": "lease"}
    assert detail["fields_set_aside"] == ["size"]
    session.refresh(decision)
    assert (decision.phase_after, decision.status) == ("build", "decided")
    assert decision.method_version_id != moved.method_version_id
    assert _version(session, plain) == 2
    assert (_version(session, stopped), stopped.phase_key) == (1, "build")


def test_migrate_can_clear_a_track_and_a_path(session: Session, writer: User) -> None:
    moved = _in_build_on_buy(session, writer)
    mapping = MigrationMapping(phases={"build": "make"}, tracks={"beta": None}, paths={"buy": None})

    _publish(session, _draft(session, _breaking), strategy=Strategy.Migrate, mapping=mapping)

    session.refresh(moved)
    assert (moved.track_key, svc.loads(moved.paths)) == (None, {})


def test_migrate_with_missing_mapping_lists_what_is_missing(session: Session, writer: User) -> None:
    moved = _in_build_on_buy(session, writer)
    number = _draft(session, _breaking)
    mapping = MigrationMapping(phases={"build": "nowhere"}, tracks={"beta": "gamma"})

    with pytest.raises(MappingIncompleteError) as caught:
        _publish(session, number, strategy=Strategy.Migrate, mapping=mapping)

    error = caught.value
    assert [(n.key, n.projects) for n in error.paths] == [("buy", [moved.identifier])]
    assert error.paths[0].group_key == "way"
    assert error.phases == [] and error.tracks == []
    assert any("nowhere" in text for text in error.invalid)
    assert method_service.get_version(session, _method(session), number).status == "draft"
    assert _version(session, moved) == 1


def test_a_failure_while_moving_projects_rolls_everything_back(
    session: Session, writer: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    first = new_project(session, writer, "First")
    second = new_project(session, writer, "Second")
    number = _draft(session, _relabel)
    real_apply = mig._apply
    calls: list[str] = []

    def failing(*args: Any, **kwargs: Any) -> None:
        calls.append("x")
        if len(calls) == 2:
            raise RuntimeError("disk full")
        real_apply(*args, **kwargs)

    monkeypatch.setattr(mig, "_apply", failing)

    with pytest.raises(RuntimeError):
        _publish(session, number)

    method = _method(session)
    published = method_service.published_of(session, method)
    assert published is not None and published.version == 1
    assert method_service.get_version(session, method, number).status == "draft"
    assert (_version(session, first), _version(session, second)) == (1, 1)
    assert not _events(session, first, mig.UPGRADED_EVENT)


def test_publish_preview_counts_and_needs(session: Session, writer: User) -> None:
    moved = _in_build_on_buy(session, writer)
    waiting = new_project(session, writer, "Waiting", track_key="beta")
    _open_attempt(session, waiting)
    stopped = new_project(session, writer, "Stopped")
    _end(session, stopped, "stopped")

    preview = mig.publish_preview(session, _method(session), _draft(session, _breaking))

    assert preview.from_version is not None and preview.from_version.version == 1
    assert preview.to_version.version == 2
    assert preview.strategy_required
    assert preview.running_by_version == [(1, 2)]
    assert [p.identifier for p in preview.candidates] == sorted(
        [moved.identifier, waiting.identifier]
    )
    assert preview.would_move == [moved.identifier]
    assert [(w.project.identifier, w.attempts) for w in preview.waiting] == [
        (waiting.identifier, [("a-gate", "open")])
    ]
    assert [(n.key, n.label, n.projects) for n in preview.needs_phases] == [
        ("build", "Build", [moved.identifier])
    ]
    assert sorted(preview.needs_tracks[0].projects) == sorted(
        [moved.identifier, waiting.identifier]
    )
    assert [n.key for n in preview.fields_set_aside] == ["size"]


def test_publish_preview_needs_a_draft(session: Session, writer: User) -> None:
    with pytest.raises(MethodConflictError):
        mig.publish_preview(session, _method(session), 1)


def test_waiting_project_gets_the_stored_mapping_when_its_attempt_closes(
    session: Session, writer: User
) -> None:
    project = _in_build_on_buy(session, writer)
    attempt = _open_attempt(session, project)

    result = _publish(
        session, _draft(session, _breaking), strategy=Strategy.Migrate, mapping=FULL_MAPPING
    )

    assert result.waiting == [project.identifier]
    assert _version(session, project) == 1
    _close(session, attempt)
    assert mig.upgrade_if_possible(session, project) is True
    session.commit()
    session.refresh(project)
    assert (project.phase_key, project.track_key) == ("make", "gamma")
    assert _version(session, project) == 2


def test_later_migration_of_a_version_and_of_one_project(session: Session, writer: User) -> None:
    first = _in_build_on_buy(session, writer, "First")
    second = _in_build_on_buy(session, writer, "Second")
    held_back = _in_build_on_buy(session, writer, "Held back")
    attempt = _open_attempt(session, held_back)
    _publish(session, _draft(session, _breaking), strategy=Strategy.NewProjectsOnly)
    method = _method(session)

    preview = mig.migration_preview(session, method, 1)
    assert preview.strategy_required and len(preview.candidates) == 3
    with pytest.raises(MappingIncompleteError):
        mig.migrate_version(session, method, 1, None)
    with pytest.raises(MethodConflictError):
        mig.migrate_version(session, method, 2, FULL_MAPPING)

    single = mig.migrate_project(session, method, first, FULL_MAPPING)
    assert single.migrated == [first.identifier]
    assert _version(session, first) == 2
    with pytest.raises(MethodConflictError):
        mig.migrate_project(session, method, first, FULL_MAPPING)
    with pytest.raises(MethodConflictError):
        mig.migrate_project(session, method, held_back, FULL_MAPPING)

    result = mig.migrate_version(session, method, 1, FULL_MAPPING)
    assert result.migrated == [second.identifier]
    assert result.waiting == [held_back.identifier]
    assert _version(session, second) == 2

    _close(session, attempt)
    assert mig.upgrade_if_possible(session, held_back) is True
    session.commit()
    assert _version(session, held_back) == 2


def test_stopped_project_cannot_be_migrated(session: Session, writer: User) -> None:
    project = new_project(session, writer)
    _end(session, project, "completed")
    _publish(session, _draft(session, _relabel))

    with pytest.raises(MethodConflictError):
        mig.migrate_project(session, _method(session), project, None)
    assert _version(session, project) == 1


def test_methods_side_by_side_move_independently(session: Session, writer: User) -> None:
    publish_loop(session, key="other", prefix="OTH")
    mine = new_project(session, writer, "Mine")
    theirs = new_project(session, writer, "Theirs", method_key="other")

    _publish(session, _draft(session, _relabel))

    assert _version(session, mine) == 2
    assert _version(session, theirs) == 1
    counts = method_service.projects_by_version(session, _method(session, "other"))
    assert [(c.version, c.count, c.running) for c in counts] == [(1, 1, 1)]
    assert [
        (c.version, c.count) for c in method_service.projects_by_version(session, _method(session))
    ] == [(2, 1)]
    with pytest.raises(MethodConflictError):
        method_service.delete_method(session, _method(session, "other"))


def test_project_versions_and_counts_include_ended_projects(session: Session, writer: User) -> None:
    running = new_project(session, writer, "Running")
    _publish(session, _draft(session, _breaking), strategy=Strategy.NewProjectsOnly)
    done = new_project(session, writer, "Done")
    _end(session, done, "completed")

    rows = mig.project_versions(session, _method(session))

    assert [(v.version, r, e, [p.identifier for p in refs]) for v, r, e, refs in rows] == [
        (2, 0, 1, []),
        (1, 1, 0, [running.identifier]),
    ]
    counts = method_service.projects_by_version(session, _method(session))
    assert [(c.version, c.count, c.running) for c in counts] == [(2, 1, 0), (1, 1, 1)]
