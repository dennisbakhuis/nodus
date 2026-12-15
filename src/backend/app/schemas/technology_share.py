"""Schemas for the technology share export and import endpoints.

A share carries what one Nodus instance is willing to hand to another: the
technologies on its radar, in content groups the exporter chooses. The schema
is an allow-list. It has no field for users, people, projects, decisions,
assessment notes, next steps, challenges, peer references or history, so none
of those can leave.
"""

from __future__ import annotations

import enum
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.assessment import (
    CollaborationPotential,
    ImpactPotential,
    ImplementationFeasibility,
    StrategicRelevance,
    TimeToMainstream,
)
from app.models.technology import Ring
from app.schemas.assessment import TRL_MAX, TRL_MIN
from app.services.media import ALLOWED_CONTENT_TYPES, MAX_BYTES

SHARE_FORMAT = "nodus-technology-share"
SHARE_VERSION = "1.0"
SHARE_MAJOR = "1"

MAX_TECHNOLOGIES = 2000
MAX_SEGMENTS = 200
MAX_NAME = 200
MAX_DESCRIPTION = 50_000
MAX_KEY_PLAYERS = 10_000
MAX_ALIASES = 50
MAX_LINKS = 50
MAX_URL = 2000
MAX_IMAGE_BASE64 = (MAX_BYTES // 3 + 1) * 4
MAX_IMAGES = 500
MAX_TOTAL_IMAGE_BYTES = 100 * 1024 * 1024

Name = Annotated[str, Field(min_length=1, max_length=MAX_NAME)]


class ContentGroup(enum.StrEnum):
    """A selectable block of technology content. Name, slug and summary always travel."""

    Description = "description"
    Links = "links"
    Aliases = "aliases"
    Placement = "placement"
    Maturity = "maturity"
    Images = "images"
    Scores = "scores"
    KeyPlayers = "key_players"


DEFAULT_EXPORT_GROUPS: tuple[ContentGroup, ...] = (
    ContentGroup.Description,
    ContentGroup.Links,
    ContentGroup.Aliases,
    ContentGroup.Placement,
    ContentGroup.Maturity,
    ContentGroup.Images,
)


def is_web_url(url: str) -> bool:
    """Whether ``url`` is an absolute http or https URL."""
    return url.strip().lower().startswith(("http://", "https://"))


class ShareSource(BaseModel):
    """Identity of the exporting organisation; both fields may be left empty."""

    name: str = Field(default="", max_length=MAX_NAME)
    url: str | None = Field(default=None, max_length=MAX_URL)

    @field_validator("url")
    @classmethod
    def _web_url_only(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        if not is_web_url(value):
            raise ValueError("source url must start with http:// or https://")
        return value.strip()


class ShareGenerator(BaseModel):
    """The software that wrote the file."""

    name: str = Field(default="nodus", max_length=50)
    version: str = Field(default="", max_length=50)


class ShareSegment(BaseModel):
    """A segment referenced by at least one shared technology."""

    name: str = Field(min_length=1, max_length=100)
    slug: str = Field(min_length=1, max_length=100)
    theme_key: str = Field(default="dark-blue", min_length=1, max_length=50)


class ShareLink(BaseModel):
    """A publication link. Only http and https URLs are accepted."""

    url: str = Field(min_length=1, max_length=MAX_URL)
    description: str | None = Field(default=None, max_length=1000)

    @field_validator("url")
    @classmethod
    def _web_url_only(cls, value: str) -> str:
        if not is_web_url(value):
            raise ValueError("link url must start with http:// or https://")
        return value.strip()


class ShareMaturity(BaseModel):
    """How mature the technology is, independent of who is asking."""

    trl: int | None = Field(default=None, ge=TRL_MIN, le=TRL_MAX)
    time_to_mainstream: TimeToMainstream | None = None


class ShareScores(BaseModel):
    """The exporter's own judgement of the technology, without the notes behind it."""

    strategic_relevance: StrategicRelevance | None = None
    impact_potential: ImpactPotential | None = None
    implementation_feasibility: ImplementationFeasibility | None = None
    collaboration_potential: CollaborationPotential | None = None


class ShareImage(BaseModel):
    """A hero image embedded as base64."""

    content_type: str
    alt_text: str | None = Field(default=None, max_length=500)
    data_base64: str = Field(min_length=1, max_length=MAX_IMAGE_BASE64)

    @field_validator("content_type")
    @classmethod
    def _allowed_type(cls, value: str) -> str:
        if value not in ALLOWED_CONTENT_TYPES:
            raise ValueError(f"image content type must be one of {sorted(ALLOWED_CONTENT_TYPES)}")
        return value


class ShareTechnology(BaseModel):
    """One shared technology.

    Fields of a content group that was not shared are ``None``, which is
    different from a shared but empty value.
    """

    canonical_name: Name
    slug: Name
    summary: str = Field(default="", max_length=120)
    description: str | None = Field(default=None, max_length=MAX_DESCRIPTION)
    last_updated: date | None = None
    publication_links: list[ShareLink] | None = Field(default=None, max_length=MAX_LINKS)
    aliases: list[Name] | None = Field(default=None, max_length=MAX_ALIASES)
    segment_slug: str | None = Field(default=None, max_length=100)
    ring: Ring | None = None
    maturity: ShareMaturity | None = None
    scores: ShareScores | None = None
    key_players: str | None = Field(default=None, max_length=MAX_KEY_PLAYERS)
    hero_image: ShareImage | None = None


class TechnologyShareEnvelope(BaseModel):
    """Full technology share payload, as exported and as accepted for import."""

    version: str = Field(max_length=20)
    format: str = Field(max_length=50)
    exported_at: datetime | None = None
    generator: ShareGenerator = ShareGenerator()
    source: ShareSource = ShareSource()
    content: list[str] = Field(default=[], max_length=50)
    segments: list[ShareSegment] = Field(default=[], max_length=MAX_SEGMENTS)
    technologies: list[ShareTechnology] = Field(max_length=MAX_TECHNOLOGIES)

    @model_validator(mode="after")
    def _images_within_limits(self) -> TechnologyShareEnvelope:
        images = [t.hero_image for t in self.technologies if t.hero_image is not None]
        if len(images) > MAX_IMAGES:
            raise ValueError(
                f"share has {len(images)} images; at most {MAX_IMAGES} can be imported at once"
            )
        decoded_bytes = sum(len(image.data_base64) * 3 // 4 for image in images)
        if decoded_bytes > MAX_TOTAL_IMAGE_BYTES:
            raise ValueError(
                f"share images total {decoded_bytes // (1024 * 1024)} MB; "
                f"at most {MAX_TOTAL_IMAGE_BYTES // (1024 * 1024)} MB can be imported at once"
            )
        return self


class ShareExportRequest(BaseModel):
    """What to export. Every field is optional; an empty body shares the whole radar."""

    slugs: list[Name] | None = Field(default=None, max_length=MAX_TECHNOLOGIES)
    include: list[ContentGroup] | None = None
    source: ShareSource | None = None


class ExcludedTechnology(BaseModel):
    """A requested technology that is not in the share, and why."""

    slug: str
    canonical_name: str | None
    reason: Literal["private", "not_on_radar", "not_found"]


class ShareExportPreview(BaseModel):
    """What an export would contain, without the content itself."""

    requested: int
    included: int
    excluded: list[ExcludedTechnology]
    content: list[ContentGroup]
    internal_groups: list[ContentGroup]
    unavailable_groups: list[ContentGroup]
    source: ShareSource
    estimated_bytes: int


class SegmentChoice(BaseModel):
    """What to do with one segment from the file."""

    action: Literal["map", "create", "backlog"]
    to: str | None = Field(default=None, max_length=100)


class ShareImportOptions(BaseModel):
    """What to take from a share and where to put it."""

    slugs: list[Name] | None = Field(default=None, max_length=MAX_TECHNOLOGIES)
    placement: Literal["as_shared", "backlog"] = "as_shared"
    take: list[ContentGroup] | None = None
    segments: dict[str, SegmentChoice] = {}


class ShareImportRequest(BaseModel):
    """A share together with the choices for importing it."""

    share: TechnologyShareEnvelope
    options: ShareImportOptions = ShareImportOptions()


class ImportMatch(BaseModel):
    """The local technology a shared one was recognised as."""

    slug: str
    canonical_name: str
    matched_on: Literal["name", "alias", "slug"]


class ImportRow(BaseModel):
    """What happens, or happened, to one technology in the file."""

    slug: str
    canonical_name: str
    status: Literal["new", "exists", "duplicate_in_file", "not_selected"]
    match: ImportMatch | None = None
    outcome: Literal["radar", "backlog"] | None = None
    ring: str | None = None
    segment_slug: str | None = None
    local_segment: str | None = None
    reason: str | None = None
    image: Literal["none", "ok", "unreadable"] = "none"
    result: Literal["created", "skipped", "failed"] | None = None
    error: str | None = None


class ImportSegmentRow(BaseModel):
    """How one segment from the file relates to the local segments."""

    slug: str
    name: str
    status: Literal["matched", "missing", "inactive"]
    action: Literal["map", "create", "backlog"]
    local_slug: str | None = None
    local_name: str | None = None
    technology_count: int = 0


class TechnologyImportReport(BaseModel):
    """Outcome of a technology share import, or of its dry run."""

    dry_run: bool
    source_name: str
    content: list[str]
    rows: list[ImportRow]
    segments: list[ImportSegmentRow]
    selected: int
    to_radar: int
    to_backlog: int
    existing: int
    created: int
    failed: int
    warnings: list[str]
