"""Technology share export and import endpoint tests.

Covers content groups and what the export can never contain, selection by
slug, the visibility-driven defaults, the import report, placement and segment
choices, duplicate and existing detection, hostile input, per-row failure
isolation, idempotent re-import and role gates.
"""

import base64
import io
import json
from collections.abc import Callable
from datetime import date

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from PIL import Image
from sqlmodel import Session, select

from app.models.alias import Alias
from app.models.assessment import Assessment
from app.models.cycle import Cycle
from app.models.factsheet import Factsheet
from app.models.media_asset import MediaAsset
from app.models.movement_event import MovementEvent
from app.models.party import Party
from app.models.person import Person
from app.models.segment import Segment
from app.models.setting import Setting
from app.models.technology import RegistryStatus, Technology
from app.models.topic import Topic
from app.models.topic_person_link import TopicPersonLink
from app.models.user import User, UserRole
from app.schemas import technology_share as share_schema
from app.services import technology_share
from app.services.media import upload_media_asset
from app.services.normalize import normalize_alias
from app.services.visibility import VISIBILITY_SETTING_KEY

EXPORT = "/api/manage/export/technologies"
IMPORT = "/api/manage/import/technologies"
ALL_GROUPS = [
    "description",
    "links",
    "aliases",
    "placement",
    "maturity",
    "images",
    "scores",
    "key_players",
]


def _png_bytes() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (64, 64), (10, 120, 200)).save(buffer, format="PNG")
    return buffer.getvalue()


def _png_base64() -> str:
    return base64.b64encode(_png_bytes()).decode()


def _seed_technology(
    session: Session,
    name: str,
    slug: str,
    *,
    private: bool = False,
    status: RegistryStatus = RegistryStatus.OnRadar,
    with_image: bool = False,
    links: list | None = None,
) -> Technology:
    segment = session.exec(select(Segment).where(Segment.slug == "data-ai")).one()
    topic = Topic(canonical_name=name, slug=slug, not_for_external_publication=private)
    session.add(topic)
    session.flush()
    session.add(
        Alias(topic_id=topic.id, alias_name=name, alias_name_normalised=normalize_alias(name))
    )
    placed = status == RegistryStatus.OnRadar
    tech = Technology(
        topic_id=topic.id,
        registry_status=str(status),
        current_segment_id=segment.id if placed else None,
        current_ring="Pilot" if placed else None,
    )
    session.add(tech)
    session.flush()
    factsheet = Factsheet(
        technology_id=tech.id,
        version=1,
        summary=f"{name} summary",
        description=f"{name} description",
        key_players="KEYPLAYER Vendor A",
        recommended_next_steps="SECRET next steps",
        current_challenges="SECRET challenges",
        publication_links=json.dumps(
            links
            if links is not None
            else [{"url": "https://example.org/paper", "description": "P"}]
        ),
    )
    session.add(factsheet)
    session.flush()
    session.add(
        Assessment(
            factsheet_id=factsheet.id,
            strategic_relevance="High",
            strategic_relevance_notes="SECRET relevance notes",
            impact_potential="Transformational",
            time_to_mainstream="2-5 yr",
            trl=6,
            trl_notes="SECRET trl notes",
        )
    )
    tech.current_factsheet_id = factsheet.id
    session.add(tech)
    session.commit()
    if with_image:
        asset = upload_media_asset(session, _png_bytes(), "image/png", alt_text="Alt")
        tech.hero_image_id = asset.id
        session.add(tech)
        session.commit()
    session.refresh(tech)
    return tech


def _share(technologies: list[dict], segments: list[dict] | None = None, **overrides) -> dict:
    body = {
        "version": "1.0",
        "format": "nodus-technology-share",
        "source": {"name": "Acme", "url": "https://acme.example"},
        "content": ALL_GROUPS,
        "segments": segments
        if segments is not None
        else [{"name": "Data & AI", "slug": "data-ai", "theme_key": "violet"}],
        "technologies": technologies,
    }
    body.update(overrides)
    return body


def _shared(name: str, slug: str, **fields) -> dict:
    base = {
        "canonical_name": name,
        "slug": slug,
        "summary": f"{name} summary",
        "description": f"{name} description",
        "last_updated": "2026-11-01",
        "publication_links": [{"url": "https://example.org/paper", "description": None}],
        "aliases": [],
        "segment_slug": "data-ai",
        "ring": "Explore",
        "maturity": {"trl": 4, "time_to_mainstream": "2-5 yr"},
        "scores": {"strategic_relevance": "Medium"},
        "key_players": "Vendor A",
    }
    base.update(fields)
    return base


def _import(client: TestClient, share: dict, dry_run: bool = False, **options) -> dict:
    resp = client.post(
        IMPORT,
        json={"share": share, "options": options},
        params={"dry_run": "true" if dry_run else "false"},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _rows(report: dict) -> dict[str, dict]:
    return {row["slug"]: row for row in report["rows"]}


class TestExportContent:
    def test_default_export_is_the_public_view(self, client: TestClient, session: Session) -> None:
        tech = _seed_technology(session, "Graph Databases", "graph-databases", with_image=True)
        session.add(
            Alias(
                topic_id=tech.topic_id,
                alias_name="Graph DB",
                alias_name_normalised=normalize_alias("Graph DB"),
            )
        )
        session.commit()

        resp = client.post(EXPORT)
        assert resp.status_code == 200, resp.text
        assert "attachment" in resp.headers["content-disposition"]
        body = resp.json()
        assert body["format"] == "nodus-technology-share"
        assert body["version"] == "1.0"
        assert body["generator"]["name"] == "nodus"
        assert body["content"] == [
            "description",
            "links",
            "aliases",
            "placement",
            "maturity",
            "images",
        ]
        assert body["segments"] == [{"name": "Data & AI", "slug": "data-ai", "theme_key": "violet"}]
        [shared] = body["technologies"]
        assert shared["canonical_name"] == "Graph Databases"
        assert shared["summary"] == "Graph Databases summary"
        assert shared["description"] == "Graph Databases description"
        assert shared["aliases"] == ["Graph DB"]
        assert shared["ring"] == "Pilot"
        assert shared["segment_slug"] == "data-ai"
        assert shared["maturity"] == {"trl": 6, "time_to_mainstream": "2-5 yr"}
        assert shared["publication_links"][0]["url"] == "https://example.org/paper"
        assert shared["hero_image"]["content_type"] == "image/avif"
        assert shared["scores"] is None
        assert shared["key_players"] is None
        assert "KEYPLAYER" not in resp.text
        assert "strategic_relevance" not in json.dumps(shared["maturity"])

    def test_scores_and_key_players_only_when_asked(
        self, client: TestClient, session: Session
    ) -> None:
        _seed_technology(session, "Graph Databases", "graph-databases")
        body = client.post(EXPORT, json={"include": ["scores", "key_players"]}).json()
        [shared] = body["technologies"]
        assert body["content"] == ["scores", "key_players"]
        assert shared["scores"] == {
            "strategic_relevance": "High",
            "impact_potential": "Transformational",
            "implementation_feasibility": None,
            "collaboration_potential": None,
        }
        assert shared["key_players"] == "KEYPLAYER Vendor A"
        assert shared["description"] is None
        assert shared["publication_links"] is None
        assert shared["aliases"] is None
        assert shared["ring"] is None
        assert shared["segment_slug"] is None
        assert shared["maturity"] is None
        assert shared["hero_image"] is None
        assert body["segments"] == []

    def test_basics_only(self, client: TestClient, session: Session) -> None:
        _seed_technology(session, "Graph Databases", "graph-databases", with_image=True)
        body = client.post(EXPORT, json={"include": []}).json()
        [shared] = body["technologies"]
        assert body["content"] == []
        assert {k for k, v in shared.items() if v not in (None, "")} == {
            "canonical_name",
            "slug",
            "summary",
        }

    def test_never_included_data_cannot_leave(self, client: TestClient, session: Session) -> None:
        tech = _seed_technology(session, "Graph Databases", "graph-databases")
        _seed_technology(session, "Hidden Tech", "hidden-tech", private=True)
        _seed_technology(session, "Shelved Tech", "shelved-tech", status=RegistryStatus.Backlog)
        _seed_technology(session, "Adopted Tech", "adopted-tech", status=RegistryStatus.Adopted)
        party = Party(name="Peer Org", slug="peer-org")
        person = Person(full_name="Jane Internal", company="Nodus Corp", email="jane@corp.example")
        session.add(party)
        session.add(person)
        session.flush()
        session.add(
            Alias(
                topic_id=tech.topic_id,
                party_id=party.id,
                alias_name="Peer Name For Graphs",
                alias_name_normalised=normalize_alias("Peer Name For Graphs"),
            )
        )
        session.add(TopicPersonLink(topic_id=tech.topic_id, person_id=person.id, link_role="Owner"))
        session.commit()

        resp = client.post(EXPORT, json={"include": ALL_GROUPS})
        assert resp.status_code == 200, resp.text
        assert [t["slug"] for t in resp.json()["technologies"]] == ["graph-databases"]
        for leaked in (
            "SECRET",
            "Jane Internal",
            "jane@corp.example",
            "Peer Name For Graphs",
            "Hidden Tech",
            "Shelved Tech",
            "Adopted Tech",
            "default_admin",
            "notes",
        ):
            assert leaked not in resp.text

    def test_non_web_links_are_dropped(self, client: TestClient, session: Session) -> None:
        _seed_technology(
            session,
            "Graph Databases",
            "graph-databases",
            links=[
                "https://example.org/plain",
                {"url": "javascript:alert(1)", "description": "x"},
                {"url": "file:///etc/passwd"},
                {"url": "HTTP://example.org/upper"},
            ],
        )
        [shared] = client.post(EXPORT).json()["technologies"]
        assert [link["url"] for link in shared["publication_links"]] == [
            "https://example.org/plain",
            "HTTP://example.org/upper",
        ]

    def test_source_defaults_to_settings_and_can_be_overridden(
        self, client: TestClient, session: Session
    ) -> None:
        session.add(Setting(key="org.name", value="Nodus Corp"))
        session.add(Setting(key="org.url", value="intranet.local/radar"))
        session.commit()
        assert client.post(EXPORT).json()["source"] == {"name": "Nodus Corp", "url": None}
        body = client.post(EXPORT, json={"source": {"name": "", "url": None}}).json()
        assert body["source"] == {"name": "", "url": None}
        bad = client.post(EXPORT, json={"source": {"name": "x", "url": "ftp://x"}})
        assert bad.status_code == 422


class TestExportSelection:
    def test_slugs_limit_the_export_and_report_what_is_left_out(
        self, client: TestClient, session: Session
    ) -> None:
        _seed_technology(session, "Graph Databases", "graph-databases")
        _seed_technology(session, "Edge AI", "edge-ai")
        _seed_technology(session, "Hidden Tech", "hidden-tech", private=True)
        _seed_technology(session, "Shelved Tech", "shelved-tech", status=RegistryStatus.Backlog)
        slugs = ["edge-ai", "hidden-tech", "shelved-tech", "nope", "edge-ai"]

        preview = client.post(EXPORT, json={"slugs": slugs}, params={"dry_run": "true"}).json()
        assert "technologies" not in preview
        assert preview["requested"] == 4
        assert preview["included"] == 1
        assert {e["slug"]: e["reason"] for e in preview["excluded"]} == {
            "hidden-tech": "private",
            "shelved-tech": "not_on_radar",
            "nope": "not_found",
        }
        assert preview["estimated_bytes"] > 0

        body = client.post(EXPORT, json={"slugs": slugs}).json()
        assert [t["slug"] for t in body["technologies"]] == ["edge-ai"]

    def test_whole_radar_preview_counts_private_technologies(
        self, client: TestClient, session: Session
    ) -> None:
        _seed_technology(session, "Graph Databases", "graph-databases")
        _seed_technology(session, "Hidden Tech", "hidden-tech", private=True)
        _seed_technology(session, "Shelved Tech", "shelved-tech", status=RegistryStatus.Backlog)
        preview = client.post(EXPORT, params={"dry_run": "true"}).json()
        assert preview["requested"] == 2
        assert preview["included"] == 1
        assert [e["reason"] for e in preview["excluded"]] == ["private"]
        assert preview["internal_groups"] == ["key_players"]
        assert preview["unavailable_groups"] == []

    def test_group_hidden_from_public_readers_is_off_by_default(
        self, client: TestClient, session: Session
    ) -> None:
        _seed_technology(session, "Graph Databases", "graph-databases")
        session.add(
            Setting(
                key=VISIBILITY_SETTING_KEY,
                value=json.dumps({"aliases": ["reader", "writer", "admin"]}),
            )
        )
        session.commit()

        preview = client.post(EXPORT, params={"dry_run": "true"}).json()
        assert "aliases" in preview["internal_groups"]
        assert "aliases" not in preview["content"]
        asked = client.post(EXPORT, json={"include": ["aliases"]}).json()
        assert asked["content"] == ["aliases"]

    def test_writer_cannot_export_a_group_hidden_from_writers(
        self,
        anon_client: TestClient,
        session: Session,
        make_user: Callable[..., tuple[User, str]],
        auth_header: Callable[[str], dict[str, str]],
    ) -> None:
        _seed_technology(session, "Graph Databases", "graph-databases")
        session.add(
            Setting(
                key=VISIBILITY_SETTING_KEY,
                value=json.dumps({"factsheet.key_players": ["admin"]}),
            )
        )
        session.commit()
        _, token = make_user(role=UserRole.Writer)
        body = anon_client.post(
            EXPORT, json={"include": ["key_players", "description"]}, headers=auth_header(token)
        ).json()
        assert body["content"] == ["description"]
        assert body["technologies"][0]["key_players"] is None

    def test_reader_cannot_export(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        auth_header: Callable[[str], dict[str, str]],
    ) -> None:
        _, token = make_user(role=UserRole.Reader)
        assert anon_client.post(EXPORT, headers=auth_header(token)).status_code == 403
        assert anon_client.post(EXPORT).status_code in (401, 403)


class TestImportPlacement:
    def test_new_technology_is_placed_with_everything_taken(
        self, client: TestClient, session: Session
    ) -> None:
        image = {"content_type": "image/png", "alt_text": "Alt", "data_base64": _png_base64()}
        share = _share(
            [_shared("Graph Databases", "foreign-slug", aliases=["Graph DB"], hero_image=image)]
        )

        report = _import(client, share)
        assert report["dry_run"] is False
        assert report["created"] == 1
        assert report["to_radar"] == 1
        [row] = report["rows"]
        assert row["status"] == "new"
        assert row["outcome"] == "radar"
        assert row["local_segment"] == "Data & AI"
        assert row["image"] == "ok"
        assert row["result"] == "created"
        assert report["warnings"] == [
            "No cycle exists here yet. The radar stays empty until a cycle is created."
        ]

        topic = session.exec(select(Topic)).one()
        assert topic.slug == "graph-databases"
        tech = session.exec(select(Technology).where(Technology.topic_id == topic.id)).one()
        segment = session.get(Segment, tech.current_segment_id)
        assert tech.registry_status == "On Radar"
        assert tech.current_ring == "Explore"
        assert segment is not None and segment.slug == "data-ai"
        assert tech.last_assessed_at is None
        assert tech.hero_image_id is not None
        assert session.get(MediaAsset, tech.hero_image_id) is not None

        factsheet = session.get(Factsheet, tech.current_factsheet_id)
        assert factsheet is not None
        assert factsheet.description == "Graph Databases description"
        assert factsheet.key_players == "Vendor A"
        assert factsheet.last_updated == date(2026, 11, 1)
        assert factsheet.recommended_next_steps == ""
        assessment = session.exec(
            select(Assessment).where(Assessment.factsheet_id == factsheet.id)
        ).one()
        assert assessment.strategic_relevance == "Medium"
        assert assessment.trl == 4
        assert assessment.time_to_mainstream == "2-5 yr"

        aliases = session.exec(select(Alias).where(Alias.topic_id == topic.id)).all()
        assert {a.alias_name for a in aliases} == {"Graph Databases", "Graph DB"}
        events = session.exec(
            select(MovementEvent).where(MovementEvent.technology_id == tech.id)
        ).all()
        assert {e.event_type for e in events} == {"Added", "FactsheetEdited"}
        admin = session.exec(select(User).where(User.username == "default_admin")).one()
        assert {e.author_id for e in events} == {admin.id}
        assert all("Acme" in e.rationale for e in events)

        session.add(Cycle(name="2026-H2", start_date=date(2026, 7, 1)))
        session.commit()
        [entry] = client.get("/api/radar/current").json()["entries"]
        assert entry["slug"] == "graph-databases"
        assert entry["ring"] == "Explore"
        assert entry["hero_image_url"] is not None

    def test_take_limits_what_is_stored(self, client: TestClient, session: Session) -> None:
        image = {"content_type": "image/png", "data_base64": _png_base64()}
        share = _share([_shared("Edge AI", "edge-ai", aliases=["Edge ML"], hero_image=image)])
        report = _import(client, share, take=["description", "placement", "maturity"])
        [row] = report["rows"]
        assert row["outcome"] == "radar"
        assert row["image"] == "none"

        tech = session.exec(select(Technology)).one()
        factsheet = session.get(Factsheet, tech.current_factsheet_id)
        assert factsheet is not None
        assert tech.hero_image_id is None
        assert factsheet.key_players == ""
        assert json.loads(factsheet.publication_links) == []
        assessment = session.exec(select(Assessment)).one()
        assert assessment.trl == 4
        assert assessment.strategic_relevance is None
        assert [a.alias_name for a in session.exec(select(Alias)).all()] == ["Edge AI"]

    def test_no_assessment_row_without_maturity_or_scores(
        self, client: TestClient, session: Session
    ) -> None:
        _import(client, _share([_shared("Edge AI", "edge-ai")]), take=["description"])
        assert session.exec(select(Assessment)).all() == []
        assert session.exec(select(Technology)).one().registry_status == "Backlog"

    def test_backlog_placement_mode(self, client: TestClient, session: Session) -> None:
        report = _import(client, _share([_shared("Edge AI", "edge-ai")]), placement="backlog")
        assert report["to_radar"] == 0
        assert report["to_backlog"] == 1
        assert report["warnings"] == []
        tech = session.exec(select(Technology)).one()
        assert tech.registry_status == "Backlog"
        assert tech.current_ring is None
        assert tech.current_segment_id is None

    def test_unknown_segment_goes_to_backlog_unless_created_or_mapped(
        self, client: TestClient, session: Session
    ) -> None:
        segments = [{"name": "Energy", "slug": "energy", "theme_key": "green"}]
        share = _share(
            [
                _shared("Solid State Batteries", "ssb", segment_slug="energy"),
                _shared("Flow Batteries", "flow", segment_slug="energy"),
            ],
            segments=segments,
        )

        default = _import(client, share, dry_run=True)
        assert default["to_backlog"] == 2
        assert default["segments"] == [
            {
                "slug": "energy",
                "name": "Energy",
                "status": "missing",
                "action": "backlog",
                "local_slug": None,
                "local_name": None,
                "technology_count": 0,
            }
        ]
        assert "does not exist here" in default["rows"][0]["reason"]

        mapped = _import(
            client,
            share,
            dry_run=True,
            segments={"energy": {"action": "map", "to": "platforms"}},
        )
        assert mapped["to_radar"] == 2
        assert mapped["segments"][0]["local_slug"] == "platforms"
        assert mapped["rows"][0]["local_segment"] == "Platforms"
        assert session.exec(select(Topic)).all() == []

        created = _import(client, share, segments={"energy": {"action": "create"}})
        assert created["created"] == 2
        assert created["segments"][0]["action"] == "create"
        assert created["segments"][0]["local_slug"] == "energy"
        segment = session.exec(select(Segment).where(Segment.slug == "energy")).one()
        assert segment.theme_key == "green"
        assert segment.display_order == 4
        placed = session.exec(
            select(Technology).where(Technology.current_segment_id == segment.id)
        ).all()
        assert len(placed) == 2

    def test_segment_is_not_created_when_nothing_uses_it(
        self, client: TestClient, session: Session
    ) -> None:
        share = _share(
            [_shared("Flow Batteries", "flow", segment_slug="energy")],
            segments=[{"name": "Energy", "slug": "energy"}],
        )
        _import(client, share, slugs=[], segments={"energy": {"action": "create"}})
        assert session.exec(select(Segment).where(Segment.slug == "energy")).first() is None

    def test_segment_matches_by_name_and_inactive_goes_to_backlog(
        self, client: TestClient, session: Session
    ) -> None:
        inactive = session.exec(select(Segment).where(Segment.slug == "platforms")).one()
        inactive.is_active = False
        session.add(inactive)
        session.commit()
        share = _share(
            [
                _shared("By Name", "by-name", segment_slug="eng"),
                _shared("Inactive", "inactive", segment_slug="platforms"),
                _shared("No Ring", "no-ring", ring=None),
                _shared("Undescribed", "undescribed", segment_slug="ghost"),
            ],
            segments=[
                {"name": "engineering", "slug": "eng"},
                {"name": "Platforms", "slug": "platforms"},
                {"name": "Data & AI", "slug": "data-ai"},
            ],
        )
        report = _import(client, share, dry_run=True)
        rows = _rows(report)
        assert rows["by-name"]["outcome"] == "radar"
        assert rows["by-name"]["local_segment"] == "Engineering"
        assert rows["inactive"]["outcome"] == "backlog"
        assert "inactive here" in rows["inactive"]["reason"]
        assert rows["no-ring"]["outcome"] == "backlog"
        assert rows["undescribed"]["outcome"] == "backlog"
        statuses = {s["slug"]: s["status"] for s in report["segments"]}
        assert statuses == {"eng": "matched", "platforms": "inactive", "data-ai": "matched"}

        create_inactive = _import(
            client, share, dry_run=True, segments={"platforms": {"action": "create"}}
        )
        assert _rows(create_inactive)["inactive"]["outcome"] == "backlog"

    def test_bad_segment_mapping_is_rejected(self, client: TestClient, session: Session) -> None:
        inactive = session.exec(select(Segment).where(Segment.slug == "platforms")).one()
        inactive.is_active = False
        session.add(inactive)
        session.commit()
        share = _share([_shared("Edge AI", "edge-ai")])
        for target in ("nope", "platforms"):
            resp = client.post(
                IMPORT,
                json={
                    "share": share,
                    "options": {"segments": {"data-ai": {"action": "map", "to": target}}},
                },
            )
            assert resp.status_code == 400, resp.text


class TestImportSelectionAndMatching:
    def test_only_selected_technologies_are_created(
        self, client: TestClient, session: Session
    ) -> None:
        share = _share([_shared("Edge AI", "edge-ai"), _shared("Flow Batteries", "flow")])
        report = _import(client, share, slugs=["flow"])
        rows = _rows(report)
        assert rows["edge-ai"]["status"] == "not_selected"
        assert rows["edge-ai"]["result"] == "skipped"
        assert rows["flow"]["result"] == "created"
        assert report["selected"] == 1
        assert [t.canonical_name for t in session.exec(select(Topic)).all()] == ["Flow Batteries"]

    def test_existing_technology_is_recognised_and_never_changed(
        self, client: TestClient, session: Session
    ) -> None:
        tech = _seed_technology(session, "Graph Databases", "graph-databases")
        share = _share(
            [
                _shared("Graph databases!", "other-slug", ring="Invest"),
                _shared("Something Else", "something-else", aliases=["Graph Databases"]),
                _shared("Unrelated Name", "graph-databases"),
            ]
        )
        report = _import(client, share)
        assert report["created"] == 0
        assert report["existing"] == 2
        rows = _rows(report)
        assert rows["other-slug"]["status"] == "exists"
        assert rows["other-slug"]["match"] == {
            "slug": "graph-databases",
            "canonical_name": "Graph Databases",
            "matched_on": "name",
        }
        assert rows["something-else"]["status"] == "duplicate_in_file"
        assert rows["graph-databases"]["match"]["matched_on"] == "slug"
        session.refresh(tech)
        assert tech.current_ring == "Pilot"
        assert len(session.exec(select(Topic)).all()) == 1

    def test_alias_match_is_reported(self, client: TestClient, session: Session) -> None:
        _seed_technology(session, "Graph Databases", "graph-databases")
        share = _share([_shared("Graph Stores", "graph-stores", aliases=["graph databases"])])
        [row] = _import(client, share, dry_run=True)["rows"]
        assert row["status"] == "exists"
        assert row["match"]["matched_on"] == "alias"

    def test_a_name_equal_to_another_rows_slug_is_not_a_duplicate(
        self, client: TestClient, session: Session
    ) -> None:
        share = _share([_shared("Artificial Intelligence", "ai"), _shared("AI", "ai-short")])
        report = _import(client, share)
        assert report["created"] == 2
        assert {t.slug for t in session.exec(select(Topic)).all()} == {
            "artificial-intelligence",
            "ai",
        }

    def test_duplicate_within_file_is_created_once(
        self, client: TestClient, session: Session
    ) -> None:
        share = _share(
            [
                _shared("Edge AI", "edge-ai"),
                _shared("Edge AI", "edge-ai"),
                _shared("Edge Intelligence", "edge-int", aliases=["edge ai"]),
            ]
        )
        for dry_run in (True, False):
            report = _import(client, share, dry_run=dry_run)
            assert report["selected"] == 1
            assert [r["status"] for r in report["rows"]] == [
                "new",
                "duplicate_in_file",
                "duplicate_in_file",
            ]
        assert len(session.exec(select(Topic)).all()) == 1

    def test_reimport_is_a_no_op(self, client: TestClient, session: Session) -> None:
        share = _share([_shared("Edge AI", "edge-ai"), _shared("Flow Batteries", "flow")])
        assert _import(client, share)["created"] == 2
        again = _import(client, share)
        assert again["created"] == 0
        assert again["existing"] == 2
        assert len(session.exec(select(Technology)).all()) == 2

    def test_dry_run_matches_the_real_run_and_writes_nothing(
        self, client: TestClient, session: Session
    ) -> None:
        image = {"content_type": "image/png", "data_base64": _png_base64()}
        share = _share(
            [
                _shared("Edge AI", "edge-ai", hero_image=image),
                _shared("Flow Batteries", "flow", segment_slug="energy"),
            ],
            segments=[
                {"name": "Data & AI", "slug": "data-ai"},
                {"name": "Energy", "slug": "energy"},
            ],
        )
        options = {"segments": {"energy": {"action": "create"}}}
        preview = _import(client, share, dry_run=True, **options)
        assert preview["dry_run"] is True
        assert session.exec(select(Topic)).all() == []
        assert session.exec(select(MediaAsset)).all() == []
        assert session.exec(select(Segment).where(Segment.slug == "energy")).first() is None

        real = _import(client, share, **options)
        for key in ("selected", "to_radar", "to_backlog", "existing", "warnings"):
            assert preview[key] == real[key]
        for before, after in zip(preview["rows"], real["rows"], strict=True):
            for key in ("status", "outcome", "ring", "local_segment", "image"):
                assert before[key] == after[key]


class TestImportHostileInput:
    def test_unreadable_images_are_reported_and_left_out(
        self, client: TestClient, session: Session, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        garbage = {"content_type": "image/png", "data_base64": base64.b64encode(b"nope").decode()}
        not_base64 = {"content_type": "image/png", "data_base64": "@@@not base64@@@"}
        bomb = {"content_type": "image/png", "data_base64": _png_base64()}
        share = _share(
            [
                _shared("Garbage", "garbage", hero_image=garbage),
                _shared("Not Base64", "not-base64", hero_image=not_base64),
                _shared("Bomb", "bomb", hero_image=bomb),
            ]
        )
        monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 100)

        for dry_run in (True, False):
            report = _import(client, share, dry_run=dry_run)
            assert [r["image"] for r in report["rows"]] == ["unreadable"] * 3
            assert "3 images could not be read and will be left out." in report["warnings"]
        assert report["created"] == 3
        assert all(t.hero_image_id is None for t in session.exec(select(Technology)).all())
        assert session.exec(select(MediaAsset)).all() == []

    def test_one_failing_technology_does_not_stop_the_others(
        self, client: TestClient, session: Session, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        image = {"content_type": "image/png", "data_base64": _png_base64()}
        share = _share(
            [
                _shared("First", "first"),
                _shared("Broken", "broken", hero_image=image),
                _shared("Last", "last"),
            ]
        )
        original = technology_share.record_event

        calls = {"n": 0}

        def explode(**kwargs: object) -> object:
            calls["n"] += 1
            if calls["n"] == 3:
                raise RuntimeError("boom")
            return original(**kwargs)  # type: ignore[arg-type]

        monkeypatch.setattr(technology_share, "record_event", explode)
        report = _import(client, share)
        rows = _rows(report)
        assert rows["first"]["result"] == "created"
        assert rows["broken"]["result"] == "failed"
        assert rows["broken"]["error"] == "This technology could not be saved."
        assert rows["last"]["result"] == "created"
        assert report["created"] == 2
        assert report["failed"] == 1
        assert {t.canonical_name for t in session.exec(select(Topic)).all()} == {"First", "Last"}
        assert session.exec(select(MediaAsset)).all() == []
        assert len(session.exec(select(Alias)).all()) == 2

    def test_local_slug_is_derived_from_the_name(
        self, client: TestClient, session: Session
    ) -> None:
        share = _share([_shared("Edge AI", "../../admin?x=<script>")])
        assert _import(client, share)["created"] == 1
        assert session.exec(select(Topic)).one().slug == "edge-ai"

    @pytest.mark.parametrize(
        "fields",
        [
            {"publication_links": [{"url": "javascript:alert(1)"}]},
            {"publication_links": [{"url": "/relative"}]},
            {"canonical_name": "x" * 201},
            {"description": "x" * 50_001},
            {"summary": "x" * 121},
            {"aliases": ["a"] * 51},
            {"maturity": {"trl": 12}},
            {"ring": "Adopt"},
            {"hero_image": {"content_type": "image/svg+xml", "data_base64": "AAAA"}},
        ],
    )
    def test_out_of_bounds_input_is_rejected(self, client: TestClient, fields: dict) -> None:
        share = _share([_shared("Edge AI", "edge-ai", **fields)])
        resp = client.post(IMPORT, json={"share": share})
        assert resp.status_code == 422, resp.text

    def test_format_and_version_gate(self, client: TestClient) -> None:
        def status(**overrides: str) -> int:
            return client.post(IMPORT, json={"share": _share([], **overrides)}).status_code

        assert status(format="nodus-full") == 400
        assert status(version="2.0") == 400
        assert status(version="0.9") == 400
        newer = _share([_shared("Edge AI", "edge-ai", future_field={"x": 1})], version="1.4")
        report = _import(client, newer, dry_run=True)
        assert report["selected"] == 1
        assert "format version 1.4" in report["warnings"][0]

    def test_writer_cannot_import(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[User, str]],
        auth_header: Callable[[str], dict[str, str]],
    ) -> None:
        _, token = make_user(role=UserRole.Writer)
        resp = anon_client.post(IMPORT, json={"share": _share([])}, headers=auth_header(token))
        assert resp.status_code == 403


class TestImportEnvelopeLimits:
    def _post(self, client: TestClient, share: dict) -> Response:
        return client.post(IMPORT, json={"share": share, "options": {}})

    def _with_image(self, index: int) -> dict:
        image = {"content_type": "image/png", "data_base64": _png_base64()}
        return _shared(f"Tech {index}", f"tech-{index}", hero_image=image)

    def test_too_many_images_is_422(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(share_schema, "MAX_IMAGES", 2)
        resp = self._post(client, _share([self._with_image(i) for i in range(3)]))
        assert resp.status_code == 422
        assert "3 images" in resp.text

    def test_total_image_bytes_is_capped(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        one_image = len(_png_bytes())
        monkeypatch.setattr(share_schema, "MAX_TOTAL_IMAGE_BYTES", one_image * 2 - 8)
        resp = self._post(client, _share([self._with_image(i) for i in range(2)]))
        assert resp.status_code == 422
        assert "images total" in resp.text

    def test_images_within_the_limits_are_accepted(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(share_schema, "MAX_IMAGES", 2)
        monkeypatch.setattr(share_schema, "MAX_TOTAL_IMAGE_BYTES", len(_png_bytes()) * 2 + 8)
        resp = self._post(client, _share([self._with_image(i) for i in range(2)]))
        assert resp.status_code == 200, resp.text
        assert resp.json()["created"] == 2

    def test_too_many_technologies_is_422(self, client: TestClient) -> None:
        technologies = [{"canonical_name": f"T{i}", "slug": f"t{i}"} for i in range(2001)]
        resp = self._post(client, _share(technologies))
        assert resp.status_code == 422

    def test_image_limits_are_set_for_the_default_envelope(self) -> None:
        assert share_schema.MAX_IMAGES == 500
        assert share_schema.MAX_TOTAL_IMAGE_BYTES == 100 * 1024 * 1024

    def test_disguised_image_format_is_reported_unreadable(self, client: TestClient) -> None:
        buffer = io.BytesIO()
        Image.new("RGB", (8, 8)).save(buffer, format="TIFF")
        tiff = {
            "content_type": "image/png",
            "data_base64": base64.b64encode(buffer.getvalue()).decode(),
        }
        report = _import(client, _share([_shared("Tiff", "tiff", hero_image=tiff)]), dry_run=True)
        assert report["rows"][0]["image"] == "unreadable"

    def test_export_refuses_a_selection_over_the_image_limit(
        self, client: TestClient, session: Session, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(share_schema, "MAX_IMAGES", 1)
        for i in range(2):
            _seed_technology(session, f"Graph {i}", f"graph-{i}", with_image=True)
        resp = client.post(EXPORT, json={"include": ["images"]})
        assert resp.status_code == 422
        assert "Select fewer" in resp.json()["detail"]


class TestRoundTrip:
    def test_export_imports_into_an_emptied_instance(
        self, client: TestClient, session: Session
    ) -> None:
        _seed_technology(session, "Graph Databases", "graph-databases", with_image=True)
        exported = client.post(EXPORT, json={"include": ALL_GROUPS}).json()

        for tech in session.exec(select(Technology)).all():
            tech.current_factsheet_id = None
            tech.hero_image_id = None
            session.add(tech)
        session.commit()
        for model in (MovementEvent, Assessment, Factsheet, Alias, Technology, Topic, MediaAsset):
            for row in session.exec(select(model)).all():
                session.delete(row)
            session.commit()

        report = _import(client, exported)
        assert report["created"] == 1
        assert report["rows"][0]["image"] == "ok"
        again = client.post(EXPORT, json={"include": ALL_GROUPS}).json()
        for key in ("canonical_name", "slug", "summary", "description", "ring", "segment_slug"):
            assert again["technologies"][0][key] == exported["technologies"][0][key]
        for key in ("maturity", "scores", "key_players", "publication_links"):
            assert again["technologies"][0][key] == exported["technologies"][0][key]
