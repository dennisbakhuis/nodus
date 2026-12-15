"""Only http(s) URLs are accepted for publication links and peer-reference URLs."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.schemas.factsheet import FactsheetCreate, FactsheetRead
from app.schemas.http_url import require_http_url
from app.schemas.peer_reference import PeerReferenceUrlCreate

BAD_URLS = [
    "javascript:alert(1)",
    "JaVaScript:alert(1)",
    "data:text/html,<script>1</script>",
    "ftp://example.com/file",
    "//example.com/x",
    "example.com",
    "http://",
    "https://exa mple.com",
    "",
]


@pytest.mark.parametrize("url", BAD_URLS)
def test_require_http_url_rejects(url: str) -> None:
    with pytest.raises(ValueError):
        require_http_url(url)


def test_require_http_url_accepts_and_strips() -> None:
    assert require_http_url("  https://example.com/a?b=1 ") == "https://example.com/a?b=1"
    assert require_http_url("HTTP://example.com") == "HTTP://example.com"


@pytest.mark.parametrize("url", BAD_URLS)
def test_factsheet_create_rejects_non_http_links(url: str) -> None:
    with pytest.raises(ValidationError):
        FactsheetCreate(publication_links=[{"url": url}])
    with pytest.raises(ValidationError):
        FactsheetCreate(publication_links=[url])


def test_factsheet_create_accepts_http_links() -> None:
    payload = FactsheetCreate(
        publication_links=["https://example.com/a", {"url": "http://x.example"}]
    )
    assert [link.url for link in payload.publication_links] == [
        "https://example.com/a",
        "http://x.example",
    ]


def test_factsheet_read_still_returns_stored_legacy_values() -> None:
    read = FactsheetRead.model_validate(
        {
            "id": "00000000-0000-0000-0000-000000000001",
            "technology_id": "00000000-0000-0000-0000-000000000002",
            "version": 1,
            "summary": "",
            "description": "",
            "key_players": "",
            "tax_credit_candidate": "no",
            "recommended_next_steps": "",
            "current_challenges": "",
            "publication_links": '["javascript:alert(1)"]',
            "strategic_innovation_field_id": None,
            "last_updated": "2026-01-01",
            "created_at": "2026-01-01T00:00:00",
        }
    )
    assert read.publication_links[0].url == "javascript:alert(1)"


@pytest.mark.parametrize("url", BAD_URLS)
def test_peer_reference_url_rejects_non_http(url: str) -> None:
    with pytest.raises(ValidationError):
        PeerReferenceUrlCreate(url=url)


def test_peer_reference_url_accepts_https() -> None:
    assert PeerReferenceUrlCreate(url="https://example.com/p").url == "https://example.com/p"
