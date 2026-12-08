"""Method service: versions, publishing, bindings, the team delete check and the bundled seed."""

from __future__ import annotations

import copy
import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.main import seed_bundled_method_safely
from app.models.method import AuthorityBinding, Method, MethodVersion
from app.models.team import Team
from app.services import methods as svc
from app.services.teams import TeamConflictError, create_team, delete_team

BUNDLED_KEY = "five-phase-funnel"


def minimal_definition(key: str = "idea-check", name: str = "Idea check") -> dict[str, Any]:
    """Return a small valid method with one team authority."""
    return {
        "format": "nodus.method",
        "schema_version": 1,
        "meta": {"key": key, "name": name, "description": "Checks ideas", "version_label": "1"},
        "roles": [{"key": "owner", "label": "Owner"}],
        "authorities": [
            {"key": "owner", "label": "Owner", "kind": "role", "role_key": "owner"},
            {"key": "board", "label": "Board", "kind": "team"},
        ],
        "phases": [
            {
                "key": "idea",
                "label": "Idea",
                "raci": {"owner": "A"},
                "steps": [{"key": "describe", "label": "Describe the idea"}],
                "checkpoints": [
                    {
                        "key": "idea-decision",
                        "label": "Idea decision",
                        "rule": "authority_decides",
                        "authorities": ["owner", "board"],
                        "outcomes": [
                            {
                                "key": "done",
                                "label": "Adopt",
                                "effect": "complete",
                                "end_state": "adopted",
                            },
                            {
                                "key": "stop",
                                "label": "Drop",
                                "effect": "stop",
                                "end_state": "dropped",
                            },
                        ],
                    }
                ],
            }
        ],
        "end_states": [
            {"key": "adopted", "label": "Adopted", "kind": "completed"},
            {"key": "dropped", "label": "Dropped", "kind": "stopped"},
        ],
    }


def broken_definition(key: str = "idea-check") -> dict[str, Any]:
    """Return a definition that parses but has error issues (no end states)."""
    data = minimal_definition(key)
    data["end_states"] = []
    return data


def _import(session: Session, data: dict[str, Any], *, publish: bool = False) -> MethodVersion:
    return svc.import_definition(session, svc.parse_document(data), publish=publish)


def test_import_creates_the_method_as_a_draft(session: Session) -> None:
    version = _import(session, minimal_definition())

    method = svc.get_method(session, "idea-check")
    assert (method.name, method.description) == ("Idea check", "Checks ideas")
    assert (version.version, version.status, version.label) == (1, "draft", "1")
    assert svc.published_of(session, method) is None


def test_import_over_a_published_method_adds_and_then_replaces_the_draft(session: Session) -> None:
    _import(session, minimal_definition(), publish=True)
    renamed = minimal_definition(name="Idea check, revised")

    first = _import(session, renamed)
    second = _import(session, minimal_definition(name="Idea check, third"))

    method = svc.get_method(session, "idea-check")
    assert (first.version, second.version) == (2, 2)
    assert second.id == first.id
    assert [(v.version, v.status) for v in svc.versions_of(session, method)] == [
        (2, "draft"),
        (1, "published"),
    ]
    assert svc.stored_definition(second).meta.name == "Idea check, third"
    assert method.name == "Idea check"


def test_publish_retires_the_previous_version_and_follows_meta(session: Session) -> None:
    _import(session, minimal_definition(), publish=True)
    method = svc.get_method(session, "idea-check")
    v1_text = svc.published_of(session, method).definition  # type: ignore[union-attr]
    changed = minimal_definition(name="Idea check 2")
    changed["meta"]["description"] = ""
    svc.save_draft(session, method, svc.parse_document(changed))

    published = svc.publish_version(session, method, 2, change_summary="  Renamed  ")

    assert (published.status, published.change_summary) == ("published", "Renamed")
    v1 = svc.get_version(session, method, 1)
    assert v1.status == "retired"
    assert v1.definition == v1_text
    assert (method.name, method.description) == ("Idea check 2", None)


def test_only_the_draft_can_be_published_and_published_text_never_changes(
    session: Session,
) -> None:
    _import(session, minimal_definition(), publish=True)
    method = svc.get_method(session, "idea-check")
    before = svc.get_version(session, method, 1).definition

    with pytest.raises(svc.MethodConflictError):
        svc.publish_version(session, method, 1)
    svc.save_draft(session, method, svc.parse_document(minimal_definition(name="Other")))

    assert svc.get_version(session, method, 1).definition == before
    with pytest.raises(svc.MethodNotFoundError):
        svc.publish_version(session, method, 9)


def test_publish_refuses_errors_and_keeps_the_draft(session: Session) -> None:
    with pytest.raises(svc.MethodPublishBlockedError) as caught:
        _import(session, broken_definition(), publish=True)

    assert any(issue.code == "no_end_states" for issue in caught.value.issues)
    method = svc.get_method(session, "idea-check")
    assert svc.published_of(session, method) is None
    assert svc.draft_of(session, method) is not None


def test_version_numbers_increase_per_method(session: Session) -> None:
    _import(session, minimal_definition(), publish=True)
    _import(session, minimal_definition("other-method"), publish=True)
    method = svc.get_method(session, "idea-check")
    svc.save_draft(session, method, svc.parse_document(minimal_definition(name="Two")))
    svc.publish_version(session, method, 2)
    draft = svc.save_draft(session, method, svc.parse_document(minimal_definition(name="Three")))

    assert draft.version == 3
    other = svc.get_method(session, "other-method")
    assert [v.version for v in svc.versions_of(session, other)] == [1]


def test_save_draft_refuses_another_key(session: Session) -> None:
    _import(session, minimal_definition())
    method = svc.get_method(session, "idea-check")

    with pytest.raises(svc.MethodInputError):
        svc.save_draft(session, method, svc.parse_document(minimal_definition("elsewhere")))


def test_delete_draft(session: Session) -> None:
    _import(session, minimal_definition(), publish=True)
    method = svc.get_method(session, "idea-check")
    with pytest.raises(svc.MethodNotFoundError):
        svc.delete_draft(session, method)
    svc.save_draft(session, method, svc.parse_document(minimal_definition(name="Two")))

    svc.delete_draft(session, method)

    assert svc.draft_of(session, method) is None


def test_the_database_refuses_a_second_draft(session: Session) -> None:
    version = _import(session, minimal_definition())
    session.add(
        MethodVersion(
            method_id=version.method_id,
            version=2,
            status="draft",
            definition=version.definition,
            schema_version=1,
        )
    )
    with pytest.raises(IntegrityError):
        session.commit()
    session.rollback()


def test_unbound_team_authorities_are_warnings(session: Session) -> None:
    version = _import(session, minimal_definition(), publish=True)
    method = svc.get_method(session, "idea-check")

    issues = svc.version_issues(session, method, version)
    assert [(i.severity, i.code, i.path) for i in issues if i.code == "authority_unbound"] == [
        ("warning", "authority_unbound", "authorities.1")
    ]

    team = create_team(session, "Decision board")
    views = svc.set_bindings(session, method, [("board", team.id)])

    assert [(v.authority_key, v.kind, v.team_name) for v in views] == [
        ("owner", "role", None),
        ("board", "team", "Decision board"),
    ]
    assert not [
        i for i in svc.version_issues(session, method, version) if i.code == "authority_unbound"
    ]


def test_set_bindings_validates_and_unbinds(session: Session) -> None:
    _import(session, minimal_definition(), publish=True)
    method = svc.get_method(session, "idea-check")
    team = create_team(session, "Decision board")

    with pytest.raises(svc.MethodInputError):
        svc.set_bindings(session, method, [("owner", team.id)])
    with pytest.raises(svc.MethodInputError):
        svc.set_bindings(session, method, [("nobody", team.id)])
    with pytest.raises(svc.MethodInputError):
        svc.set_bindings(session, method, [("board", uuid.uuid4())])

    svc.set_bindings(session, method, [("board", team.id)])
    views = svc.set_bindings(session, method, [("board", None)])

    assert views[1].team_id is None
    assert session.exec(select(AuthorityBinding)).all() == []


def test_team_bound_to_an_authority_cannot_be_deleted(session: Session) -> None:
    svc.seed_bundled_method(session)
    method = svc.get_method(session, BUNDLED_KEY)
    team = create_team(session, "Decision board")
    svc.set_bindings(session, method, [("decision-board", team.id)])

    with pytest.raises(TeamConflictError) as caught:
        delete_team(session, team)

    assert (
        "Team is bound to authority 'Decision board' of method 'Five-phase innovation funnel'"
        in str(caught.value)
    )
    svc.set_bindings(session, method, [("decision-board", None)])
    delete_team(session, team)
    assert session.get(Team, team.id) is None


def test_compare_with_published(session: Session) -> None:
    assert svc.compare_with_published(session, svc.parse_document(minimal_definition())) is None
    _import(session, minimal_definition(), publish=True)
    changed = minimal_definition()
    changed["phases"][0]["label"] = "Idea phase"

    comparison = svc.compare_with_published(session, svc.parse_document(changed))

    assert comparison is not None
    assert comparison.compatible is True
    assert [c.kind for c in comparison.changes]


def test_export_document_round_trips(session: Session) -> None:
    version = _import(session, minimal_definition(), publish=True)
    method = svc.get_method(session, "idea-check")

    text = svc.export_document(version, "1.2.3")
    parsed = svc.parse_document(text)

    assert svc.export_filename(method, version) == "idea-check-v1.nodus-method.json"
    assert parsed.format == "nodus.method"
    assert parsed.nodus_version == "1.2.3"
    assert parsed.exported_at is not None
    again = svc.import_definition(session, parsed)
    assert again.version == 2
    assert svc.definition_json(again) == svc.definition_json(version)


def test_schema_errors_carry_paths() -> None:
    data = minimal_definition()
    data["phases"][0]["surprise"] = True
    data["meta"]["key"] = "Not A Key"

    with pytest.raises(svc.MethodSchemaError) as caught:
        svc.parse_document(data)

    paths = {problem.path for problem in caught.value.problems}
    assert {"meta.key", "phases.0.surprise"} <= paths


def test_bundled_method_is_seeded_once_and_published(session: Session) -> None:
    version = svc.seed_bundled_method(session)

    assert version is not None
    assert version.status == "published"
    assert svc.seed_bundled_method(session) is None
    seed_bundled_method_safely(session)
    assert len(session.exec(select(Method)).all()) == 1
    method = svc.get_method(session, BUNDLED_KEY)
    assert session.exec(select(AuthorityBinding)).all() == []
    assert {v.kind for v in svc.binding_views(session, method)} == {"team", "role"}


def test_bundled_method_is_not_re_added_after_changes_or_archiving(session: Session) -> None:
    svc.seed_bundled_method(session)
    method = svc.get_method(session, BUNDLED_KEY)
    changed = copy.deepcopy(svc.definition_json(svc.published_of(session, method)))  # type: ignore[arg-type]
    changed["meta"]["name"] = "Our funnel"
    svc.import_definition(session, svc.parse_document(changed), publish=True)
    method.archived_at = datetime.now(UTC)
    session.add(method)
    session.commit()

    assert svc.seed_bundled_method(session) is None
    assert svc.list_methods(session) == []
    assert [v.version for v in svc.versions_of(session, method)] == [2, 1]
    assert method.name == "Our funnel"
