"""Export the radar's technologies for another Nodus instance, and import such an export.

The export is an allow-list. Only fields named in ``ShareTechnology`` can leave
the instance, only for technologies that are On Radar and not flagged
``not_for_external_publication``, and only in the content groups the exporter
asked for. The import creates what is new and never changes a technology that
already exists.
"""

from __future__ import annotations

import base64
import json
import logging
import uuid
from dataclasses import dataclass
from datetime import date
from importlib.metadata import PackageNotFoundError
from importlib.metadata import version as package_version
from typing import Literal

from fastapi import HTTPException
from sqlmodel import Session, col, select

from app.models.alias import Alias
from app.models.assessment import Assessment
from app.models.cycle import Cycle
from app.models.factsheet import Factsheet
from app.models.media_asset import MediaAsset
from app.models.movement_event import EventType
from app.models.segment import Segment
from app.models.setting import Setting
from app.models.technology import RegistryStatus, Ring, Technology
from app.models.topic import Topic
from app.models.user import User, UserRole
from app.schemas.assessment import TRL_MAX, TRL_MIN
from app.schemas.technology_share import (
    DEFAULT_EXPORT_GROUPS,
    MAX_ALIASES,
    MAX_LINKS,
    MAX_NAME,
    MAX_URL,
    SHARE_FORMAT,
    SHARE_MAJOR,
    SHARE_VERSION,
    ContentGroup,
    ExcludedTechnology,
    ImportMatch,
    ImportRow,
    ImportSegmentRow,
    ShareExportPreview,
    ShareGenerator,
    ShareImage,
    ShareImportOptions,
    ShareLink,
    ShareMaturity,
    ShareScores,
    ShareSegment,
    ShareSource,
    ShareTechnology,
    TechnologyImportReport,
    TechnologyShareEnvelope,
    is_web_url,
)
from app.services.media import encode_hero_image, open_image, store_hero_asset, to_rgb
from app.services.movements import record_event
from app.services.normalize import normalize_alias
from app.services.slugs import ensure_unique_topic_slug, slugify
from app.services.visibility import load_visibility_config
from app.time_utils import now_utc

logger = logging.getLogger(__name__)

DEFAULT_THEME_KEY = "dark-blue"
MAX_TOTAL_IMAGE_PIXELS = 400_000_000

_GROUP_VISIBILITY_PATH: dict[ContentGroup, str] = {
    ContentGroup.Links: "factsheet.publication_links",
    ContentGroup.Aliases: "aliases",
    ContentGroup.KeyPlayers: "factsheet.key_players",
    ContentGroup.Maturity: "assessment",
    ContentGroup.Scores: "assessment",
}


def _setting(session: Session, key: str) -> str:
    row = session.exec(select(Setting).where(Setting.key == key)).first()
    return row.value.strip() if row is not None else ""


def _generator() -> ShareGenerator:
    try:
        return ShareGenerator(version=package_version("nodus-backend"))
    except PackageNotFoundError:
        return ShareGenerator()


def group_availability(
    session: Session, user: User | None
) -> tuple[list[ContentGroup], list[ContentGroup]]:
    """Classify content groups against this instance's field-visibility config.

    Parameters
    ----------
    session : Session
        Active database session.
    user : User | None
        The exporting user.

    Returns
    -------
    tuple[list[ContentGroup], list[ContentGroup]]
        Groups hidden from public readers here (off unless asked for), and
        groups the user's own role may not see (never exported for them).
    """
    config = load_visibility_config(session)
    role = user.role if user is not None else UserRole.PublicReader.value
    internal: list[ContentGroup] = []
    unavailable: list[ContentGroup] = []
    for group, path in _GROUP_VISIBILITY_PATH.items():
        roles = config.get(path, [])
        if UserRole.PublicReader.value not in roles:
            internal.append(group)
        if role != UserRole.Admin.value and role not in roles:
            unavailable.append(group)
    return internal, unavailable


def resolve_content(
    include: list[ContentGroup] | None,
    internal: list[ContentGroup],
    unavailable: list[ContentGroup],
) -> list[ContentGroup]:
    """Return the content groups an export carries, in canonical order.

    Without an explicit ``include`` the default groups apply, minus those this
    instance treats as internal. Groups the user may not see are always dropped.
    """
    wanted = (
        set(include)
        if include is not None
        else {g for g in DEFAULT_EXPORT_GROUPS if g not in internal}
    )
    return [g for g in ContentGroup if g in wanted and g not in unavailable]


def resolve_selection(
    session: Session, slugs: list[str] | None
) -> tuple[list[tuple[Technology, Topic]], list[ExcludedTechnology], int]:
    """Decide which technologies may be shared.

    Parameters
    ----------
    session : Session
        Active database session.
    slugs : list[str] | None
        Topic slugs asked for; ``None`` means every technology on the radar.

    Returns
    -------
    tuple[list[tuple[Technology, Topic]], list[ExcludedTechnology], int]
        The shareable technologies ordered by name, the ones left out with the
        reason, and how many were asked for.
    """
    included: list[tuple[Technology, Topic]] = []
    excluded: list[ExcludedTechnology] = []

    if slugs is None:
        rows = session.exec(
            select(Technology, Topic)
            .where(Technology.topic_id == Topic.id)
            .where(Technology.registry_status == str(RegistryStatus.OnRadar))
            .order_by(Topic.canonical_name)
        ).all()
        for tech, topic in rows:
            if topic.not_for_external_publication:
                excluded.append(
                    ExcludedTechnology(
                        slug=topic.slug, canonical_name=topic.canonical_name, reason="private"
                    )
                )
            else:
                included.append((tech, topic))
        return included, excluded, len(rows)

    wanted = list(dict.fromkeys(slugs))
    topics = {t.slug: t for t in session.exec(select(Topic).where(col(Topic.slug).in_(wanted)))}
    topic_ids = [t.id for t in topics.values()]
    techs = (
        {
            t.topic_id: t
            for t in session.exec(select(Technology).where(col(Technology.topic_id).in_(topic_ids)))
        }
        if topic_ids
        else {}
    )
    for slug in wanted:
        wanted_topic = topics.get(slug)
        if wanted_topic is None:
            excluded.append(ExcludedTechnology(slug=slug, canonical_name=None, reason="not_found"))
            continue
        wanted_tech = techs.get(wanted_topic.id)
        if wanted_topic.not_for_external_publication:
            reason: Literal["private", "not_on_radar"] = "private"
        elif wanted_tech is None or wanted_tech.registry_status != str(RegistryStatus.OnRadar):
            reason = "not_on_radar"
        else:
            included.append((wanted_tech, wanted_topic))
            continue
        excluded.append(
            ExcludedTechnology(slug=slug, canonical_name=wanted_topic.canonical_name, reason=reason)
        )
    included.sort(key=lambda pair: pair[1].canonical_name.lower())
    return included, excluded, len(wanted)


def _share_links(raw: str) -> list[ShareLink]:
    try:
        decoded = json.loads(raw or "[]")
    except json.JSONDecodeError:
        return []
    if not isinstance(decoded, list):
        return []
    links: list[ShareLink] = []
    for item in decoded:
        url = item if isinstance(item, str) else item.get("url") if isinstance(item, dict) else None
        if not isinstance(url, str) or not is_web_url(url) or len(url) > MAX_URL:
            continue
        description = item.get("description") if isinstance(item, dict) else None
        links.append(
            ShareLink(
                url=url, description=description[:1000] if isinstance(description, str) else None
            )
        )
    return links[:MAX_LINKS]


def _share_maturity(assessment: Assessment | None) -> ShareMaturity:
    if assessment is None:
        return ShareMaturity()
    trl = assessment.trl
    if trl is not None and not TRL_MIN <= trl <= TRL_MAX:
        trl = None
    return ShareMaturity(trl=trl, time_to_mainstream=assessment.time_to_mainstream)


def _share_scores(assessment: Assessment | None) -> ShareScores:
    if assessment is None:
        return ShareScores()
    return ShareScores(
        strategic_relevance=assessment.strategic_relevance,
        impact_potential=assessment.impact_potential,
        implementation_feasibility=assessment.implementation_feasibility,
        collaboration_potential=assessment.collaboration_potential,
    )


def _share_image(session: Session, tech: Technology) -> ShareImage | None:
    if tech.hero_image_id is None:
        return None
    asset = session.get(MediaAsset, tech.hero_image_id)
    if asset is None:
        return None
    return ShareImage(
        content_type=asset.content_type,
        alt_text=asset.alt_text[:500] if asset.alt_text else None,
        data_base64=base64.b64encode(asset.data).decode("ascii"),
    )


def _own_aliases(session: Session, topic: Topic) -> list[str]:
    canonical = normalize_alias(topic.canonical_name)
    rows = session.exec(
        select(Alias).where(Alias.topic_id == topic.id).where(col(Alias.party_id).is_(None))
    ).all()
    names = sorted(
        a.alias_name.strip()
        for a in rows
        if a.alias_name_normalised != canonical and 0 < len(a.alias_name.strip()) <= MAX_NAME
    )
    return names[:MAX_ALIASES]


def default_source(session: Session) -> ShareSource:
    """Return the exporting organisation as configured in the instance settings."""
    url = _setting(session, "org.url")
    return ShareSource(
        name=_setting(session, "org.name")[:MAX_NAME],
        url=url if is_web_url(url) and len(url) <= MAX_URL else None,
    )


def build_export(
    session: Session,
    selection: list[tuple[Technology, Topic]],
    content: list[ContentGroup],
    source: ShareSource,
) -> TechnologyShareEnvelope:
    """Build the share envelope for the selected technologies.

    Parameters
    ----------
    session : Session
        Active database session.
    selection : list[tuple[Technology, Topic]]
        Technologies cleared by ``resolve_selection``.
    content : list[ContentGroup]
        Content groups to fill; every other group is left ``None``.
    source : ShareSource
        Organisation named as the origin of the file.

    Returns
    -------
    TechnologyShareEnvelope
        The share, with the segments its technologies use.
    """
    groups = set(content)
    segments_by_id = {s.id: s for s in session.exec(select(Segment)).all()}
    used_segments: dict[uuid.UUID, Segment] = {}
    technologies: list[ShareTechnology] = []

    for tech, topic in selection:
        factsheet = (
            session.get(Factsheet, tech.current_factsheet_id)
            if tech.current_factsheet_id is not None
            else None
        )
        assessment = (
            session.exec(select(Assessment).where(Assessment.factsheet_id == factsheet.id)).first()
            if factsheet is not None
            else None
        )
        shared = ShareTechnology(
            canonical_name=topic.canonical_name[:MAX_NAME],
            slug=topic.slug[:MAX_NAME],
            summary=(factsheet.summary if factsheet is not None else "")[:120],
        )
        if ContentGroup.Description in groups:
            shared.description = factsheet.description if factsheet is not None else ""
            shared.last_updated = factsheet.last_updated if factsheet is not None else None
        if ContentGroup.Links in groups:
            shared.publication_links = (
                _share_links(factsheet.publication_links) if factsheet is not None else []
            )
        if ContentGroup.Aliases in groups:
            shared.aliases = _own_aliases(session, topic)
        if ContentGroup.Placement in groups:
            segment = (
                segments_by_id.get(tech.current_segment_id) if tech.current_segment_id else None
            )
            if segment is not None:
                used_segments[segment.id] = segment
                shared.segment_slug = segment.slug
            shared.ring = Ring(tech.current_ring) if tech.current_ring else None
        if ContentGroup.Maturity in groups:
            shared.maturity = _share_maturity(assessment)
        if ContentGroup.Scores in groups:
            shared.scores = _share_scores(assessment)
        if ContentGroup.KeyPlayers in groups:
            shared.key_players = factsheet.key_players if factsheet is not None else ""
        if ContentGroup.Images in groups:
            shared.hero_image = _share_image(session, tech)
        technologies.append(shared)

    ordered_segments = sorted(used_segments.values(), key=lambda s: s.display_order)
    return TechnologyShareEnvelope(
        version=SHARE_VERSION,
        format=SHARE_FORMAT,
        exported_at=now_utc(),
        generator=_generator(),
        source=source,
        content=[str(g) for g in content],
        segments=[
            ShareSegment(name=s.name, slug=s.slug, theme_key=s.theme_key) for s in ordered_segments
        ],
        technologies=technologies,
    )


def preview_export(
    envelope: TechnologyShareEnvelope,
    requested: int,
    excluded: list[ExcludedTechnology],
    content: list[ContentGroup],
    internal: list[ContentGroup],
    unavailable: list[ContentGroup],
) -> ShareExportPreview:
    """Summarise an export without returning its content."""
    return ShareExportPreview(
        requested=requested,
        included=len(envelope.technologies),
        excluded=excluded,
        content=content,
        internal_groups=internal,
        unavailable_groups=unavailable,
        source=envelope.source,
        estimated_bytes=len(envelope.model_dump_json()),
    )


def validate_envelope(payload: TechnologyShareEnvelope) -> None:
    """Reject envelopes of another format or another major version."""
    if payload.format != SHARE_FORMAT:
        raise ValueError(f"Unexpected format {payload.format!r}; expected {SHARE_FORMAT!r}")
    if payload.version.split(".")[0] != SHARE_MAJOR:
        raise ValueError(
            f"Unsupported version {payload.version!r}; this instance reads {SHARE_MAJOR}.x"
        )


@dataclass
class _SegmentPlan:
    definition: ShareSegment
    row: ImportSegmentRow
    local_id: uuid.UUID | None


@dataclass
class _PlannedTechnology:
    shared: ShareTechnology
    row: ImportRow
    hero_encoded: bytes | None = None


class _LocalIndex:
    """Lookup of existing topics by name, alias and slug, loaded once per import."""

    def __init__(self, session: Session) -> None:
        topics = session.exec(select(Topic)).all()
        self._by_id = {t.id: t for t in topics}
        self._by_slug = {t.slug: t for t in topics}
        self._by_name = {normalize_alias(t.canonical_name): t for t in topics}
        self._by_alias = {
            a.alias_name_normalised: a.topic_id for a in session.exec(select(Alias)).all()
        }

    def _named(self, name: str) -> Topic | None:
        key = normalize_alias(name)
        if not key:
            return None
        direct = self._by_name.get(key)
        if direct is not None:
            return direct
        topic_id = self._by_alias.get(key)
        return self._by_id.get(topic_id) if topic_id is not None else None

    def match(self, shared: ShareTechnology) -> ImportMatch | None:
        found = self._named(shared.canonical_name)
        matched_on: Literal["name", "alias", "slug"] = "name"
        if found is None:
            for alias in shared.aliases or []:
                found = self._named(alias)
                if found is not None:
                    matched_on = "alias"
                    break
        if found is None:
            found = self._by_slug.get(shared.slug) or self._by_slug.get(
                slugify(shared.canonical_name)
            )
            matched_on = "slug"
        if found is None:
            return None
        return ImportMatch(
            slug=found.slug,
            canonical_name=found.canonical_name,
            matched_on=matched_on,
        )


def _find_segment(segments: list[Segment], definition: ShareSegment) -> Segment | None:
    for candidate in segments:
        if candidate.slug == definition.slug:
            return candidate
    needle = definition.name.strip().lower()
    for candidate in segments:
        if candidate.name.strip().lower() == needle:
            return candidate
    return None


def _plan_segments(
    session: Session, payload: TechnologyShareEnvelope, options: ShareImportOptions
) -> dict[str, _SegmentPlan]:
    local_segments = list(session.exec(select(Segment)).all())
    by_slug = {s.slug: s for s in local_segments}
    plans: dict[str, _SegmentPlan] = {}

    for definition in payload.segments:
        if definition.slug in plans:
            continue
        local = _find_segment(local_segments, definition)
        status: Literal["matched", "missing", "inactive"]
        if local is None:
            status = "missing"
        elif local.is_active:
            status = "matched"
        else:
            status = "inactive"

        choice = options.segments.get(definition.slug)
        target = local if status == "matched" else None
        action: Literal["map", "create", "backlog"] = "map" if target is not None else "backlog"

        if choice is not None and choice.action == "map":
            chosen = by_slug.get(choice.to or "")
            if chosen is None:
                raise ValueError(f"Segment {choice.to!r} does not exist here.")
            if not chosen.is_active:
                raise ValueError(f"Segment {chosen.name!r} is inactive here.")
            target, action = chosen, "map"
        elif choice is not None and choice.action == "create":
            if status == "missing":
                target, action = None, "create"
        elif choice is not None and choice.action == "backlog":
            target, action = None, "backlog"

        plans[definition.slug] = _SegmentPlan(
            definition=definition,
            row=ImportSegmentRow(
                slug=definition.slug,
                name=definition.name,
                status=status,
                action=action,
                local_slug=target.slug if target is not None else None,
                local_name=target.name if target is not None else None,
            ),
            local_id=target.id if target is not None else None,
        )
    return plans


def _place(
    shared: ShareTechnology,
    row: ImportRow,
    options: ShareImportOptions,
    take: set[ContentGroup],
    segments: dict[str, _SegmentPlan],
) -> None:
    row.outcome = "backlog"
    if options.placement == "backlog":
        row.reason = "This import puts everything in the Backlog."
        return
    if ContentGroup.Placement not in take:
        row.reason = "Ring and segment are not taken from the file."
        return
    if shared.ring is None or shared.segment_slug is None:
        row.reason = "The file has no ring or segment for it."
        return
    plan = segments.get(shared.segment_slug)
    if plan is None:
        row.reason = "Its segment is not described in the file."
        return
    row.segment_slug = plan.definition.slug
    if plan.row.action == "backlog":
        if plan.row.status == "inactive":
            row.reason = f"Segment {plan.definition.name!r} is inactive here."
        elif plan.row.status == "missing":
            row.reason = f"Segment {plan.definition.name!r} does not exist here."
        else:
            row.reason = f"Segment {plan.definition.name!r} is set to Backlog."
        return
    row.outcome = "radar"
    row.ring = str(shared.ring)
    row.local_segment = plan.row.local_name or plan.definition.name
    plan.row.technology_count += 1


def _image_bytes(image: ShareImage) -> bytes:
    return base64.b64decode(image.data_base64, validate=True)


@dataclass
class _PixelBudget:
    remaining: int

    def spend(self, pixels: int) -> None:
        self.remaining -= pixels
        if self.remaining < 0:
            raise HTTPException(
                status_code=422,
                detail=(
                    "The images in this share hold more than "
                    f"{MAX_TOTAL_IMAGE_PIXELS:,} pixels in total. "
                    "Import fewer technologies or leave out images."
                ),
            )


def _process_image(image: ShareImage, pixel_budget: _PixelBudget, encode: bool) -> bytes | None:
    """Decode a share image once; return its hero AVIF bytes if ``encode``, else ``b""``.

    Returns ``None`` when the image is unreadable. Raises ``HTTPException`` (422)
    when the pixels of all images together pass the budget; the size is read
    from the header before any pixel is decoded.
    """
    try:
        opened = open_image(_image_bytes(image), image.content_type)
    except Exception:
        return None
    pixel_budget.spend(opened.width * opened.height)
    try:
        decoded = to_rgb(opened)
        return encode_hero_image(decoded) if encode else b""
    except Exception:
        return None


def plan_import(
    session: Session,
    payload: TechnologyShareEnvelope,
    options: ShareImportOptions,
    encode_images: bool = False,
) -> tuple[TechnologyImportReport, list[_PlannedTechnology], dict[str, _SegmentPlan]]:
    """Work out what an import would do, without writing anything.

    Parameters
    ----------
    session : Session
        Active database session.
    payload : TechnologyShareEnvelope
        Share from another Nodus instance.
    options : ShareImportOptions
        Which technologies and content to take, and where to place them.

    encode_images : bool
        When true, each readable image is also resized and encoded during the
        plan, so ``apply_import`` does not decode it a second time.

    Returns
    -------
    tuple[TechnologyImportReport, list[_PlannedTechnology], dict[str, _SegmentPlan]]
        The report shown to the user, the technologies to create, and the
        decision per file segment.

    Raises
    ------
    ValueError
        If the envelope has the wrong format or major version, or an option
        names a local segment that cannot be used.
    HTTPException
        With status 422 if the images to import hold more than
        ``MAX_TOTAL_IMAGE_PIXELS`` pixels in total.
    """
    validate_envelope(payload)
    take = set(options.take) if options.take is not None else set(ContentGroup)
    selected = set(options.slugs) if options.slugs is not None else None
    segments = _plan_segments(session, payload, options)
    index = _LocalIndex(session)

    seen_slugs: set[str] = set()
    seen_names: set[str] = set()
    rows: list[ImportRow] = []
    planned: list[_PlannedTechnology] = []
    unreadable = 0
    pixel_budget = _PixelBudget(MAX_TOTAL_IMAGE_PIXELS)

    for shared in payload.technologies:
        row = ImportRow(slug=shared.slug, canonical_name=shared.canonical_name, status="new")
        rows.append(row)
        names = {normalize_alias(n) for n in (shared.canonical_name, *(shared.aliases or []))}
        names.discard("")

        if shared.slug in seen_slugs or names & seen_names:
            row.status = "duplicate_in_file"
            continue
        seen_slugs.add(shared.slug)
        seen_names |= names

        row.match = index.match(shared)
        if row.match is not None:
            row.status = "exists"
            continue
        if selected is not None and shared.slug not in selected:
            row.status = "not_selected"
            continue

        _place(shared, row, options, take, segments)
        hero_encoded: bytes | None = None
        if ContentGroup.Images in take and shared.hero_image is not None:
            processed = _process_image(shared.hero_image, pixel_budget, encode_images)
            if processed is not None:
                row.image = "ok"
                hero_encoded = processed or None
            else:
                row.image = "unreadable"
                unreadable += 1
        planned.append(_PlannedTechnology(shared=shared, row=row, hero_encoded=hero_encoded))

    to_radar = sum(1 for p in planned if p.row.outcome == "radar")
    warnings: list[str] = []
    if payload.version != SHARE_VERSION:
        warnings.append(
            f"The file uses format version {payload.version}. "
            "Anything this version of Nodus does not know is ignored."
        )
    if to_radar and session.exec(select(Cycle)).first() is None:
        warnings.append("No cycle exists here yet. The radar stays empty until a cycle is created.")
    if unreadable:
        warnings.append(
            f"{unreadable} image{'' if unreadable == 1 else 's'} could not be read "
            "and will be left out."
        )

    report = TechnologyImportReport(
        dry_run=True,
        source_name=payload.source.name,
        content=payload.content,
        rows=rows,
        segments=[plan.row for plan in segments.values()],
        selected=len(planned),
        to_radar=to_radar,
        to_backlog=len(planned) - to_radar,
        existing=sum(1 for r in rows if r.status == "exists"),
        created=0,
        failed=0,
        warnings=warnings,
    )
    return report, planned, segments


def _create_segment(session: Session, definition: ShareSegment) -> Segment:
    orders = [s.display_order for s in session.exec(select(Segment)).all()]
    segment = Segment(
        name=definition.name.strip(),
        slug=definition.slug,
        display_order=max(orders, default=0) + 1,
        theme_key=definition.theme_key or DEFAULT_THEME_KEY,
    )
    session.add(segment)
    session.flush()
    return segment


def _create_technology(
    session: Session,
    shared: ShareTechnology,
    row: ImportRow,
    take: set[ContentGroup],
    segment_id: uuid.UUID | None,
    source_name: str,
    user_id: uuid.UUID | None,
    hero_encoded: bytes | None = None,
) -> None:
    name = shared.canonical_name.strip()
    topic = Topic(
        canonical_name=name,
        slug=ensure_unique_topic_slug(session, slugify(name) or "technology"),
    )
    session.add(topic)
    session.flush()

    alias_names = [name, *(shared.aliases or [])] if ContentGroup.Aliases in take else [name]
    seen_aliases: set[str] = set()
    for alias in alias_names:
        normalised = normalize_alias(alias)
        if not normalised or normalised in seen_aliases:
            continue
        seen_aliases.add(normalised)
        session.add(
            Alias(topic_id=topic.id, alias_name=alias.strip(), alias_name_normalised=normalised)
        )

    hero_image_id: uuid.UUID | None = None
    if row.image == "ok" and shared.hero_image is not None and hero_encoded is not None:
        asset = store_hero_asset(
            session=session,
            encoded_bytes=hero_encoded,
            original_filename=f"{topic.slug}.avif",
            alt_text=shared.hero_image.alt_text,
        )
        hero_image_id = asset.id

    placed = row.outcome == "radar" and segment_id is not None and shared.ring is not None
    status = RegistryStatus.OnRadar if placed else RegistryStatus.Backlog
    tech = Technology(
        topic_id=topic.id,
        registry_status=str(status),
        current_segment_id=segment_id if placed else None,
        current_ring=str(shared.ring) if placed else None,
        hero_image_id=hero_image_id,
        created_by_id=user_id,
    )
    session.add(tech)
    session.flush()

    with_description = ContentGroup.Description in take
    links = shared.publication_links if ContentGroup.Links in take else None
    factsheet = Factsheet(
        technology_id=tech.id,
        version=1,
        summary=shared.summary,
        description=(shared.description or "") if with_description else "",
        key_players=(shared.key_players or "") if ContentGroup.KeyPlayers in take else "",
        publication_links=json.dumps([link.model_dump() for link in links or []]),
        last_updated=(shared.last_updated if with_description else None) or date.today(),
        author_id=user_id,
    )
    session.add(factsheet)
    session.flush()

    maturity = shared.maturity if ContentGroup.Maturity in take else None
    scores = shared.scores if ContentGroup.Scores in take else None
    if maturity is not None or scores is not None:
        session.add(
            Assessment(
                factsheet_id=factsheet.id,
                trl=maturity.trl if maturity is not None else None,
                time_to_mainstream=maturity.time_to_mainstream if maturity is not None else None,
                strategic_relevance=scores.strategic_relevance if scores is not None else None,
                impact_potential=scores.impact_potential if scores is not None else None,
                implementation_feasibility=(
                    scores.implementation_feasibility if scores is not None else None
                ),
                collaboration_potential=(
                    scores.collaboration_potential if scores is not None else None
                ),
            )
        )

    tech.current_factsheet_id = factsheet.id
    session.add(tech)

    origin = source_name.strip() or "another Nodus instance"
    for event_type, to_value, rationale in (
        (EventType.Added, str(status), f"Imported from {origin}."),
        (EventType.FactsheetEdited, "1", f"Factsheet version 1 imported from {origin}."),
    ):
        event = record_event(
            session=session,
            technology_id=tech.id,
            event_type=event_type,
            from_value=None,
            to_value=to_value,
            rationale=rationale,
        )
        event.author_id = user_id
        session.add(event)


def apply_import(
    session: Session,
    payload: TechnologyShareEnvelope,
    options: ShareImportOptions,
    user_id: uuid.UUID | None = None,
) -> TechnologyImportReport:
    """Create the selected new technologies from a share.

    Each technology is written in its own transaction, together with its image.
    One that fails is rolled back and reported, and the rest still go through.
    A technology that already exists here is never changed.

    Parameters
    ----------
    session : Session
        Active database session.
    payload : TechnologyShareEnvelope
        Share from another Nodus instance.
    options : ShareImportOptions
        Which technologies and content to take, and where to place them.
    user_id : uuid.UUID | None
        User recorded as creator of the imported rows.

    Returns
    -------
    TechnologyImportReport
        The same report as the dry run, with a result per technology.

    Raises
    ------
    ValueError
        If the envelope or the options are rejected by ``plan_import``.
    """
    report, planned, segments = plan_import(session, payload, options, encode_images=True)
    report.dry_run = False
    take = set(options.take) if options.take is not None else set(ContentGroup)

    for plan in segments.values():
        if plan.row.action == "create" and plan.row.technology_count:
            created = _create_segment(session, plan.definition)
            plan.local_id = created.id
            plan.row.local_slug = created.slug
            plan.row.local_name = created.name
    session.commit()

    for row in report.rows:
        if row.status != "new":
            row.result = "skipped"

    for item in planned:
        target = segments.get(item.row.segment_slug) if item.row.segment_slug else None
        try:
            _create_technology(
                session,
                item.shared,
                item.row,
                take,
                target.local_id if target is not None else None,
                payload.source.name,
                user_id,
                item.hero_encoded,
            )
            session.commit()
        except Exception:
            session.rollback()
            logger.exception("Technology share import failed for %r", item.shared.slug)
            item.row.result = "failed"
            item.row.error = "This technology could not be saved."
            report.failed += 1
        else:
            item.row.result = "created"
            report.created += 1

    return report
