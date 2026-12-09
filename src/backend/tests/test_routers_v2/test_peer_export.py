"""Peer-reference export endpoint tests: content, selection, privacy and round trip."""

import json
from collections.abc import Callable

from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.models.assessment import Assessment
from app.models.factsheet import Factsheet
from app.models.peer_reference import PeerReference
from app.models.segment import Segment
from app.models.setting import Setting
from app.models.technology import RegistryStatus, Technology
from app.models.topic import Topic
from app.models.user import User, UserRole
from app.services.visibility import VISIBILITY_SETTING_KEY

EXPORT = "/api/manage/export/peer-references"
IMPORT = "/api/manage/import/peer-references"
SOURCE = {
    "party_name": "Acme Energy",
    "party_slug": "acme-energy",
    "source_name": "acme-radar-2026",
    "source_url": "https://acme.example/radar/",
}


def _seed(
    session: Session,
    name: str,
    slug: str,
    *,
    private: bool = False,
    status: RegistryStatus = RegistryStatus.OnRadar,
) -> Topic:
    segment = session.exec(select(Segment).where(Segment.slug == "data-ai")).one()
    topic = Topic(canonical_name=name, slug=slug, not_for_external_publication=private)
    session.add(topic)
    session.flush()
    placed = status == RegistryStatus.OnRadar
    tech = Technology(
        topic_id=topic.id,
        registry_status=str(status),
        current_segment_id=segment.id if placed else None,
        current_ring="Pilot" if placed else None,
    )
    session.add(tech)
    session.flush()
    factsheet = Factsheet(technology_id=tech.id, version=1, summary=f"{name} summary")
    session.add(factsheet)
    session.flush()
    session.add(Assessment(factsheet_id=factsheet.id, time_to_mainstream="2-5 yr", trl=5))
    tech.current_factsheet_id = factsheet.id
    session.add(tech)
    session.commit()
    return topic


def test_exports_the_radar_without_private_topics(client: TestClient, session: Session) -> None:
    _seed(session, "Graph Databases", "graph-databases")
    _seed(session, "Hidden Tech", "hidden-tech", private=True)
    _seed(session, "Shelved Tech", "shelved-tech", status=RegistryStatus.Backlog)

    resp = client.post(EXPORT, json={"source": SOURCE})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["format"] == "nodus-peer-reference"
    assert body["source"]["party_name"] == "Acme Energy"
    assert body["topics"] == [
        {
            "canonical_name": "Graph Databases",
            "slug": "graph-databases",
            "peer_title": "Graph Databases",
            "peer_ring_label": "Pilot",
            "peer_segment_label": "Data & AI",
            "peer_time_to_mainstream_label": "2-5 yr",
            "summary": "Graph Databases summary",
            "urls": [
                {
                    "url": "https://acme.example/radar/topic/graph-databases",
                    "label": "View on Acme Energy",
                    "display_order": 0,
                }
            ],
        }
    ]
    assert "Hidden Tech" not in resp.text


def test_slugs_select_topics_and_never_private_ones(client: TestClient, session: Session) -> None:
    _seed(session, "Graph Databases", "graph-databases")
    _seed(session, "Hidden Tech", "hidden-tech", private=True)
    _seed(session, "Shelved Tech", "shelved-tech", status=RegistryStatus.Backlog)
    body = client.post(
        EXPORT,
        json={
            "source": {"party_name": "Acme", "source_name": "acme"},
            "slugs": ["shelved-tech", "hidden-tech", "nope"],
        },
    ).json()
    [topic] = body["topics"]
    assert topic["slug"] == "shelved-tech"
    assert topic["peer_ring_label"] is None
    assert topic["urls"] == []


def test_assessment_hidden_from_the_caller_is_left_out(
    anon_client: TestClient,
    session: Session,
    make_user: Callable[..., tuple[User, str]],
    auth_header: Callable[[str], dict[str, str]],
) -> None:
    _seed(session, "Graph Databases", "graph-databases")
    session.add(
        Setting(key=VISIBILITY_SETTING_KEY, value=json.dumps({"assessment": ["writer", "admin"]}))
    )
    session.commit()
    _, token = make_user(role=UserRole.Reader)
    body = anon_client.post(EXPORT, json={"source": SOURCE}, headers=auth_header(token)).json()
    assert body["topics"][0]["peer_time_to_mainstream_label"] is None
    assert body["topics"][0]["peer_ring_label"] == "Pilot"


def test_anonymous_cannot_export(anon_client: TestClient) -> None:
    assert anon_client.post(EXPORT, json={"source": SOURCE}).status_code in (401, 403)


def test_export_is_accepted_by_the_import(client: TestClient, session: Session) -> None:
    _seed(session, "Graph Databases", "graph-databases")
    exported = client.post(EXPORT, json={"source": SOURCE}).json()
    summary = client.post(IMPORT, json=exported).json()
    assert summary["topics_matched"] == 1
    assert summary["peer_references_created"] == 1
    assert len(session.exec(select(PeerReference)).all()) == 1
