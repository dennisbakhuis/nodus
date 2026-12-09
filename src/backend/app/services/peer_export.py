"""Build the peer-reference export that another Nodus instance can import."""

from __future__ import annotations

from sqlmodel import Session, col, select

from app.models.assessment import Assessment
from app.models.factsheet import Factsheet
from app.models.segment import Segment
from app.models.technology import RegistryStatus, Technology
from app.models.topic import Topic
from app.models.user import User, UserRole
from app.schemas.peer_import import (
    PeerImportPayload,
    PeerImportSource,
    PeerImportTopic,
    PeerImportUrl,
)
from app.services.peer_import import EXPECTED_FORMAT
from app.services.visibility import load_visibility_config
from app.time_utils import now_utc

EXPORT_VERSION = "1.0"


def _may_see_assessment(session: Session, user: User) -> bool:
    if user.role == UserRole.Admin.value:
        return True
    return user.role in load_visibility_config(session).get("assessment", [])


def build_peer_export(
    session: Session,
    user: User,
    source: PeerImportSource,
    slugs: list[str] | None = None,
) -> PeerImportPayload:
    """Describe how this radar classifies its topics, for import elsewhere as peer references.

    Topics flagged ``not_for_external_publication`` are always left out.

    Parameters
    ----------
    session : Session
        Active database session.
    user : User
        The exporting user; decides whether assessment data may be included.
    source : PeerImportSource
        The organisation and source name the export appears under.
    slugs : list[str] | None
        Topic slugs to export; ``None`` means every technology on the radar.

    Returns
    -------
    PeerImportPayload
        Payload accepted by ``POST /manage/import/peer-references``.
    """
    if slugs is None:
        on_radar = session.exec(
            select(Technology.topic_id).where(
                Technology.registry_status == str(RegistryStatus.OnRadar)
            )
        ).all()
        stmt = select(Topic).where(col(Topic.id).in_(on_radar))
    else:
        stmt = select(Topic).where(col(Topic.slug).in_(list(dict.fromkeys(slugs))))
    topics = session.exec(
        stmt.where(Topic.not_for_external_publication == False).order_by(Topic.canonical_name)  # noqa: E712
    ).all()

    topic_ids = [t.id for t in topics]
    techs = (
        {
            t.topic_id: t
            for t in session.exec(select(Technology).where(col(Technology.topic_id).in_(topic_ids)))
        }
        if topic_ids
        else {}
    )
    segments = {s.id: s for s in session.exec(select(Segment)).all()}
    with_assessment = _may_see_assessment(session, user)
    base_url = (source.source_url or "").rstrip("/")

    exported: list[PeerImportTopic] = []
    for topic in topics:
        tech = techs.get(topic.id)
        factsheet = (
            session.get(Factsheet, tech.current_factsheet_id)
            if tech is not None and tech.current_factsheet_id is not None
            else None
        )
        assessment = (
            session.exec(select(Assessment).where(Assessment.factsheet_id == factsheet.id)).first()
            if factsheet is not None and with_assessment
            else None
        )
        segment = (
            segments.get(tech.current_segment_id)
            if tech is not None and tech.current_segment_id is not None
            else None
        )
        exported.append(
            PeerImportTopic(
                canonical_name=topic.canonical_name,
                slug=topic.slug,
                peer_title=topic.canonical_name,
                peer_ring_label=tech.current_ring if tech is not None else None,
                peer_segment_label=segment.name if segment is not None else None,
                peer_time_to_mainstream_label=(
                    assessment.time_to_mainstream if assessment is not None else None
                ),
                summary=(factsheet.summary or None) if factsheet is not None else None,
                urls=(
                    [
                        PeerImportUrl(
                            url=f"{base_url}/topic/{topic.slug}",
                            label=f"View on {source.party_name}",
                            display_order=0,
                        )
                    ]
                    if base_url
                    else []
                ),
            )
        )

    return PeerImportPayload(
        version=EXPORT_VERSION,
        format=EXPECTED_FORMAT,
        exported_at=now_utc(),
        source=source,
        topics=exported,
    )
