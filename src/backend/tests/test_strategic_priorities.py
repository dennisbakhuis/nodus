"""Strategic priorities: the admin list, project links, list rows, filter, CSV and events."""

from __future__ import annotations

import csv
import io

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.models.project import ProjectEvent
from app.models.strategic_priority import ProjectStrategicPriority, StrategicPriority
from app.services import projects as svc
from app.services import strategic_priorities as priorities
from app.services.projects import (
    ProjectConflictError,
    ProjectForbiddenError,
    ProjectInputError,
    ProjectNotFoundError,
)
from tests.portfolio_helpers import PW, portfolio_world
from tests.project_helpers import new_project


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


@pytest.fixture
def pw(session: Session, anon_client: TestClient) -> PW:
    return portfolio_world(session, anon_client)


def _create(pw: PW, name: str, who: str = "admin", **extra: object) -> dict[str, object]:
    response = pw.call(who, "POST", "/strategic-priorities", {"name": name} | extra)
    assert response.status_code == 201, response.text
    return response.json()


def _events(session: Session, kind: str) -> list[ProjectEvent]:
    return list(session.exec(select(ProjectEvent).where(ProjectEvent.kind == kind)).all())


def test_admins_keep_the_list_in_order(pw: PW) -> None:
    first = _create(pw, "Grid capacity", description="More from the same cables")
    second = _create(pw, "Customer focus")
    assert first == {
        "id": first["id"],
        "key": "grid-capacity",
        "name": "Grid capacity",
        "description": "More from the same cables",
        "sort_order": 0,
        "archived": False,
        "project_count": 0,
    }
    assert second["sort_order"] == 1
    moved = pw.call("admin", "PATCH", f"/strategic-priorities/{second['id']}", {"sort_order": 0})
    assert moved.status_code == 200
    names = [i["name"] for i in pw.call("reader", "GET", "/strategic-priorities").json()["items"]]
    assert names == ["Customer focus", "Grid capacity"]


def test_duplicate_names_conflict_case_insensitively(pw: PW) -> None:
    first = _create(pw, "Grid capacity")
    assert (
        pw.call("admin", "POST", "/strategic-priorities", {"name": "grid CAPACITY"}).status_code
        == 409
    )
    other = _create(pw, "Safety")
    renamed = pw.call(
        "admin", "PATCH", f"/strategic-priorities/{other['id']}", {"name": "Grid capacity"}
    )
    assert renamed.status_code == 409
    same = pw.call(
        "admin", "PATCH", f"/strategic-priorities/{first['id']}", {"name": "Grid capacity"}
    )
    assert same.status_code == 200
    assert pw.call("admin", "POST", "/strategic-priorities", {"name": "   "}).status_code == 422


def test_keys_stay_unique_and_stable(session: Session, pw: PW) -> None:
    admin = pw.users["admin"]
    row = priorities.create_priority(session, admin, name="Grid capacity")
    priorities.update_priority(session, admin, row, {"name": "Grid: capacity!"})
    again = priorities.create_priority(session, admin, name="Grid capacity")
    assert (row.key, again.key) == ("grid-capacity", "grid-capacity-2")


def test_only_admins_manage_the_list(pw: PW) -> None:
    for who in ("writer", "editor", "reader"):
        response = pw.call(who, "POST", "/strategic-priorities", {"name": "Grid capacity"})
        assert response.status_code == 403, who
    row = _create(pw, "Grid capacity")
    for who in ("writer", "reader"):
        path = f"/strategic-priorities/{row['id']}"
        assert pw.call(who, "PATCH", path, {"name": "X"}).status_code == 403
        assert pw.call(who, "DELETE", path).status_code == 403
    assert pw.call("public", "GET", "/strategic-priorities").status_code == 403
    assert pw.call(None, "GET", "/strategic-priorities").status_code == 401


def test_archiving_hides_from_the_default_list_and_refuses_new_links(pw: PW) -> None:
    row = _create(pw, "Grid capacity")
    archived = pw.call("admin", "PATCH", f"/strategic-priorities/{row['id']}", {"archived": True})
    assert archived.json()["archived"] is True
    assert pw.call("reader", "GET", "/strategic-priorities").json()["items"] == []
    listed = pw.call("reader", "GET", "/strategic-priorities?include_archived=true").json()
    assert [i["archived"] for i in listed["items"]] == [True]
    link = pw.call(
        "writer",
        "PUT",
        f"/projects/{pw.project.identifier}/strategic-priorities/{row['id']}",
        {"contribution": "Adds capacity"},
    )
    assert link.status_code == 422
    restored = pw.call("admin", "PATCH", f"/strategic-priorities/{row['id']}", {"archived": False})
    assert restored.json()["archived"] is False


def test_delete_refuses_a_priority_in_use(pw: PW) -> None:
    used = _create(pw, "Grid capacity")
    unused = _create(pw, "Safety")
    pw.call(
        "writer",
        "PUT",
        f"/projects/{pw.project.identifier}/strategic-priorities/{used['id']}",
        {"contribution": "Adds capacity"},
    )
    assert pw.call("admin", "DELETE", f"/strategic-priorities/{used['id']}").status_code == 409
    assert pw.call("admin", "DELETE", f"/strategic-priorities/{unused['id']}").status_code == 204
    assert pw.call("admin", "DELETE", f"/strategic-priorities/{unused['id']}").status_code == 404


def test_linking_updates_the_detail_and_writes_events(session: Session, pw: PW) -> None:
    row = _create(pw, "Grid capacity")
    path = f"/projects/{pw.project.identifier}/strategic-priorities/{row['id']}"
    linked = pw.call("editor", "PUT", path, {"contribution": "  Adds capacity  "})
    assert linked.status_code == 200
    assert linked.json()["strategic_priorities"] == [
        {
            "id": row["id"],
            "key": "grid-capacity",
            "name": "Grid capacity",
            "contribution": "Adds capacity",
            "archived": False,
        }
    ]
    updated = pw.call("editor", "PUT", path, {"contribution": "Doubles capacity"})
    assert updated.json()["strategic_priorities"][0]["contribution"] == "Doubles capacity"
    assert len(session.exec(select(ProjectStrategicPriority)).all()) == 1
    counted = pw.call("reader", "GET", "/strategic-priorities").json()["items"][0]
    assert counted["project_count"] == 1
    removed = pw.call("editor", "DELETE", path)
    assert removed.status_code == 200
    assert removed.json()["strategic_priorities"] == []
    assert pw.call("editor", "DELETE", path).status_code == 404
    kinds = [e.kind for e in _events(session, "priority_linked")]
    kinds += [e.kind for e in _events(session, "priority_updated")]
    kinds += [e.kind for e in _events(session, "priority_unlinked")]
    assert kinds == ["priority_linked", "priority_updated", "priority_unlinked"]


def test_linking_needs_edit_rights_and_a_known_priority(pw: PW) -> None:
    row = _create(pw, "Grid capacity")
    path = f"/projects/{pw.project.identifier}/strategic-priorities/{row['id']}"
    for who in ("reader", "other_writer"):
        assert pw.call(who, "PUT", path, {"contribution": "x"}).status_code == 403, who
    assert pw.call("public", "PUT", path, {"contribution": "x"}).status_code == 403
    unknown = f"/projects/{pw.project.identifier}/strategic-priorities/{pw.users['admin'].id}"
    assert pw.call("writer", "PUT", unknown, {"contribution": "x"}).status_code == 404
    long = pw.call("writer", "PUT", path, {"contribution": "x" * 501})
    assert long.status_code == 422


def test_service_rules(session: Session, pw: PW) -> None:
    admin, writer = pw.users["admin"], pw.users["writer"]
    with pytest.raises(ProjectForbiddenError):
        priorities.create_priority(session, writer, name="Grid capacity")
    row = priorities.create_priority(session, admin, name="Grid capacity")
    with pytest.raises(ProjectConflictError):
        priorities.create_priority(session, admin, name="Grid Capacity")
    priorities.link_project(session, pw.project, writer, row.id, "Adds capacity")
    with pytest.raises(ProjectConflictError):
        priorities.delete_priority(session, admin, row)
    priorities.update_priority(session, admin, row, {"archived": True})
    with pytest.raises(ProjectInputError):
        priorities.link_project(session, pw.project, writer, row.id, "Again")
    with pytest.raises(ProjectNotFoundError):
        priorities.get_priority(session, admin.id)
    assert session.get(StrategicPriority, row.id) is not None


def test_list_rows_filter_and_csv(session: Session, pw: PW) -> None:
    writer = pw.users["writer"]
    grid = priorities.create_priority(session, pw.users["admin"], name="Grid capacity")
    safety = priorities.create_priority(session, pw.users["admin"], name="Safety")
    second = new_project(session, writer, title="Second")
    third = new_project(session, writer, title="Third")
    priorities.link_project(session, pw.project, writer, grid.id, "Adds capacity")
    priorities.link_project(session, pw.project, writer, safety.id, "Safer work")
    priorities.link_project(session, second, writer, safety.id, "")

    def listed(query: str) -> list[str]:
        response = pw.call("reader", "GET", f"/projects?sort=identifier{query}")
        assert response.status_code == 200
        return [i["identifier"] for i in response.json()["items"]]

    everything = pw.call("reader", "GET", "/projects?sort=identifier").json()["items"]
    assert everything[0]["strategic_priorities"] == [
        {"id": str(grid.id), "name": "Grid capacity"},
        {"id": str(safety.id), "name": "Safety"},
    ]
    assert everything[2]["strategic_priorities"] == []
    assert listed(f"&priority={grid.id}") == [pw.project.identifier]
    assert listed(f"&priority={safety.id}") == [pw.project.identifier, second.identifier]
    assert listed("&priority=none") == [third.identifier]
    assert listed(f"&priority=none&priority={grid.id}") == [
        pw.project.identifier,
        third.identifier,
    ]
    assert listed("&priority=not-an-id") == []
    document = pw.call("reader", "GET", "/projects.csv?sort=identifier").text
    rows = list(csv.DictReader(io.StringIO(document)))
    assert rows[0]["strategic_priorities"] == "Grid capacity; Safety"
    assert rows[2]["strategic_priorities"] == ""


def test_archived_projects_are_not_counted(session: Session, pw: PW) -> None:
    row = priorities.create_priority(session, pw.users["admin"], name="Grid capacity")
    priorities.link_project(session, pw.project, pw.users["writer"], row.id, "")
    svc.archive(session, pw.project, pw.users["writer"])
    assert priorities.list_priorities(session)[0]["project_count"] == 0
