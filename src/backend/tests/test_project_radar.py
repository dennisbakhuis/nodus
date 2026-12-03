"""Radar and funnel together: evidence, project counts, cycles, mismatches, initiatives, nominations."""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlmodel import Session, select

from app import config
from app.models.alias import Alias
from app.models.initiative import Initiative
from app.models.movement_event import MovementEvent
from app.models.project import Project, ProjectEvent
from app.models.project_initiative import ProjectInitiative
from app.models.segment import Segment
from app.models.technology import Technology
from app.models.topic import Topic
from app.models.user import User, UserRole
from app.services import projects as svc
from app.services.projects import Definitions, TechnologyInput
from tests.project_helpers import (
    enable_funnel,
    new_project,
    publish_loop,
    technology,
)
from tests.test_funnel_router import fast_user


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


def on_radar(session: Session, name: str, ring: str) -> Technology:
    topic = Topic(canonical_name=name, slug=name.lower().replace(" ", "-"))
    session.add(topic)
    session.flush()
    segment = session.exec(select(Segment)).first()
    assert segment is not None
    tech = Technology(
        topic_id=topic.id,
        registry_status="On Radar",
        current_ring=ring,
        current_segment_id=segment.id,
    )
    session.add(tech)
    session.commit()
    session.refresh(tech)
    return tech


@dataclass
class World:
    users: dict[str, User]
    tokens: dict[str, str]
    techs: dict[str, Technology]
    projects: dict[str, Project]
    initiative: Initiative

    def h(self, caller: str) -> dict[str, str]:
        if caller == "anonymous":
            return {}
        return {"Authorization": f"Bearer {self.tokens[caller]}"}


@pytest.fixture
def world(session: Session) -> World:
    publish_loop(session)
    enable_funnel(session)
    users: dict[str, User] = {}
    tokens: dict[str, str] = {}
    for name, role in {
        "public_reader": UserRole.PublicReader,
        "reader": UserRole.Reader,
        "editor": UserRole.Reader,
        "writer": UserRole.Writer,
        "admin": UserRole.Admin,
    }.items():
        users[name], tokens[name] = fast_user(session, role, name.title())
    writer, admin = users["writer"], users["admin"]
    techs = {
        "invest": on_radar(session, "Invest Alone", "Invest"),
        "monitor": on_radar(session, "Monitor Busy", "Monitor"),
        "stopped": on_radar(session, "All Stopped", "Pilot"),
        "explore": on_radar(session, "Explore Mixed", "Explore"),
        "backlog": technology(session, "Backlog Busy"),
    }
    defs = Definitions(session)
    projects: dict[str, Project] = {}
    projects["late"] = new_project(
        session, writer, title="Late", technologies=(TechnologyInput(techs["monitor"].id, "x"),)
    )
    svc.correct_phase(session, projects["late"], admin, defs, phase_key="close", reason="test")
    projects["dead"] = new_project(
        session, writer, title="Dead", technologies=(TechnologyInput(techs["stopped"].id, "y"),)
    )
    svc.stop(session, projects["dead"], writer, defs, reason="No fit", lesson_learned="Too early")
    projects["live"] = new_project(
        session,
        writer,
        title="Live",
        technologies=(
            TechnologyInput(techs["explore"].id, "Core"),
            TechnologyInput(techs["backlog"].id, "Also"),
        ),
    )
    projects["held"] = new_project(
        session, writer, title="Held", technologies=(TechnologyInput(techs["explore"].id, "z"),)
    )
    svc.hold(session, projects["held"], writer, "Budget")
    svc.add_editor(session, projects["live"], writer, users["editor"].id)
    initiative = Initiative(
        technology_id=techs["explore"].id, title="Try it", description="Initiative text"
    )
    session.add(initiative)
    session.commit()
    session.refresh(initiative)
    return World(users, tokens, techs, projects, initiative)


def test_evidence_summary_and_rows(client: TestClient, world: World) -> None:
    tech = world.techs["explore"]
    resp = client.get(f"/api/funnel/technologies/{tech.id}/evidence", headers=world.h("reader"))
    assert resp.status_code == 200
    body = resp.json()
    assert body["summary"] == "2 linked projects: 1 in Start, 1 on hold"
    assert body["counts"]["active"] == 2
    assert [p["identifier"] for p in body["projects"]] == sorted(
        p.identifier for p in (world.projects["live"], world.projects["held"])
    )
    stopped = client.get(
        f"/api/funnel/technologies/{world.techs['stopped'].id}/evidence", headers=world.h("reader")
    ).json()
    assert stopped["summary"] == "1 linked project: 1 stopped"
    assert stopped["projects"][0]["lesson_learned"] == "Too early"
    assert stopped["projects"][0]["stop_reason"] == "No fit"
    assert (
        client.get(
            f"/api/funnel/technologies/{world.techs['invest'].id}/evidence",
            headers=world.h("reader"),
        ).json()["summary"]
        == "No linked projects"
    )
    missing = client.get(
        f"/api/funnel/technologies/{uuid.uuid4()}/evidence", headers=world.h("reader")
    )
    assert missing.status_code == 404


def _paths(w: World, session: Session) -> dict[str, str]:
    return {
        "evidence": f"/api/funnel/technologies/{w.techs['explore'].id}/evidence",
        "mismatches": "/api/funnel/radar-mismatches",
        "initiatives": f"/api/funnel/projects/{w.projects['live'].identifier}/initiatives",
    }


@pytest.mark.parametrize(
    ("endpoint", "expected"),
    [
        (
            "evidence",
            {"anonymous": 401, "public_reader": 403, "reader": 200, "writer": 200, "admin": 200},
        ),
        (
            "initiatives",
            {"anonymous": 401, "public_reader": 403, "reader": 200, "writer": 200, "admin": 200},
        ),
        (
            "mismatches",
            {"anonymous": 401, "public_reader": 403, "reader": 403, "writer": 200, "admin": 200},
        ),
    ],
)
def test_read_authorisation(
    anon_client: TestClient, session: Session, world: World, endpoint: str, expected: dict[str, int]
) -> None:
    path = _paths(world, session)[endpoint]
    for caller, code in expected.items():
        assert anon_client.get(path, headers=world.h(caller)).status_code == code, caller
    enable_funnel(session, False)
    assert anon_client.get(path, headers=world.h("writer")).status_code == 403
    assert anon_client.get(path, headers=world.h("admin")).status_code == 200


def test_mutation_authorisation(anon_client: TestClient, session: Session, world: World) -> None:
    live = world.projects["live"].identifier
    link = f"/api/funnel/projects/{live}/initiatives"
    body = {"initiative_id": str(world.initiative.id)}
    nominate = f"/api/funnel/projects/{live}/nominate-technology"
    nom_body = {"name": "New thing", "relevance": "Because"}
    convert = f"/api/funnel/initiatives/{world.initiative.id}/convert"
    for caller, code in (("anonymous", 401), ("public_reader", 403), ("reader", 403)):
        assert anon_client.post(link, json=body, headers=world.h(caller)).status_code == code
        assert (
            anon_client.post(nominate, json=nom_body, headers=world.h(caller)).status_code == code
        )
        assert anon_client.post(convert, json={}, headers=world.h(caller)).status_code == code
    assert anon_client.post(convert, json={}, headers=world.h("editor")).status_code == 403
    enable_funnel(session, False)
    assert anon_client.post(nominate, json=nom_body, headers=world.h("editor")).status_code == 403
    enable_funnel(session, True)
    assert anon_client.post(convert, json={}, headers=world.h("writer")).status_code == 201
    assert anon_client.post(link, json=body, headers=world.h("editor")).status_code == 201
    assert anon_client.post(nominate, json=nom_body, headers=world.h("editor")).status_code == 201


def test_active_project_count_and_privacy(
    client: TestClient, anon_client: TestClient, session: Session, world: World
) -> None:
    assert (
        client.post("/api/cycles", json={"name": "C1", "start_date": "2026-01-01"}).status_code
        == 201
    )

    def counts(caller: str) -> dict[str, int]:
        resp = anon_client.get(
            "/api/radar/current?include_status=Backlog&include_status=On Radar",
            headers=world.h(caller),
        )
        assert resp.status_code == 200
        return {e["canonical_name"]: e.get("active_project_count") for e in resp.json()["entries"]}

    internal = counts("reader")
    assert internal["Explore Mixed"] == 2
    assert internal["Backlog Busy"] == 1
    assert internal["Monitor Busy"] == 1
    assert internal["All Stopped"] == 0
    assert internal["Invest Alone"] == 0
    assert set(counts("anonymous").values()) == {0}
    assert set(counts("public_reader").values()) == {0}
    enable_funnel(session, False)
    assert set(counts("reader").values()) == {0}
    assert counts("admin")["Explore Mixed"] == 2


def test_active_project_count_ignores_archived(
    client: TestClient, session: Session, world: World
) -> None:
    client.post("/api/cycles", json={"name": "C1", "start_date": "2026-01-01"})
    svc.archive(session, world.projects["held"], world.users["admin"])
    entries = client.get("/api/radar/current").json()["entries"]
    assert {e["canonical_name"]: e["active_project_count"] for e in entries}["Explore Mixed"] == 1


def test_active_project_count_query_count_is_flat(
    client: TestClient, session: Session, world: World
) -> None:
    client.post("/api/cycles", json={"name": "C1", "start_date": "2026-01-01"})

    def queries() -> int:
        counter = {"n": 0}

        def on_execute(*_: Any) -> None:
            counter["n"] += 1

        bind = session.get_bind()
        event.listen(bind, "before_cursor_execute", on_execute)
        try:
            assert client.get("/api/radar/current").status_code == 200
        finally:
            event.remove(bind, "before_cursor_execute", on_execute)
        return counter["n"]

    queries()
    small = queries()
    writer = world.users["writer"]
    for i in range(20):
        tech = on_radar(session, f"Bulk {i}", "Explore")
        new_project(
            session, writer, title=f"Bulk {i}", technologies=(TechnologyInput(tech.id, "r"),)
        )
    assert queries() - small < 5


def test_cycle_snapshot_and_delta(
    client: TestClient, anon_client: TestClient, session: Session, world: World
) -> None:
    cycle = client.post("/api/cycles", json={"name": "C1", "start_date": "2000-01-01"}).json()
    writer = world.users["writer"]
    svc.stop(
        session,
        world.projects["live"],
        writer,
        Definitions(session),
        reason="Enough",
        lesson_learned="Lesson here",
    )
    closed = client.post(f"/api/cycles/{cycle['id']}/close", json={"end_date": "2099-01-01"})
    assert closed.status_code == 200
    stored = json.loads(closed.json()["snapshot_json"])
    by_name = {e["canonical_name"]: e for e in stored["entries"]}
    assert by_name["Explore Mixed"]["projects"] == [
        {
            "identifier": world.projects["live"].identifier,
            "title": "Live",
            "phase_label": "Start",
            "status": "stopped",
        },
        {
            "identifier": world.projects["held"].identifier,
            "title": "Held",
            "phase_label": "Start",
            "status": "on_hold",
        },
    ]
    assert by_name["Invest Alone"]["projects"] == []

    for path in ("/api/cycles", f"/api/cycles/{cycle['id']}"):
        for caller in ("anonymous", "public_reader"):
            raw = anon_client.get(path, headers=world.h(caller)).text
            assert '"projects' not in raw.replace("\\", "")
        assert "Lesson" not in anon_client.get(path, headers=world.h("anonymous")).text
    reader_view = anon_client.get(f"/api/cycles/{cycle['id']}", headers=world.h("reader")).json()
    assert "projects" in json.loads(reader_view["snapshot_json"])["entries"][0]

    delta = f"/api/cycles/{cycle['id']}/deliverables/delta.md"
    internal = anon_client.get(delta, headers=world.h("reader")).text
    assert "## Project activity" in internal
    assert "Lesson learned: Lesson here" in internal
    assert "started" in internal
    for caller in ("anonymous", "public_reader"):
        assert "Project activity" not in anon_client.get(delta, headers=world.h(caller)).text
    enable_funnel(session, False)
    assert "Project activity" not in anon_client.get(delta, headers=world.h("reader")).text


def test_project_activity_endpoint(
    anon_client: TestClient, client: TestClient, world: World
) -> None:
    cycle = client.post("/api/cycles", json={"name": "C1", "start_date": "2000-01-01"}).json()
    path = f"/api/funnel/cycles/{cycle['id']}/project-activity"
    assert anon_client.get(path).status_code == 401
    assert anon_client.get(path, headers=world.h("public_reader")).status_code == 403
    body = anon_client.get(path, headers=world.h("reader")).json()
    names = {i["name"]: i for i in body["items"]}
    assert "Backlog Busy" not in names
    assert {a["kind"] for a in names["All Stopped"]["activity"]} == {"started", "stopped"}
    assert names["All Stopped"]["activity"][-1]["lesson_learned"] == "Too early"
    assert client.get(f"/api/funnel/cycles/{uuid.uuid4()}/project-activity").status_code == 404


def test_mismatch_reasons(anon_client: TestClient, world: World) -> None:
    body = anon_client.get("/api/funnel/radar-mismatches", headers=world.h("writer")).json()
    found = {(i["name"], i["reason_key"]) for i in body["items"]}
    assert found == {
        ("Invest Alone", "invest_without_active_project"),
        ("Monitor Busy", "monitor_with_late_project"),
        ("Backlog Busy", "inactive_with_active_projects"),
        ("All Stopped", "all_projects_stopped"),
    }
    assert body["total"] == 4
    assert all(i["reason"] for i in body["items"])


def test_initiative_link_unlink_and_topic_payload(
    anon_client: TestClient, session: Session, world: World
) -> None:
    live = world.projects["live"].identifier
    base = f"/api/funnel/projects/{live}/initiatives"
    iid = str(world.initiative.id)
    assert (
        anon_client.post(
            base, json={"initiative_id": str(uuid.uuid4())}, headers=world.h("editor")
        ).status_code
        == 404
    )
    first = anon_client.post(base, json={"initiative_id": iid}, headers=world.h("editor"))
    assert first.status_code == 201
    assert first.json()[0]["initiative_id"] == iid
    assert first.json()[0]["technology_name"] == "Explore Mixed"
    assert (
        anon_client.post(base, json={"initiative_id": iid}, headers=world.h("editor")).status_code
        == 409
    )

    topic = anon_client.get("/api/topics/explore-mixed", headers=world.h("reader")).json()
    assert topic["initiatives"][0]["project"] == {"identifier": live, "title": "Live"}
    for caller in ("anonymous", "public_reader"):
        public = anon_client.get("/api/topics/explore-mixed", headers=world.h(caller)).json()
        assert public["initiatives"][0]["project"] is None

    gone = anon_client.delete(f"{base}/{iid}", headers=world.h("editor"))
    assert gone.status_code == 200 and gone.json() == []
    assert anon_client.delete(f"{base}/{iid}", headers=world.h("editor")).status_code == 404
    assert session.exec(select(ProjectInitiative)).all() == []


def test_convert_leaves_initiative_unchanged(
    anon_client: TestClient, session: Session, world: World
) -> None:
    before = world.initiative.model_dump()
    path = f"/api/funnel/initiatives/{world.initiative.id}/convert"
    resp = anon_client.post(
        path, json={"method_key": "loop", "track_key": "alpha"}, headers=world.h("writer")
    )
    assert resp.status_code == 201
    identifier = resp.json()["project"]["identifier"]
    project = svc.get_project(session, identifier)
    assert (project.title, project.summary, project.track_key) == (
        "Try it",
        "Initiative text",
        "alpha",
    )
    assert project.created_by_name == "Writer Person"
    detail = svc.loads(None)
    assert detail == {}
    link = session.exec(select(ProjectInitiative)).one()
    assert (link.project_id, link.initiative_id) == (project.id, world.initiative.id)
    from app.models.project import ProjectTechnology

    tech_link = session.exec(
        select(ProjectTechnology).where(ProjectTechnology.project_id == project.id)
    ).one()
    assert tech_link.technology_id == world.initiative.technology_id
    assert tech_link.relevance == "Initiative text"
    session.expire_all()
    after = session.get(Initiative, world.initiative.id)
    assert after is not None and after.model_dump() == before
    assert anon_client.post(path, json={}, headers=world.h("writer")).status_code == 409
    listed = anon_client.get(
        f"/api/funnel/projects/{identifier}/initiatives", headers=world.h("reader")
    ).json()
    assert listed[0]["title"] == "Try it"
    assert (
        anon_client.post(
            f"/api/funnel/initiatives/{uuid.uuid4()}/convert", json={}, headers=world.h("writer")
        ).status_code
        == 404
    )


def test_nominate_creates_backlog_entry_and_link(
    anon_client: TestClient, session: Session, world: World
) -> None:
    live = world.projects["live"]
    path = f"/api/funnel/projects/{live.identifier}/nominate-technology"
    body = {"name": "Brand New Tech", "summary": "A short description", "relevance": "We need it"}
    resp = anon_client.post(path, json=body, headers=world.h("editor"))
    assert resp.status_code == 201
    assert any(
        t["name"] == "Brand New Tech" and t["relevance"] == "We need it"
        for t in resp.json()["technologies"]
    )
    topic = session.exec(select(Topic).where(Topic.canonical_name == "Brand New Tech")).one()
    tech = session.exec(select(Technology).where(Technology.topic_id == topic.id)).one()
    assert (tech.registry_status, tech.current_ring) == ("Backlog", None)
    assert session.exec(select(Alias).where(Alias.topic_id == topic.id)).all()
    movement = session.exec(
        select(MovementEvent).where(MovementEvent.technology_id == tech.id)
    ).all()
    assert topic.not_for_external_publication is True
    assert [m.rationale for m in movement] == ["Nominated from a project"]
    kinds = {
        e.kind for e in session.exec(select(ProjectEvent).where(ProjectEvent.project_id == live.id))
    }
    assert {"technology_nominated", "technology_linked"} <= kinds
    assert anon_client.post(path, json=body, headers=world.h("editor")).status_code == 409


def test_nominated_topic_stays_hidden_from_anonymous_callers(
    anon_client: TestClient, client: TestClient, session: Session, world: World
) -> None:
    cycle_id = client.post("/api/cycles", json={"name": "C1", "start_date": "2026-01-01"}).json()[
        "id"
    ]
    live = world.projects["live"]
    body = {"name": "Quiet Widget", "summary": "Hush", "relevance": "CONFIDENTIAL relevance"}
    resp = anon_client.post(
        f"/api/funnel/projects/{live.identifier}/nominate-technology",
        json=body,
        headers=world.h("editor"),
    )
    assert resp.status_code == 201, resp.text
    topic = session.exec(select(Topic).where(Topic.canonical_name == "Quiet Widget")).one()
    tech = session.exec(select(Technology).where(Technology.topic_id == topic.id)).one()

    def hidden(text: str) -> None:
        assert live.identifier not in text
        assert "CONFIDENTIAL" not in text
        assert "Quiet Widget" not in text

    assert anon_client.get(f"/api/technologies/{tech.id}/movements").status_code == 404
    for path in (
        "/api/topics",
        "/api/radar/current",
        f"/api/cycles/{cycle_id}/deliverables/delta.md",
        f"/api/cycles/{cycle_id}/deliverables/radar.json",
    ):
        response = anon_client.get(path)
        assert response.status_code == 200, path
        hidden(response.text)
    assert anon_client.get(f"/api/topics/{topic.slug}").status_code == 404

    internal = anon_client.get(f"/api/technologies/{tech.id}/movements", headers=world.h("reader"))
    assert internal.status_code == 200
    assert live.identifier not in internal.text and "CONFIDENTIAL" not in internal.text
    events = anon_client.get(
        f"/api/funnel/projects/{live.identifier}/events", headers=world.h("reader")
    ).json()["items"]
    assert any(e["kind"] == "technology_nominated" for e in events)


def test_nominate_fails_cleanly_at_five_links(
    anon_client: TestClient, session: Session, world: World
) -> None:
    live = world.projects["live"]
    for i in range(3):
        tech = technology(session, f"Filler {i}")
        svc.link_technology(session, live, world.users["writer"], TechnologyInput(tech.id, "f"))
    path = f"/api/funnel/projects/{live.identifier}/nominate-technology"
    resp = anon_client.post(
        path, json={"name": "One too many", "relevance": "r"}, headers=world.h("editor")
    )
    assert resp.status_code == 409
    assert session.exec(select(Topic).where(Topic.canonical_name == "One too many")).first() is None
