"""Funnel API: authorisation matrix, my work, summary, CSV, linked projects and privacy."""

from __future__ import annotations

import csv
import io
import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import config
from app.auth import generate_token, hash_token
from app.models.auth_session import AuthSession
from app.models.person import Person
from app.models.project import Project
from app.models.user import User, UserRole
from app.services import projects as svc
from app.services import strategic_priorities
from app.services.projects import ActionInput, Definitions, TechnologyInput
from app.time_utils import now_utc
from tests.project_helpers import (
    enable_funnel,
    new_project,
    pass_check,
    publish_loop,
    set_capabilities,
    technology,
)

MakeUser = Callable[..., tuple[User, str]]
SECRET_EMAIL = "hidden.person@example.org"
CALLERS = (
    "anonymous",
    "public_reader",
    "reader",
    "reader_editor",
    "writer_no_grant",
    "writer_owner",
    "admin",
)


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@dataclass
class World:
    """A project with every kind of row, and a token per caller."""

    project: Project
    other: Project
    tokens: dict[str, str]
    users: dict[str, User]
    ids: dict[str, str]

    def headers(self, caller: str) -> dict[str, str]:
        if caller == "anonymous":
            return {}
        return {"Authorization": f"Bearer {self.tokens[caller]}"}


def fast_user(session: Session, role: UserRole, first_name: str) -> tuple[User, str]:
    """Create an account and a session token without the cost of hashing a password."""
    user = User(
        username=f"{first_name.lower()}-{role.value}",
        first_name=first_name,
        last_name="Person",
        role=role.value,
        password_hash="x",
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    token = generate_token()
    session.add(
        AuthSession(
            token_hash=hash_token(token),
            user_id=user.id,
            expires_at=now_utc() + timedelta(days=1),
        )
    )
    session.commit()
    return user, token


@pytest.fixture
def make_user(session: Session) -> MakeUser:
    """Override the shared factory with one that skips bcrypt."""
    counter = {"n": 0}

    def factory(role: UserRole = UserRole.Reader, **_: Any) -> tuple[User, str]:
        counter["n"] += 1
        return fast_user(session, role, f"Extra{counter['n']}")

    return factory


@pytest.fixture
def world(session: Session) -> World:
    publish_loop(session)
    enable_funnel(session)
    users: dict[str, User] = {}
    tokens: dict[str, str] = {}
    roles = {
        "public_reader": UserRole.PublicReader,
        "reader": UserRole.Reader,
        "reader_editor": UserRole.Reader,
        "writer_no_grant": UserRole.Writer,
        "writer_owner": UserRole.Writer,
        "admin": UserRole.Admin,
        "spare": UserRole.Reader,
        "newcomer": UserRole.Reader,
    }
    for name, role in roles.items():
        user, token = fast_user(session, role, name.title())
        users[name], tokens[name] = user, token
    person = Person(full_name="Bea Business", email=SECRET_EMAIL, company="Org")
    session.add(person)
    session.commit()
    tech = technology(session, "Edge AI")
    second_tech = technology(session, "Quantum sensing")
    owner = users["writer_owner"]
    project = new_project(
        session,
        owner,
        title="Sensor pilot",
        summary="Try sensors",
        business_owner_person_id=person.id,
        maintainer_user_id=users["reader_editor"].id,
        technologies=(TechnologyInput(tech.id, "Core of the pilot"),),
    )
    other = new_project(session, owner, title="Partner project")
    defs = Definitions(session)
    svc.add_editor(session, project, owner, users["reader_editor"].id)
    svc.add_editor(session, project, owner, users["spare"].id)
    link = svc.add_link(session, project, owner, label="Plan", url="https://example.org/p")
    action = svc.add_action(
        session, project, owner, ActionInput(text="Call vendor", owner_user_id=owner.id)
    )
    role = svc.add_role(session, project, owner, defs, role_key="sponsor", person_id=person.id)
    relation = svc.add_relation(
        session, project, owner, to_identifier=other.identifier, kind="related"
    )
    tlink_id = next(str(t["link_id"]) for t in svc_detail(session, project, owner)["technologies"])
    priority = strategic_priorities.create_priority(session, users["admin"], name="Grid capacity")
    ids = {
        "id": project.identifier,
        "link": str(link.id),
        "action": str(action.id),
        "role": str(role.id),
        "relation": str(relation.id),
        "tlink": tlink_id,
        "tech": str(tech.id),
        "tech2": str(second_tech.id),
        "spare": str(users["spare"].id),
        "newcomer": str(users["newcomer"].id),
        "other": other.identifier,
        "topic": "edge-ai",
        "priority": str(priority.id),
    }
    return World(project, other, tokens, users, ids)


def svc_detail(session: Session, project: Project, user: User) -> dict[str, Any]:
    from app.services.project_views import project_detail

    return project_detail(session, project, user)


def _hold(session: Session, w: World) -> None:
    svc.hold(session, w.project, w.users["writer_owner"], "Budget")


def _stop(session: Session, w: World) -> None:
    svc.stop(
        session,
        w.project,
        w.users["writer_owner"],
        Definitions(session),
        reason="No value",
        lesson_learned="Earlier",
    )


def _archive(session: Session, w: World) -> None:
    svc.archive(session, w.project, w.users["writer_owner"])


def _to_build_path(session: Session, w: World) -> None:
    from app.services import project_checkpoints as cp

    pass_check(session, w.project, w.users["writer_owner"])
    cp.record_decision(
        session,
        w.project,
        w.users["writer_owner"],
        Definitions(session),
        "a-gate",
        cp.DecisionInput(outcome_key="go-build"),
    )


def _skip_gate(session: Session, w: World) -> None:
    from app.services import project_checkpoints as cp

    pass_check(session, w.project, w.users["writer_owner"])
    cp.record_decision(
        session,
        w.project,
        w.users["writer_owner"],
        Definitions(session),
        "a-gate",
        cp.DecisionInput(outcome_key="go"),
    )


READ = {c: 200 for c in CALLERS} | {"anonymous": 401, "public_reader": 403}
EDIT = READ | {"reader": 403, "writer_no_grant": 403}
OWNER = EDIT | {"reader_editor": 403}
WRITER = READ | {"reader": 403, "reader_editor": 403}
ADMIN = OWNER | {"writer_owner": 403}
AUTHORITY = READ | {
    "reader": 409,
    "reader_editor": 409,
    "writer_no_grant": 409,
    "writer_owner": 409,
    "admin": 201,
}


PAIR = EDIT | {"reader_editor": 403}


def _link_priority(session: Session, w: World) -> None:
    strategic_priorities.link_project(
        session, w.project, w.users["writer_owner"], uuid.UUID(w.ids["priority"]), "Adds capacity"
    )


def _ok(table: dict[str, int], code: int) -> dict[str, int]:
    return {c: (code if v == 200 else v) for c, v in table.items()}


Prepare = Callable[[Session, World], None] | None

ENDPOINTS: list[tuple[str, str, str, Any, dict[str, int], Prepare]] = [
    ("list", "GET", "/api/funnel/projects", None, READ, None),
    ("csv", "GET", "/api/funnel/projects.csv", None, READ, None),
    ("detail", "GET", "/api/funnel/projects/{id}", None, READ, None),
    ("events", "GET", "/api/funnel/projects/{id}/events", None, READ, None),
    ("my_work", "GET", "/api/funnel/my-work", None, READ, None),
    ("summary", "GET", "/api/funnel/summary", None, READ, None),
    ("tech_projects", "GET", "/api/funnel/technologies/{tech}/projects", None, READ, None),
    ("person_options", "GET", "/api/funnel/person-options?q=Bea", None, READ, None),
    ("create", "POST", "/api/funnel/projects", {"title": "New"}, _ok(WRITER, 201), None),
    ("patch", "PATCH", "/api/funnel/projects/{id}", {"title": "Renamed"}, EDIT, None),
    (
        "add_editor",
        "POST",
        "/api/funnel/projects/{id}/editors",
        {"user_id": "{newcomer}"},
        OWNER,
        None,
    ),
    ("remove_editor", "DELETE", "/api/funnel/projects/{id}/editors/{spare}", None, OWNER, None),
    ("transfer", "POST", "/api/funnel/projects/{id}/owner", {"user_id": "{spare}"}, OWNER, None),
    (
        "add_role",
        "POST",
        "/api/funnel/projects/{id}/roles",
        {"role_key": "sponsor", "name": "Sam"},
        EDIT,
        None,
    ),
    (
        "replace_role",
        "PUT",
        "/api/funnel/projects/{id}/roles/{role}",
        {"role_key": "sponsor", "name": "Sam"},
        EDIT,
        None,
    ),
    ("remove_role", "DELETE", "/api/funnel/projects/{id}/roles/{role}", None, EDIT, None),
    (
        "add_tech",
        "POST",
        "/api/funnel/projects/{id}/technologies",
        {"technology_id": "{tech2}", "relevance": "Later"},
        EDIT,
        None,
    ),
    (
        "edit_tech",
        "PATCH",
        "/api/funnel/projects/{id}/technologies/{tlink}",
        {"relevance": "New"},
        EDIT,
        None,
    ),
    ("remove_tech", "DELETE", "/api/funnel/projects/{id}/technologies/{tlink}", None, EDIT, None),
    (
        "add_link",
        "POST",
        "/api/funnel/projects/{id}/links",
        {"label": "Doc", "url": "https://example.org/d"},
        EDIT,
        None,
    ),
    (
        "edit_link",
        "PATCH",
        "/api/funnel/projects/{id}/links/{link}",
        {"label": "Renamed"},
        EDIT,
        None,
    ),
    ("remove_link", "DELETE", "/api/funnel/projects/{id}/links/{link}", None, EDIT, None),
    (
        "add_relation",
        "POST",
        "/api/funnel/projects/{id}/relations",
        {"to_identifier": "{other}", "kind": "paired"},
        EDIT,
        None,
    ),
    (
        "remove_relation",
        "DELETE",
        "/api/funnel/projects/{id}/relations/{relation}",
        None,
        EDIT,
        None,
    ),
    (
        "add_action",
        "POST",
        "/api/funnel/projects/{id}/actions",
        {"text": "Follow up", "kind": "barrier"},
        EDIT,
        None,
    ),
    (
        "edit_action",
        "PATCH",
        "/api/funnel/projects/{id}/actions/{action}",
        {"text": "Call again"},
        EDIT,
        None,
    ),
    (
        "close_action",
        "POST",
        "/api/funnel/projects/{id}/actions/{action}/close",
        {"status": "done"},
        EDIT,
        None,
    ),
    ("step", "PUT", "/api/funnel/projects/{id}/steps/s1", {"done": True}, EDIT, None),
    (
        "decide_team",
        "POST",
        "/api/funnel/projects/{id}/checkpoints/a-check/decisions",
        {"outcome_key": "ok"},
        _ok(EDIT, 201),
        None,
    ),
    (
        "decide_authority",
        "POST",
        "/api/funnel/projects/{id}/checkpoints/b-gate-build/decisions",
        {"outcome_key": "go", "on_behalf": "Board"},
        AUTHORITY,
        _to_build_path,
    ),
    ("advance", "POST", "/api/funnel/projects/{id}/advance", {"note": "No gate"}, EDIT, _skip_gate),
    ("hold", "POST", "/api/funnel/projects/{id}/hold", {"reason": "Budget"}, EDIT, None),
    ("resume", "POST", "/api/funnel/projects/{id}/resume", None, EDIT, _hold),
    (
        "stop",
        "POST",
        "/api/funnel/projects/{id}/stop",
        {"reason": "No", "lesson_learned": "Yes"},
        EDIT,
        None,
    ),
    ("reopen", "POST", "/api/funnel/projects/{id}/reopen", {"reason": "Funding"}, WRITER, _stop),
    (
        "phase",
        "POST",
        "/api/funnel/projects/{id}/phase",
        {"phase_key": "close", "reason": "Fix"},
        ADMIN,
        None,
    ),
    ("review", "POST", "/api/funnel/projects/{id}/review", None, EDIT, None),
    ("archive", "POST", "/api/funnel/projects/{id}/archive", {"reason": "Duplicate"}, OWNER, None),
    ("unarchive", "POST", "/api/funnel/projects/{id}/unarchive", None, ADMIN, _archive),
    ("project_delete", "DELETE", "/api/funnel/projects/{id}", None, ADMIN, None),
    ("priorities", "GET", "/api/funnel/strategic-priorities", None, READ, None),
    (
        "priority_create",
        "POST",
        "/api/funnel/strategic-priorities",
        {"name": "Customer focus"},
        _ok(ADMIN, 201),
        None,
    ),
    (
        "priority_patch",
        "PATCH",
        "/api/funnel/strategic-priorities/{priority}",
        {"description": "More capacity"},
        ADMIN,
        None,
    ),
    (
        "priority_delete",
        "DELETE",
        "/api/funnel/strategic-priorities/{priority}",
        None,
        _ok(ADMIN, 204),
        None,
    ),
    (
        "priority_link",
        "PUT",
        "/api/funnel/projects/{id}/strategic-priorities/{priority}",
        {"contribution": "Adds capacity"},
        EDIT,
        None,
    ),
    (
        "priority_unlink",
        "DELETE",
        "/api/funnel/projects/{id}/strategic-priorities/{priority}",
        None,
        EDIT,
        _link_priority,
    ),
    ("overview", "GET", "/api/funnel/overview", None, READ, None),
    ("similar", "GET", "/api/funnel/similar?title=Sensor%20pilot", None, READ, None),
    ("pair", "POST", "/api/funnel/projects/{id}/pair", {"track_key": "beta"}, _ok(PAIR, 201), None),
]


def _fill(value: Any, ids: dict[str, str]) -> Any:
    if isinstance(value, str):
        return value.format(**ids)
    if isinstance(value, dict):
        return {k: _fill(v, ids) for k, v in value.items()}
    return value


@pytest.mark.parametrize("caller", CALLERS)
@pytest.mark.parametrize(
    ("name", "method", "path", "body", "expected", "prepare"),
    ENDPOINTS,
    ids=[e[0] for e in ENDPOINTS],
)
def test_authorisation_matrix(
    anon_client: TestClient,
    session: Session,
    world: World,
    caller: str,
    name: str,
    method: str,
    path: str,
    body: Any,
    expected: dict[str, int],
    prepare: Prepare,
) -> None:
    if prepare is not None:
        prepare(session, world)
    response = anon_client.request(
        method,
        _fill(path, world.ids),
        json=_fill(body, world.ids),
        headers=world.headers(caller),
    )
    assert response.status_code == expected[caller], (name, caller, response.text)


@pytest.mark.parametrize("role", [UserRole.Reader, UserRole.Writer])
def test_funnel_off_refuses_non_admins(
    anon_client: TestClient, session: Session, world: World, make_user: MakeUser, role: UserRole
) -> None:
    enable_funnel(session, on=False)
    _, token = make_user(role=role)
    headers = {"Authorization": f"Bearer {token}"}
    for path in ("/api/funnel/projects", "/api/funnel/my-work", "/api/funnel/summary"):
        response = anon_client.get(path, headers=headers)
        assert response.status_code == 403
        assert response.json()["detail"] == "Funnel access required"
    assert (
        anon_client.get("/api/funnel/projects", headers=world.headers("admin")).status_code == 200
    )


def test_capability_removed_refuses_readers(
    anon_client: TestClient, session: Session, world: World
) -> None:
    set_capabilities(session, {"funnel_view": ["writer", "admin"]})
    assert (
        anon_client.get("/api/funnel/projects", headers=world.headers("reader")).status_code == 403
    )
    assert (
        anon_client.get("/api/funnel/projects", headers=world.headers("writer_owner")).status_code
        == 200
    )


@pytest.mark.parametrize("caller", ["anonymous", "public_reader", "reader", "admin"])
def test_linked_projects_on_the_technology_detail(
    anon_client: TestClient, world: World, caller: str
) -> None:
    response = anon_client.get("/api/topics/edge-ai", headers=world.headers(caller))
    assert response.status_code == 200
    linked = response.json()["linked_projects"]
    if caller in ("anonymous", "public_reader"):
        assert linked == []
    else:
        assert linked == [
            {
                "identifier": world.project.identifier,
                "title": "Sensor pilot",
                "phase_label": "Start",
                "status": "active",
                "relevance": "Core of the pilot",
            }
        ]


def test_linked_projects_stay_empty_with_the_funnel_off_or_public_capability(
    anon_client: TestClient, session: Session, world: World
) -> None:
    set_capabilities(session, {"funnel_view": ["public_reader", "reader", "writer", "admin"]})
    for caller in ("anonymous", "public_reader"):
        body = anon_client.get("/api/topics/edge-ai", headers=world.headers(caller)).json()
        assert body["linked_projects"] == []
    enable_funnel(session, on=False)
    body = anon_client.get("/api/topics/edge-ai", headers=world.headers("reader")).json()
    assert body["linked_projects"] == []
    body = anon_client.get("/api/topics/quantum-sensing", headers=world.headers("admin")).json()
    assert body["linked_projects"] == []


def test_no_email_address_in_any_payload(anon_client: TestClient, world: World) -> None:
    headers = world.headers("writer_owner")
    paths = [
        "/api/funnel/projects",
        "/api/funnel/projects.csv",
        f"/api/funnel/projects/{world.ids['id']}",
        f"/api/funnel/projects/{world.ids['id']}/events",
        "/api/funnel/my-work",
        "/api/funnel/summary",
        f"/api/funnel/technologies/{world.ids['tech']}/projects",
        "/api/funnel/person-options?q=Bea",
    ]
    for path in paths:
        response = anon_client.get(path, headers=headers)
        assert response.status_code == 200, path
        assert SECRET_EMAIL not in response.text, path
        assert "email" not in response.text.lower(), path


def test_detail_has_everything_the_page_needs(anon_client: TestClient, world: World) -> None:
    body = anon_client.get(
        f"/api/funnel/projects/{world.ids['id']}", headers=world.headers("reader_editor")
    ).json()

    assert body["identifier"] == world.project.identifier
    assert body["business_owner"]["name"] == "Bea Business"
    assert body["grants"]["owner"]["name"] == "Writer_Owner Person"
    assert {e["name"] for e in body["grants"]["editors"]} == {
        "Reader_Editor Person",
        "Spare Person",
    }
    assert body["roles"][0]["role_label"] == "Sponsor" and body["roles"][0]["raci"] == "A"
    assert body["technologies"][0]["name"] == "Edge AI"
    assert body["links"][0]["url"] == "https://example.org/p"
    assert body["relations"][0]["other"]["title"] == "Partner project"
    assert body["actions"][0]["text"] == "Call vendor"
    assert body["permissions"]["can_edit"] is True
    assert body["permissions"]["can_manage_editors"] is False
    assert body["permissions"]["can_record_authority_checkpoints"] is False
    assert [c["key"] for c in body["current_phase"]["checkpoints"]] == ["a-check", "a-gate"]
    assert body["next_checkpoint"]["key"] == "a-check"
    assert body["method"]["identifier_prefix"] == "TST"
    assert [p["key"] for p in body["phases"]] == ["start", "build", "close"]


def test_list_filters_sort_and_csv(anon_client: TestClient, session: Session, world: World) -> None:
    headers = world.headers("reader")
    svc.hold(session, world.other, world.users["writer_owner"], "Waiting")
    stale = new_project(session, world.users["writer_owner"], title="Old idea")
    stale.created_at = now_utc() - timedelta(days=60)
    session.add(stale)
    session.commit()

    def identifiers(query: str, h: dict[str, str] = headers) -> list[str]:
        body = anon_client.get(f"/api/funnel/projects{query}", headers=h).json()
        return [item["identifier"] for item in body["items"]]

    assert identifiers("?status=on_hold") == [world.other.identifier]
    assert identifiers(f"?technology={world.ids['tech']}") == [world.project.identifier]
    assert identifiers("?stale=true") == [stale.identifier]
    assert identifiers("?q=sensor") == [world.project.identifier]
    assert identifiers("?sort=identifier") == sorted(
        [world.project.identifier, world.other.identifier, stale.identifier]
    )
    assert identifiers("?mine=true", world.headers("reader_editor")) == [world.project.identifier]
    assert identifiers(f"?owner={world.users['writer_owner'].id}&sort=identifier") == sorted(
        [world.project.identifier, world.other.identifier, stale.identifier]
    )
    page = anon_client.get("/api/funnel/projects?limit=1&offset=1", headers=headers).json()
    assert page["total"] == 3 and len(page["items"]) == 1

    response = anon_client.get("/api/funnel/projects.csv?sort=identifier", headers=headers)
    assert response.headers["content-type"].startswith("text/csv")
    rows = list(csv.reader(io.StringIO(response.text)))
    assert rows[0][:3] == ["identifier", "title", "summary"]
    assert len(rows) == 4


def test_csv_guards_against_formulas(
    anon_client: TestClient, session: Session, world: World
) -> None:
    new_project(session, world.users["writer_owner"], title="=HYPERLINK(1)")
    text = anon_client.get("/api/funnel/projects.csv", headers=world.headers("reader")).text
    assert "'=HYPERLINK(1)" in text


def test_my_work(anon_client: TestClient, session: Session, world: World) -> None:
    stale = new_project(session, world.users["writer_owner"], title="Old idea")
    stale.created_at = now_utc() - timedelta(days=60)
    session.add(stale)
    session.commit()

    owner = anon_client.get("/api/funnel/my-work", headers=world.headers("writer_owner")).json()
    assert {p["identifier"] for p in owner["owned"]} == {
        world.project.identifier,
        world.other.identifier,
        stale.identifier,
    }
    assert [a["text"] for a in owner["actions"]] == ["Call vendor"]
    assert [(a["project"]["identifier"], a["reasons"]) for a in owner["attention"]] == [
        (stale.identifier, ["stale"])
    ]
    assert owner["counts"]["badge"] == 2

    editor = anon_client.get("/api/funnel/my-work", headers=world.headers("reader_editor")).json()
    assert [p["identifier"] for p in editor["editing"]] == [world.project.identifier]
    assert [p["identifier"] for p in editor["maintaining"]] == [world.project.identifier]
    assert editor["counts"]["open_actions"] == 0

    session.delete(
        next(
            g
            for g in svc.grants.list_grants(session, "project", world.other.id)
            if g.level == "owner"
        )
    )
    session.commit()
    writer = anon_client.get("/api/funnel/my-work", headers=world.headers("writer_no_grant")).json()
    assert [(a["project"]["identifier"], a["reasons"]) for a in writer["attention"]] == [
        (world.other.identifier, ["no_owner"])
    ]
    reader = anon_client.get("/api/funnel/my-work", headers=world.headers("reader")).json()
    assert reader["attention"] == [] and reader["counts"]["badge"] == 0


def test_summary_counts_per_phase_and_status(
    anon_client: TestClient, session: Session, world: World
) -> None:
    svc.hold(session, world.other, world.users["writer_owner"], "Waiting")
    body = anon_client.get("/api/funnel/summary", headers=world.headers("reader")).json()
    method = body["methods"][0]
    assert (method["method_key"], method["total"]) == ("loop", 2)
    start = method["phases"][0]
    assert (start["key"], start["total"], start["by_status"]["on_hold"]) == ("start", 2, 1)
    assert method["by_status"]["active"] == 1


def test_events_are_paged_newest_first(anon_client: TestClient, world: World) -> None:
    body = anon_client.get(
        f"/api/funnel/projects/{world.ids['id']}/events?limit=2", headers=world.headers("reader")
    ).json()
    assert body["total"] >= 6
    assert len(body["items"]) == 2
    assert body["items"][0]["kind"] == "relation_added"


def test_create_via_api_with_a_technology(anon_client: TestClient, world: World) -> None:
    response = anon_client.post(
        "/api/funnel/projects",
        json={
            "title": "From the radar",
            "technologies": [{"technology_id": world.ids["tech"], "relevance": "Started here"}],
        },
        headers=world.headers("writer_no_grant"),
    )
    assert response.status_code == 201
    body = response.json()
    assert body["permissions"]["can_manage_editors"] is True
    assert body["technologies"][0]["relevance"] == "Started here"
    assert body["identifier"].startswith("TST-")


def test_validation_errors_leave_the_project_untouched(
    anon_client: TestClient, session: Session, world: World
) -> None:
    response = anon_client.patch(
        f"/api/funnel/projects/{world.ids['id']}",
        json={"title": "Changed", "field_values": {"size": "xl"}},
        headers=world.headers("writer_owner"),
    )
    assert response.status_code == 422
    session.expire_all()
    assert session.get(Project, world.project.id).title == "Sensor pilot"  # type: ignore[union-attr]


def test_deleting_a_technology_removes_its_project_links(
    anon_client: TestClient, session: Session, world: World
) -> None:
    response = anon_client.delete(
        f"/api/technologies/{world.ids['tech']}", headers=world.headers("admin")
    )
    assert response.status_code == 204
    body = anon_client.get(
        f"/api/funnel/projects/{world.ids['id']}", headers=world.headers("reader")
    ).json()
    assert body["technologies"] == []
    assert json.dumps(body)


def test_delete_removes_the_project_and_everything_under_it(
    anon_client: TestClient, session: Session, world: World
) -> None:
    from sqlmodel import select

    from app.models.decision import CheckpointReview
    from app.models.project import (
        CheckpointAttempt,
        ProjectAction,
        ProjectEvent,
        ProjectLink,
        ProjectRelation,
        ProjectRoleAssignment,
        ProjectTechnology,
    )
    from app.models.record_grant import RecordGrant

    pass_check(session, world.project, world.users["admin"])
    project_id, other_id = world.project.id, world.other.id
    admin = world.headers("admin")
    response = anon_client.delete(f"/api/funnel/projects/{world.ids['id']}", headers=admin)
    assert response.status_code == 200, response.text
    assert response.json() == {"identifier": world.ids["id"], "proposals_removed": 0}
    session.expire_all()
    for model in (
        CheckpointAttempt,
        CheckpointReview,
        ProjectAction,
        ProjectEvent,
        ProjectLink,
        ProjectRoleAssignment,
        ProjectTechnology,
    ):
        rows = session.exec(select(model).where(model.project_id == project_id)).all()
        assert rows == [], model.__name__
    assert session.exec(select(ProjectRelation)).all() == []
    grants = session.exec(select(RecordGrant).where(RecordGrant.record_id == str(project_id))).all()
    assert grants == []
    assert session.get(Project, other_id) is not None
    assert (
        anon_client.get(f"/api/funnel/projects/{world.ids['id']}", headers=admin).status_code == 404
    )
    listed = anon_client.get("/api/funnel/projects", headers=admin).json()
    assert [p["identifier"] for p in listed["items"]] == [world.ids["other"]]


def test_delete_gives_the_number_out_again(
    anon_client: TestClient, session: Session, world: World
) -> None:
    admin = world.headers("admin")
    assert (world.project.identifier, world.other.identifier) == ("TST-0001", "TST-0002")
    assert anon_client.delete("/api/funnel/projects/TST-0001", headers=admin).status_code == 200
    assert new_project(session, world.users["admin"], title="Third").identifier == "TST-0003"
    for identifier in ("TST-0002", "TST-0003"):
        response = anon_client.delete(f"/api/funnel/projects/{identifier}", headers=admin)
        assert response.status_code == 200, response.text
    assert new_project(session, world.users["admin"], title="Fresh").identifier == "TST-0001"
