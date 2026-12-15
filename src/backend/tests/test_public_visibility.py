"""Read routes must not leak non-public topics or restricted fields to public-only callers.

Anonymous callers and ``public_reader`` accounts are public-only. Each test seeds one public
and one ``not_for_external_publication`` topic, with a factsheet, assessment, linked person,
peer reference, movement event and hero image each, plus a closed cycle that froze a snapshot.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from sqlmodel import Session, select

from app.models.assessment import Assessment
from app.models.cycle import Cycle
from app.models.factsheet import Factsheet
from app.models.media_asset import MediaAsset
from app.models.movement_event import EventType, MovementEvent
from app.models.party import Party
from app.models.peer_reference import PeerReference, PeerReferenceUrl
from app.models.person import Person
from app.models.segment import Segment
from app.models.setting import Setting
from app.models.technology import RegistryStatus, Ring, Technology
from app.models.topic import Topic
from app.models.topic_person_link import PersonLinkRole, TopicPersonLink
from app.models.user import User, UserRole
from app.services.visibility import VISIBILITY_SETTING_KEY

MakeUser = Callable[..., tuple[User, str]]
GetAs = Callable[[str, str], Response]

PUBLIC_ONLY = ["anonymous", "public_reader"]
INTERNAL = ["reader", "writer", "admin"]

KEY_PLAYERS = "KEYPLAYERS-secret"
CHALLENGES = "CHALLENGES-secret"
NEXT_STEPS = "NEXTSTEPS-secret"
RATIONALE = "RATIONALE-secret"
PEER_NOTES = "PEERNOTES-secret"
PEER_URL = "https://peer.example.com/internal-source"


@dataclass
class Topics:
    cycle_id: uuid.UUID
    public_slug: str
    private_slug: str
    public_topic_id: uuid.UUID
    private_topic_id: uuid.UUID
    public_tech_id: uuid.UUID
    private_tech_id: uuid.UUID
    public_asset_id: uuid.UUID
    private_asset_id: uuid.UUID
    orphan_asset_id: uuid.UUID
    segment_id: uuid.UUID


def _asset(session: Session) -> uuid.UUID:
    asset = MediaAsset(
        content_type="image/avif", data=b"image-bytes", width_px=1, height_px=1, byte_size=11
    )
    session.add(asset)
    session.flush()
    return asset.id


def _seed_topic(
    session: Session,
    name: str,
    *,
    private: bool,
    segment_id: uuid.UUID,
    cycle_id: uuid.UUID,
    asset_id: uuid.UUID,
) -> tuple[Topic, Technology]:
    topic = Topic(
        canonical_name=name,
        slug=name.lower().replace(" ", "-"),
        not_for_external_publication=private,
    )
    session.add(topic)
    session.flush()
    tech = Technology(
        topic_id=topic.id,
        registry_status=str(RegistryStatus.OnRadar),
        current_ring=str(Ring.Pilot),
        current_segment_id=segment_id,
        hero_image_id=asset_id,
    )
    session.add(tech)
    session.flush()
    factsheet = Factsheet(
        technology_id=tech.id,
        version=1,
        summary=f"{name} summary",
        description=f"{name} description",
        key_players=KEY_PLAYERS,
        tax_credit_candidate="Yes",
        publication_links="[]",
        recommended_next_steps=NEXT_STEPS,
        current_challenges=CHALLENGES,
    )
    session.add(factsheet)
    session.flush()
    tech.current_factsheet_id = factsheet.id
    session.add(tech)
    session.add(
        Assessment(
            factsheet_id=factsheet.id,
            trl=6,
            strategic_relevance="High",
            impact_potential="High",
            implementation_feasibility="Medium",
            time_to_mainstream="2-5 yr",
            collaboration_potential="High",
        )
    )
    person = Person(full_name=f"{name} Contact", company="Acme", role="Engineer")
    session.add(person)
    session.flush()
    session.add(
        TopicPersonLink(topic_id=topic.id, person_id=person.id, link_role=str(PersonLinkRole.Owner))
    )
    party = Party(name=f"{name} Peer", slug=f"{topic.slug}-peer")
    session.add(party)
    session.flush()
    peer = PeerReference(
        topic_id=topic.id,
        party_id=party.id,
        peer_title="Same tech elsewhere",
        peer_ring_label="Adopt",
        summary="Peer summary",
        notes=PEER_NOTES,
    )
    session.add(peer)
    session.flush()
    session.add(PeerReferenceUrl(peer_reference_id=peer.id, url=PEER_URL))
    session.add(
        MovementEvent(
            technology_id=tech.id,
            cycle_id=cycle_id,
            event_type=str(EventType.Promoted),
            from_value=str(Ring.Explore),
            to_value=str(Ring.Pilot),
            rationale=RATIONALE,
        )
    )
    return topic, tech


@pytest.fixture(name="world")
def world_fixture(session: Session, client: TestClient) -> Topics:
    """Seed the two topics and close a cycle so a snapshot is stored with both."""
    segment = session.exec(select(Segment)).first()
    assert segment is not None
    cycle = Cycle(name="2026-Public-Visibility", start_date=date.today() - timedelta(days=30))
    session.add(cycle)
    session.flush()
    public_asset = _asset(session)
    private_asset = _asset(session)
    orphan_asset = _asset(session)
    public_topic, public_tech = _seed_topic(
        session,
        "Public Topic",
        private=False,
        segment_id=segment.id,
        cycle_id=cycle.id,
        asset_id=public_asset,
    )
    private_topic, private_tech = _seed_topic(
        session,
        "Private Topic",
        private=True,
        segment_id=segment.id,
        cycle_id=cycle.id,
        asset_id=private_asset,
    )
    session.commit()

    closed = client.post(f"/api/cycles/{cycle.id}/close", json={})
    assert closed.status_code == 200, closed.text
    return Topics(
        cycle_id=cycle.id,
        public_slug=public_topic.slug,
        private_slug=private_topic.slug,
        public_topic_id=public_topic.id,
        private_topic_id=private_topic.id,
        public_tech_id=public_tech.id,
        private_tech_id=private_tech.id,
        public_asset_id=public_asset,
        private_asset_id=private_asset,
        orphan_asset_id=orphan_asset,
        segment_id=segment.id,
    )


@pytest.fixture(name="get_as")
def get_as_fixture(
    anon_client: TestClient,
    make_user: MakeUser,
    auth_header: Callable[[str], dict[str, str]],
) -> GetAs:
    """Return ``get_as(caller, path)`` that sends a GET as anonymous, public_reader, reader, ..."""
    tokens: dict[str, dict[str, str]] = {"anonymous": {}}
    for role in (UserRole.PublicReader, UserRole.Reader, UserRole.Writer, UserRole.Admin):
        _, token = make_user(role=role, username=f"vis_{role.value}")
        tokens[role.value] = auth_header(token)

    def get_as(caller: str, path: str) -> Response:
        return anon_client.get(path, headers=tokens[caller])

    return get_as


def _hide(session: Session, path: str, roles: list[str]) -> None:
    row = session.exec(select(Setting).where(Setting.key == VISIBILITY_SETTING_KEY)).first()
    saved = json.loads(row.value) if row is not None else {}
    saved[path] = roles
    if row is None:
        row = Setting(key=VISIBILITY_SETTING_KEY, value="")
    row.value = json.dumps(saved)
    session.add(row)
    session.commit()


@pytest.mark.parametrize("caller", PUBLIC_ONLY)
def test_cycle_snapshot_drops_non_public_topics(caller: str, world: Topics, get_as: GetAs) -> None:
    for path in ("/api/cycles", f"/api/cycles/{world.cycle_id}"):
        response = get_as(caller, path)
        assert response.status_code == 200
        text = response.text
        assert "Public Topic" in text
        assert "Private Topic" not in text
        assert world.private_slug not in text
        assert str(world.private_tech_id) not in text


@pytest.mark.parametrize("caller", INTERNAL)
def test_cycle_snapshot_keeps_non_public_topics_for_internal(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    response = get_as(caller, f"/api/cycles/{world.cycle_id}")
    snapshot = json.loads(response.json()["snapshot_json"])
    assert {e["slug"] for e in snapshot["entries"]} == {world.public_slug, world.private_slug}


def test_cycle_snapshot_drops_topic_made_non_public_after_close(
    world: Topics, session: Session, get_as: GetAs
) -> None:
    topic = session.get(Topic, world.public_topic_id)
    assert topic is not None
    topic.not_for_external_publication = True
    session.add(topic)
    session.commit()

    response = get_as("anonymous", f"/api/cycles/{world.cycle_id}")

    snapshot = json.loads(response.json()["snapshot_json"])
    assert snapshot["entries"] == []


def test_cycle_snapshot_hides_person_count_when_persons_hidden(
    world: Topics, session: Session, get_as: GetAs
) -> None:
    _hide(session, "persons", ["writer", "admin"])

    for caller, expected in (("anonymous", False), ("reader", False), ("writer", True)):
        response = get_as(caller, f"/api/cycles/{world.cycle_id}")
        snapshot = json.loads(response.json()["snapshot_json"])
        assert all(("person_count" in e) is expected for e in snapshot["entries"]), caller


@pytest.mark.parametrize("caller", PUBLIC_ONLY)
def test_factsheet_versions_hide_restricted_fields_and_non_public_topics(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    listing = get_as(caller, f"/api/technologies/{world.public_tech_id}/factsheets")
    single = get_as(caller, f"/api/technologies/{world.public_tech_id}/factsheets/1")
    for response in (listing, single):
        assert response.status_code == 200
        assert KEY_PLAYERS not in response.text
        assert CHALLENGES not in response.text
        assert NEXT_STEPS not in response.text
    version = single.json()
    assert version["summary"] == "Public Topic summary"
    assert "tax_credit_candidate" not in version
    assert listing.json()[0]["summary"] == "Public Topic summary"

    for path in (
        f"/api/technologies/{world.private_tech_id}/factsheets",
        f"/api/technologies/{world.private_tech_id}/factsheets/1",
    ):
        assert get_as(caller, path).status_code == 404


def test_factsheet_versions_follow_role_for_internal_callers(world: Topics, get_as: GetAs) -> None:
    path = f"/api/technologies/{world.public_tech_id}/factsheets/1"
    reader = get_as("reader", path).json()
    assert reader["key_players"] == KEY_PLAYERS
    assert reader["current_challenges"] == CHALLENGES
    assert "recommended_next_steps" not in reader
    for caller in ("writer", "admin"):
        full = get_as(caller, path).json()
        assert full["recommended_next_steps"] == NEXT_STEPS
        assert full["tax_credit_candidate"] == "Yes"
    private = get_as("reader", f"/api/technologies/{world.private_tech_id}/factsheets")
    assert private.status_code == 200
    assert private.json()[0]["key_players"] == KEY_PLAYERS


@pytest.mark.parametrize("caller", PUBLIC_ONLY)
def test_movement_history_hides_events_from_public_only(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    response = get_as(caller, f"/api/technologies/{world.public_tech_id}/movements")
    assert response.status_code == 200
    assert response.json() == []
    private = get_as(caller, f"/api/technologies/{world.private_tech_id}/movements")
    assert private.status_code == 404


@pytest.mark.parametrize("caller", INTERNAL)
def test_movement_history_shows_events_to_internal(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    response = get_as(caller, f"/api/technologies/{world.private_tech_id}/movements")
    assert [e["rationale"] for e in response.json()] == [RATIONALE]


def test_movement_history_follows_visibility_setting(
    world: Topics, session: Session, get_as: GetAs
) -> None:
    path = f"/api/technologies/{world.public_tech_id}/movements"
    _hide(session, "recent_events", ["public_reader", "reader", "writer", "admin"])
    assert len(get_as("public_reader", path).json()) == 1
    _hide(session, "recent_events", ["writer", "admin"])
    assert get_as("reader", path).json() == []
    assert len(get_as("admin", path).json()) == 1


@pytest.mark.parametrize("caller", PUBLIC_ONLY)
def test_radar_scores_follow_assessment_visibility(
    caller: str, world: Topics, session: Session, get_as: GetAs
) -> None:
    def entry_of(who: str) -> dict[str, object]:
        response = get_as(who, "/api/radar/current")
        entries = response.json()["entries"]
        return next(e for e in entries if e["slug"] == world.public_slug)

    assert entry_of(caller)["trl"] == 6

    _hide(session, "assessment", ["reader", "writer", "admin"])

    hidden = entry_of(caller)
    assert hidden["trl"] is None
    assert hidden["strategic_relevance"] is None
    assert hidden["time_to_mainstream"] is None
    for who in INTERNAL:
        shown = entry_of(who)
        assert shown["trl"] == 6
        assert shown["strategic_relevance"] == "High"


@pytest.mark.parametrize("caller", PUBLIC_ONLY)
def test_detailed_report_leaves_out_restricted_fields(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    response = get_as(caller, f"/api/cycles/{world.cycle_id}/deliverables/detailed.md")
    text = response.text
    assert "Public Topic" in text
    assert "Private Topic" not in text
    assert KEY_PLAYERS not in text
    assert CHALLENGES not in text
    assert NEXT_STEPS not in text


def test_detailed_report_follows_role_for_internal_callers(world: Topics, get_as: GetAs) -> None:
    path = f"/api/cycles/{world.cycle_id}/deliverables/detailed.md"
    reader = get_as("reader", path).text
    assert KEY_PLAYERS in reader
    assert CHALLENGES in reader
    assert NEXT_STEPS not in reader
    for caller in ("writer", "admin"):
        text = get_as(caller, path).text
        assert KEY_PLAYERS in text
        assert NEXT_STEPS in text


@pytest.mark.parametrize("caller", PUBLIC_ONLY)
def test_radar_snapshot_deliverable_hides_person_count(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    path = f"/api/cycles/{world.cycle_id}/deliverables/radar.json"
    entries = get_as(caller, path).json()["entries"]
    assert [e["slug"] for e in entries] == [world.public_slug]
    assert "person_count" not in entries[0]
    assert entries[0]["peer_reference_count"] == 1


@pytest.mark.parametrize("caller", INTERNAL)
def test_radar_snapshot_deliverable_keeps_person_count_for_internal(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    path = f"/api/cycles/{world.cycle_id}/deliverables/radar.json"
    entries = get_as(caller, path).json()["entries"]
    assert {e["person_count"] for e in entries} == {1}


def test_radar_snapshot_deliverable_hides_peer_count_when_hidden(
    world: Topics, session: Session, get_as: GetAs
) -> None:
    _hide(session, "peer_references", ["reader", "writer", "admin"])
    path = f"/api/cycles/{world.cycle_id}/deliverables/radar.json"
    entries = get_as("anonymous", path).json()["entries"]
    assert "peer_reference_count" not in entries[0]


@pytest.mark.parametrize("caller", PUBLIC_ONLY)
def test_delta_document_leaves_out_rationale(caller: str, world: Topics, get_as: GetAs) -> None:
    text = get_as(caller, f"/api/cycles/{world.cycle_id}/deliverables/delta.md").text
    assert "Public Topic" in text
    assert "Private Topic" not in text
    assert RATIONALE not in text


@pytest.mark.parametrize("caller", INTERNAL)
def test_delta_document_keeps_rationale_for_internal(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    text = get_as(caller, f"/api/cycles/{world.cycle_id}/deliverables/delta.md").text
    assert RATIONALE in text


@pytest.mark.parametrize("caller", PUBLIC_ONLY)
def test_peer_reference_list_gives_public_fields_only(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    response = get_as(caller, f"/api/manage/topics/{world.public_topic_id}/peer-references")
    assert response.status_code == 200
    assert PEER_NOTES not in response.text
    assert PEER_URL not in response.text
    refs = response.json()
    assert [r["peer_title"] for r in refs] == ["Same tech elsewhere"]
    assert refs[0]["notes"] is None
    assert refs[0]["urls"] == []
    private = get_as(caller, f"/api/manage/topics/{world.private_topic_id}/peer-references")
    assert private.status_code == 404


@pytest.mark.parametrize("caller", INTERNAL)
def test_peer_reference_list_keeps_notes_for_internal(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    response = get_as(caller, f"/api/manage/topics/{world.public_topic_id}/peer-references")
    refs = response.json()
    assert refs[0]["notes"] == PEER_NOTES
    assert refs[0]["urls"][0]["url"] == PEER_URL


def test_peer_reference_list_follows_visibility_setting(
    world: Topics, session: Session, get_as: GetAs
) -> None:
    _hide(session, "peer_references", ["reader", "writer", "admin"])
    path = f"/api/manage/topics/{world.public_topic_id}/peer-references"
    assert get_as("anonymous", path).json() == []
    assert get_as("public_reader", path).json() == []
    assert len(get_as("reader", path).json()) == 1


@pytest.mark.parametrize("caller", PUBLIC_ONLY)
def test_segment_list_hides_inactive_segments_and_non_public_counts(
    caller: str, world: Topics, session: Session, get_as: GetAs
) -> None:
    session.add(Segment(name="Retired", slug="retired", display_order=99, is_active=False))
    session.commit()

    response = get_as(caller, "/api/segments?include_inactive=true")

    segments = {s["slug"]: s for s in response.json()}
    assert "retired" not in segments
    assert segments["engineering"]["usage_count"] == 1


@pytest.mark.parametrize("caller", INTERNAL)
def test_segment_list_keeps_inactive_segments_and_full_counts_for_internal(
    caller: str, world: Topics, session: Session, get_as: GetAs
) -> None:
    session.add(Segment(name="Retired", slug="retired", display_order=99, is_active=False))
    session.commit()

    response = get_as(caller, "/api/segments?include_inactive=true")

    segments = {s["slug"]: s for s in response.json()}
    assert "retired" in segments
    assert segments["engineering"]["usage_count"] == 2


@pytest.mark.parametrize("caller", PUBLIC_ONLY)
def test_media_of_non_public_topic_is_not_served_to_public_only(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    public = get_as(caller, f"/api/media/{world.public_asset_id}")
    assert public.status_code == 200
    assert public.headers["cache-control"].startswith("public")
    for asset_id in (world.private_asset_id, world.orphan_asset_id):
        assert get_as(caller, f"/api/media/{asset_id}").status_code == 404


@pytest.mark.parametrize("caller", INTERNAL)
def test_media_of_non_public_topic_is_served_privately_to_internal(
    caller: str, world: Topics, get_as: GetAs
) -> None:
    response = get_as(caller, f"/api/media/{world.private_asset_id}")
    assert response.status_code == 200
    assert response.content == b"image-bytes"
    assert response.headers["cache-control"].startswith("private")


def test_unreadable_snapshot_is_withheld_from_public_callers(session) -> None:  # type: ignore[no-untyped-def]
    from app.services.deliverables import filter_stored_snapshot

    assert (
        filter_stored_snapshot(session, "not json", public_only=True, hidden_fields=frozenset())
        is None
    )
    assert (
        filter_stored_snapshot(
            session, '{"entries": "x"}', public_only=True, hidden_fields=frozenset()
        )
        is None
    )
