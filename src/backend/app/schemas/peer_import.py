"""Schemas for the peer-reference import endpoint.

The payload mirrors what the frontend's `dataExport/jsonPeerRef.ts` serializer
emits, so a JSON exported from one Nodus instance can be POSTed back into
another to land as peer references.
"""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.technology_share import is_web_url

MAX_TOPICS = 5000
MAX_URLS_PER_TOPIC = 50
MAX_NAME = 200
MAX_LABEL = 200
MAX_URL = 2000
MAX_SUMMARY = 5000
MAX_TOTAL_CHARS = 5_000_000


def _web_url_or_none(value: str | None) -> str | None:
    """Return the stripped URL, None when blank, and refuse non-http(s) schemes."""
    if value is None or not value.strip():
        return None
    if not is_web_url(value):
        raise ValueError("url must start with http:// or https://")
    return value.strip()


class PeerImportUrl(BaseModel):
    """A URL belonging to one topic-level peer reference in the import payload."""

    url: str = Field(min_length=1, max_length=MAX_URL)
    label: str | None = Field(default=None, max_length=MAX_LABEL)
    display_order: int = Field(default=0, ge=0, le=10_000)

    @field_validator("url")
    @classmethod
    def _web_url_only(cls, value: str) -> str:
        checked = _web_url_or_none(value)
        if checked is None:
            raise ValueError("url must start with http:// or https://")
        return checked


class PeerImportTopic(BaseModel):
    """One topic's peer-reference contribution from the exporting org."""

    canonical_name: str = Field(min_length=1, max_length=MAX_NAME)
    slug: str = Field(min_length=1, max_length=MAX_NAME)
    peer_title: str = Field(min_length=1, max_length=MAX_NAME)
    peer_ring_label: str | None = Field(default=None, max_length=MAX_LABEL)
    peer_segment_label: str | None = Field(default=None, max_length=MAX_LABEL)
    peer_time_to_mainstream_label: str | None = Field(default=None, max_length=MAX_LABEL)
    summary: str | None = Field(default=None, max_length=MAX_SUMMARY)
    urls: list[PeerImportUrl] = Field(default=[], max_length=MAX_URLS_PER_TOPIC)


class PeerImportSource(BaseModel):
    """Identity of the exporting organisation, used to resolve Party + Source rows."""

    party_name: str = Field(min_length=1, max_length=MAX_NAME)
    party_slug: str | None = Field(default=None, max_length=MAX_NAME)
    party_url: str | None = Field(default=None, max_length=MAX_URL)
    source_name: str = Field(min_length=1, max_length=MAX_NAME)
    source_url: str | None = Field(default=None, max_length=MAX_URL)

    @field_validator("party_url", "source_url")
    @classmethod
    def _web_url_only(cls, value: str | None) -> str | None:
        return _web_url_or_none(value)


class PeerImportPayload(BaseModel):
    """Full peer-reference import payload."""

    version: str = Field(max_length=20)
    format: str = Field(max_length=50)
    exported_at: datetime | None = None
    source: PeerImportSource
    topics: list[PeerImportTopic] = Field(max_length=MAX_TOPICS)

    @model_validator(mode="after")
    def _total_size_within_limit(self) -> PeerImportPayload:
        total = sum(
            len(topic.canonical_name)
            + len(topic.slug)
            + len(topic.peer_title)
            + len(topic.summary or "")
            + sum(len(u.url) + len(u.label or "") for u in topic.urls)
            for topic in self.topics
        )
        if total > MAX_TOTAL_CHARS:
            raise ValueError(
                f"payload text exceeds {MAX_TOTAL_CHARS:,} characters in total; "
                "split the file into smaller imports"
            )
        return self


class UnmatchedTopic(BaseModel):
    """A topic from the payload that did not match any local Topic row."""

    canonical_name: str
    slug: str


class ImportSummary(BaseModel):
    """Outcome of an import or dry-run."""

    dry_run: bool
    party_resolved: str
    party_created: bool
    source_resolved: str
    source_created: bool
    topics_in_payload: int
    topics_matched: int
    topics_unmatched: list[UnmatchedTopic]
    peer_references_created: int
    peer_references_updated: int
    urls_added: int
    urls_skipped: int
