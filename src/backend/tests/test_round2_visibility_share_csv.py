"""Round 2 fixes: peer-reference visibility, share image pixel budget, CSV line breaks."""

from __future__ import annotations

import base64
import io
import json
from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlmodel import Session, select

from app.models.party import Party
from app.models.peer_reference import PeerReference
from app.models.segment import Segment
from app.models.setting import Setting
from app.models.technology import RegistryStatus, Ring, Technology
from app.models.topic import Topic
from app.models.user import User, UserRole
from app.services import technology_share
from app.services.csv_safety import csv_text, neutralise_cell
from app.services.visibility import VISIBILITY_SETTING_KEY

IMPORT = "/api/manage/import/technologies"


def _hide_peer_references(session: Session, roles: list[str]) -> None:
    session.add(Setting(key=VISIBILITY_SETTING_KEY, value=json.dumps({"peer_references": roles})))
    session.commit()


@pytest.fixture(name="peer_topic")
def peer_topic_fixture(session: Session) -> tuple[Topic, Party]:
    segment = session.exec(select(Segment)).first()
    assert segment is not None
    topic = Topic(canonical_name="Peer Topic", slug="peer-topic")
    session.add(topic)
    session.flush()
    session.add(
        Technology(
            topic_id=topic.id,
            registry_status=str(RegistryStatus.OnRadar),
            current_ring=str(Ring.Pilot),
            current_segment_id=segment.id,
        )
    )
    party = Party(name="Peer Org", slug="peer-org")
    session.add(party)
    session.flush()
    session.add(
        PeerReference(
            topic_id=topic.id,
            party_id=party.id,
            peer_title="Same tech elsewhere",
            peer_ring_label="Adopt",
            summary="Peer summary",
        )
    )
    session.commit()
    return topic, party


class TestPeerReferenceVisibility:
    def test_visible_caller_filters_and_counts(
        self, anon_client: TestClient, peer_topic: tuple[Topic, Party]
    ) -> None:
        topic, party = peer_topic
        listed = anon_client.get("/api/topics", params={"has_party": str(party.id)})
        assert [t["slug"] for t in listed.json()] == [topic.slug]
        detail = anon_client.get(f"/api/topics/{topic.slug}").json()
        assert detail["peer_reference_count"] == 1
        assert len(detail["peer_references"]) == 1

    def test_hidden_role_cannot_use_has_party_or_see_the_count(
        self, anon_client: TestClient, session: Session, peer_topic: tuple[Topic, Party]
    ) -> None:
        topic, party = peer_topic
        _hide_peer_references(session, ["reader", "writer", "admin"])
        other = Party(name="Other Org", slug="other-org")
        session.add(other)
        session.commit()

        with_party = anon_client.get("/api/topics", params={"has_party": str(party.id)})
        without_party_ref = anon_client.get("/api/topics", params={"has_party": str(other.id)})
        unfiltered = anon_client.get("/api/topics")
        assert [t["slug"] for t in with_party.json()] == [t["slug"] for t in unfiltered.json()]
        assert [t["slug"] for t in without_party_ref.json()] == [
            t["slug"] for t in unfiltered.json()
        ]

        detail = anon_client.get(f"/api/topics/{topic.slug}").json()
        assert detail["peer_reference_count"] == 0
        assert "peer_references" not in detail

    def test_admin_keeps_filter_and_count(
        self, client: TestClient, session: Session, peer_topic: tuple[Topic, Party]
    ) -> None:
        topic, party = peer_topic
        _hide_peer_references(session, ["reader"])
        other = Party(name="Other Org", slug="other-org")
        session.add(other)
        session.commit()

        assert client.get("/api/topics", params={"has_party": str(other.id)}).json() == []
        detail = client.get(f"/api/topics/{topic.slug}").json()
        assert detail["peer_reference_count"] == 1

    def test_internal_role_still_allowed_by_setting_keeps_count(
        self,
        anon_client: TestClient,
        session: Session,
        make_user: Callable[..., tuple[User, str]],
        auth_header: Callable[[str], dict[str, str]],
        peer_topic: tuple[Topic, Party],
    ) -> None:
        topic, _ = peer_topic
        _hide_peer_references(session, ["reader", "writer", "admin"])
        _, token = make_user(role=UserRole.Reader, username="round2_reader")
        detail = anon_client.get(f"/api/topics/{topic.slug}", headers=auth_header(token)).json()
        assert detail["peer_reference_count"] == 1


def _png_base64(size: tuple[int, int] = (64, 64)) -> str:
    buffer = io.BytesIO()
    Image.new("RGB", size, (10, 120, 200)).save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode()


def _share(count: int, size: tuple[int, int] = (64, 64)) -> dict:
    image = {"content_type": "image/png", "data_base64": _png_base64(size)}
    return {
        "version": "1.0",
        "format": "nodus-technology-share",
        "source": {"name": "Acme", "url": "https://acme.example"},
        "content": ["images"],
        "segments": [],
        "technologies": [
            {
                "canonical_name": f"Share Tech {index}",
                "slug": f"share-tech-{index}",
                "summary": "summary",
                "hero_image": image,
            }
            for index in range(count)
        ],
    }


class TestShareImagePixelBudget:
    def test_images_over_the_total_pixel_budget_are_refused_with_422(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(technology_share, "MAX_TOTAL_IMAGE_PIXELS", 64 * 64 * 2 + 1)
        for dry_run in ("true", "false"):
            resp = client.post(
                IMPORT,
                json={"share": _share(3), "options": {}},
                params={"dry_run": dry_run},
            )
            assert resp.status_code == 422, resp.text
            assert "pixels in total" in resp.json()["detail"]

    def test_images_within_the_budget_are_accepted(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(technology_share, "MAX_TOTAL_IMAGE_PIXELS", 64 * 64 * 3)
        resp = client.post(IMPORT, json={"share": _share(3), "options": {}})
        assert resp.status_code == 200, resp.text
        assert resp.json()["created"] == 3

    def test_size_is_checked_before_pixels_are_decoded(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        decoded: list[int] = []
        real = technology_share.to_rgb

        def counting(image: Image.Image) -> Image.Image:
            decoded.append(1)
            return real(image)

        monkeypatch.setattr(technology_share, "to_rgb", counting)
        monkeypatch.setattr(technology_share, "MAX_TOTAL_IMAGE_PIXELS", 64 * 64)
        resp = client.post(
            IMPORT, json={"share": _share(2), "options": {}}, params={"dry_run": "true"}
        )
        assert resp.status_code == 422
        assert len(decoded) == 1

    @pytest.mark.parametrize("dry_run", ["true", "false"])
    def test_each_image_is_decoded_once(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch, dry_run: str
    ) -> None:
        decoded: list[int] = []
        real = technology_share.to_rgb

        def counting(image: Image.Image) -> Image.Image:
            decoded.append(1)
            return real(image)

        monkeypatch.setattr(technology_share, "to_rgb", counting)
        resp = client.post(
            IMPORT, json={"share": _share(2), "options": {}}, params={"dry_run": dry_run}
        )
        assert resp.status_code == 200, resp.text
        assert len(decoded) == 2

    def test_imported_image_is_stored_as_hero_asset(
        self, client: TestClient, session: Session
    ) -> None:
        resp = client.post(IMPORT, json={"share": _share(1), "options": {}})
        assert resp.status_code == 200, resp.text
        tech = session.exec(select(Technology)).one()
        assert tech.hero_image_id is not None


class TestCsvLineBreaks:
    @pytest.mark.parametrize("separator", ["\n", "\r", "\r\n"])
    def test_a_formula_after_a_line_break_is_guarded(self, separator: str) -> None:
        assert neutralise_cell(f"x{separator}=cmd") == f"x{separator}'=cmd"

    def test_every_line_is_guarded(self) -> None:
        assert neutralise_cell("x\n=a\n@b\n ok\n+c") == "x\n'=a\n'@b\n ok\n'+c"

    def test_line_breaks_and_semicolons_combine(self) -> None:
        assert neutralise_cell("x;y\n=a;-b") == "x;y\n'=a;'-b"

    def test_leading_carriage_return_is_still_guarded(self) -> None:
        assert neutralise_cell("\r=a") == "'\r'=a"

    def test_plain_multiline_text_is_unchanged(self) -> None:
        assert neutralise_cell("line one\nline two\r\nline three") == (
            "line one\nline two\r\nline three"
        )

    def test_csv_text_guards_lines_inside_a_quoted_field(self) -> None:
        document = csv_text(["summary"], [["x\n=cmd|' /C calc'!A0\nz"]])
        assert "\n'=cmd|' /C calc'!A0\nz" in document


def test_radar_current_hides_peer_reference_count_with_peer_references(
    session,
    anon_client,
    monkeypatch,  # type: ignore[no-untyped-def]
) -> None:
    from app.routers import radar

    entry = {"peer_reference_count": 3}
    monkeypatch.setattr(radar, "apply_field_visibility", lambda e, *a, **k: e)
    hidden = radar._apply_entry_visibility(
        dict(entry), session, None, {"peer_references": ["admin"]}
    )
    shown = radar._apply_entry_visibility(
        dict(entry), session, None, {"peer_references": ["public_reader"]}
    )
    assert hidden["peer_reference_count"] == 0
    assert shown["peer_reference_count"] == 3
