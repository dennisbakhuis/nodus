"""Topic Registry endpoints — v2 API."""

import json
import uuid

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse
from sqlalchemy import asc, exists, or_
from sqlmodel import col, select

from app.auth import AdminDep, OptionalUserDep, WriterDep, is_public_only
from app.db import SessionDep
from app.models.alias import Alias
from app.models.assessment import Assessment
from app.models.factsheet import Factsheet
from app.models.initiative import Initiative
from app.models.movement_event import EventType, MovementEvent
from app.models.party import Party
from app.models.peer_reference import PeerReference, PeerReferenceUrl
from app.models.person import Person
from app.models.relation import Relation
from app.models.technology import RegistryStatus, Technology
from app.models.topic import Topic
from app.models.topic_person_link import TopicPersonLink
from app.models.user import User
from app.schemas.assessment import AssessmentRead
from app.schemas.factsheet import FactsheetCreate, FactsheetRead
from app.schemas.initiative import InitiativeRead
from app.schemas.movement_event import MovementEventRead
from app.schemas.peer_reference import PeerReferenceSummary
from app.schemas.person import PersonReadPublic
from app.schemas.technology import (
    AliasCreate,
    AliasRead,
    GroupBrief,
    GroupTreeNode,
    TechnologyHeaderUpdate,
    TechnologyRead,
    TopicCandidate,
    TopicCreate,
    TopicCreateResponse,
    TopicRead,
    TopicUpdate,
)
from app.services.dedup import find_exact_alias_match, find_fuzzy_alias_matches
from app.services.grouping import (
    ancestor_ids,
    build_children_map,
    build_parent_map,
    max_group_depth,
    subtree_height,
)
from app.services.movements import record_event
from app.services.normalize import normalize_alias
from app.services.project_radar import initiative_projects
from app.services.project_views import topic_linked_projects
from app.services.slugs import ensure_unique_topic_slug as _ensure_unique_slug
from app.services.slugs import slugify as _slugify
from app.services.visibility import (
    apply_field_visibility,
    field_visible,
    load_visibility_config,
    strip_factsheet_fields,
)
from app.time_utils import now_utc

router = APIRouter(tags=["registry"])


def _topic_to_read(topic: Topic, session: SessionDep) -> TopicRead:
    tech = session.exec(select(Technology).where(Technology.topic_id == topic.id)).first()
    return TopicRead(
        id=topic.id,
        canonical_name=topic.canonical_name,
        slug=topic.slug,
        not_for_external_publication=topic.not_for_external_publication,
        parent_topic_id=topic.parent_topic_id,
        group_description=topic.group_description,
        group_scope=topic.group_scope,
        created_at=topic.created_at,
        technology_id=tech.id if tech else None,
        registry_status=tech.registry_status if tech else None,
        current_ring=tech.current_ring if tech else None,
        current_segment_id=tech.current_segment_id if tech else None,
    )


def _validate_parent(session: SessionDep, topic_id: uuid.UUID, parent_topic_id: uuid.UUID) -> None:
    """Reject self-parenting, missing parents, cycles, and over-deep nesting."""
    if parent_topic_id == topic_id:
        raise HTTPException(status_code=422, detail="A topic cannot be its own parent.")
    if session.get(Topic, parent_topic_id) is None:
        raise HTTPException(status_code=404, detail="Parent topic not found.")

    parent_map = build_parent_map(session)
    if topic_id in ancestor_ids(parent_map, parent_topic_id):
        raise HTTPException(status_code=422, detail="Cannot set parent: this would create a cycle.")

    children_map = build_children_map(session)
    parent_depth = len(ancestor_ids(parent_map, parent_topic_id)) + 1
    limit = max_group_depth(session)
    if parent_depth + subtree_height(children_map, topic_id) > limit:
        raise HTTPException(
            status_code=422,
            detail=f"Group nesting exceeds the maximum depth of {limit}.",
        )


def _group_brief(session: SessionDep, topic: Topic) -> GroupBrief:
    """Compact reference to a topic for ancestor/child/sibling lists."""
    tech = session.exec(select(Technology).where(Technology.topic_id == topic.id)).first()
    return GroupBrief(
        topic_id=topic.id,
        canonical_name=topic.canonical_name,
        slug=topic.slug,
        on_radar=tech is not None and tech.registry_status == str(RegistryStatus.OnRadar),
    )


@router.get("/topics", response_model=list[TopicRead])
def list_topics(
    session: SessionDep,
    user: OptionalUserDep,
    segment_id: uuid.UUID | None = Query(default=None),  # noqa: B008
    ring: str | None = Query(default=None),
    registry_status: str | None = Query(default=None),
    has_party: uuid.UUID | None = Query(default=None),  # noqa: B008
    person_id: uuid.UUID | None = Query(default=None),  # noqa: B008
    search: str | None = Query(default=None),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> list[TopicRead]:
    """List Topics with optional filters.

    Parameters
    ----------
    session : SessionDep
        Database session.
    segment_id : uuid.UUID | None
        Filter by Technology segment.
    ring : str | None
        Filter by Technology ring.
    registry_status : str | None
        Filter by Technology registry status.
    has_party : uuid.UUID | None
        Filter to Topics that have a PeerReference for this party. Ignored when the
        caller's role may not see ``peer_references``.
    search : str | None
        Substring search on canonical_name.
    offset : int
        Pagination offset.
    limit : int
        Page size (max 200).

    Returns
    -------
    list[TopicRead]
        Matching topics with Technology summary.
    """
    # Filters that constrain the Technology row (segment, ring, status) require
    # an INNER JOIN — a Topic without a Technology cannot match. Non-tech
    # filters (search, visibility, peer-party, person) are evaluated against
    # Topic / EXISTS subqueries and do not require the join. If no tech filter
    # is supplied we use LEFT OUTER JOIN so topics without a Technology still
    # appear, matching the legacy behaviour.
    tech_filter_active = registry_status is not None or ring is not None or segment_id is not None

    stmt = select(Topic, Technology)
    if tech_filter_active:
        stmt = stmt.join(Technology, Topic.id == Technology.topic_id)  # type: ignore[arg-type]
        if registry_status is not None:
            stmt = stmt.where(Technology.registry_status == registry_status)
        if ring is not None:
            stmt = stmt.where(Technology.current_ring == ring)
        if segment_id is not None:
            stmt = stmt.where(Technology.current_segment_id == segment_id)
    else:
        stmt = stmt.outerjoin(Technology, Topic.id == Technology.topic_id)  # type: ignore[arg-type]

    if search is not None:
        # Escape SQL-LIKE wildcards in user input (% and _) before wrapping in
        # %…% so a literal `%` in the query doesn't match everything.
        escaped = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        stmt = stmt.where(col(Topic.canonical_name).like(f"%{escaped}%", escape="\\"))
    if is_public_only(user):
        stmt = stmt.where(Topic.not_for_external_publication == False)  # noqa: E712

    if has_party is not None and field_visible(
        user, "peer_references", load_visibility_config(session)
    ):
        stmt = stmt.where(
            exists().where(
                PeerReference.topic_id == Topic.id,  # type: ignore[arg-type]
                PeerReference.party_id == has_party,  # type: ignore[arg-type]
            )
        )
    if person_id is not None:
        stmt = stmt.where(
            exists().where(
                TopicPersonLink.topic_id == Topic.id,  # type: ignore[arg-type]
                TopicPersonLink.person_id == person_id,  # type: ignore[arg-type]
            )
        )

    stmt = stmt.order_by(Topic.canonical_name).offset(offset).limit(limit)

    rows = session.exec(stmt).all()

    return [
        TopicRead(
            id=topic.id,
            canonical_name=topic.canonical_name,
            slug=topic.slug,
            not_for_external_publication=topic.not_for_external_publication,
            parent_topic_id=topic.parent_topic_id,
            group_description=topic.group_description,
            group_scope=topic.group_scope,
            created_at=topic.created_at,
            technology_id=tech.id if tech else None,
            registry_status=tech.registry_status if tech else None,
            current_ring=tech.current_ring if tech else None,
            current_segment_id=tech.current_segment_id if tech else None,
        )
        for topic, tech in rows
    ]


@router.get("/topics/groups-tree", response_model=list[GroupTreeNode])
def get_groups_tree(session: SessionDep, user: OptionalUserDep) -> list[GroupTreeNode]:
    """The grouping hierarchy as a forest.

    Includes every Topic that participates in the hierarchy (has a parent or has
    children). Under a public-only view, private nodes are dropped and their
    public descendants are lifted to the nearest public ancestor.
    """
    topics = session.exec(select(Topic)).all()
    topic_map = {t.id: t for t in topics}
    # One query for the whole forest rather than a link lookup per node.
    topics_with_people = {row for row in session.exec(select(TopicPersonLink.topic_id)).all()}
    on_radar_ids = {
        tech.topic_id
        for tech in session.exec(select(Technology)).all()
        if tech.registry_status == str(RegistryStatus.OnRadar)
    }

    children_map: dict[uuid.UUID, list[uuid.UUID]] = {}
    has_parent: set[uuid.UUID] = set()
    for t in topics:
        if t.parent_topic_id is not None:
            children_map.setdefault(t.parent_topic_id, []).append(t.id)
            has_parent.add(t.id)
    participating = set(children_map.keys()) | has_parent

    public_only = is_public_only(user)

    def build(ids: list[uuid.UUID]) -> list[GroupTreeNode]:
        nodes: list[GroupTreeNode] = []
        for tid in sorted(ids, key=lambda c: topic_map[c].canonical_name):
            topic = topic_map[tid]
            child_nodes = build(children_map.get(tid, []))
            if public_only and topic.not_for_external_publication:
                nodes.extend(child_nodes)
                continue
            nodes.append(
                GroupTreeNode(
                    topic_id=topic.id,
                    canonical_name=topic.canonical_name,
                    slug=topic.slug,
                    not_for_external_publication=topic.not_for_external_publication,
                    on_radar=topic.id in on_radar_ids,
                    has_profile=bool(
                        topic.group_description
                        or topic.group_scope
                        or topic.id in topics_with_people
                    ),
                    group_description=topic.group_description,
                    group_scope=topic.group_scope,
                    children=child_nodes,
                )
            )
        return nodes

    roots = [t.id for t in topics if t.parent_topic_id is None and t.id in participating]
    return build(roots)


@router.get("/topics/{slug}")
def get_topic(slug: str, session: SessionDep, user: OptionalUserDep) -> dict[str, object]:
    """Full Topic with Technology, PeerReferences, Persons (PUBLIC schema), MediaAsset URL.

    Parameters
    ----------
    slug : str
        URL slug of the topic.
    session : SessionDep
        Database session.

    Returns
    -------
    dict
        Full topic detail response.
    """
    topic = session.exec(select(Topic).where(Topic.slug == slug)).first()
    if topic is None:
        raise HTTPException(status_code=404, detail="Topic not found")
    if topic.not_for_external_publication and is_public_only(user):
        raise HTTPException(status_code=404, detail="Topic not found")

    tech = session.exec(select(Technology).where(Technology.topic_id == topic.id)).first()

    aliases = session.exec(select(Alias).where(Alias.topic_id == topic.id)).all()

    factsheet_read: FactsheetRead | None = None
    assessment_read: AssessmentRead | None = None
    if tech is not None and tech.current_factsheet_id is not None:
        fs = session.get(Factsheet, tech.current_factsheet_id)
        if fs is not None:
            factsheet_read = FactsheetRead.model_validate(fs)
            asmt = session.exec(select(Assessment).where(Assessment.factsheet_id == fs.id)).first()
            if asmt is not None:
                assessment_read = AssessmentRead.model_validate(asmt)

    events: list[MovementEvent] = []
    if tech is not None:
        events = list(
            session.exec(
                select(MovementEvent)
                .where(MovementEvent.technology_id == tech.id)
                .order_by(MovementEvent.timestamp.desc())  # type: ignore[attr-defined]
                .limit(20)
            ).all()
        )

    initiatives: list[dict[str, object]] = []
    if tech is not None:
        initiative_rows = session.exec(
            select(Initiative)
            .where(Initiative.technology_id == tech.id)
            .order_by(Initiative.display_order, Initiative.created_at)  # type: ignore[arg-type]
        ).all()
        initiatives = [InitiativeRead.model_validate(r).model_dump() for r in initiative_rows]
        projects_of = initiative_projects(session, [r.id for r in initiative_rows], user)
        for item, row in zip(initiatives, initiative_rows, strict=True):
            item["project"] = projects_of.get(row.id)

    peer_refs = session.exec(select(PeerReference).where(PeerReference.topic_id == topic.id)).all()
    party_ids = {pr.party_id for pr in peer_refs}
    party_map = (
        {
            p.id: p
            for p in session.exec(select(Party).where(Party.id.in_(party_ids))).all()  # type: ignore[attr-defined]
        }
        if party_ids
        else {}
    )
    peer_ref_summaries = [
        PeerReferenceSummary(
            id=pr.id,
            topic_id=pr.topic_id,
            party_id=pr.party_id,
            party_name=party_map[pr.party_id].name if pr.party_id in party_map else "",
            party_slug=party_map[pr.party_id].slug if pr.party_id in party_map else "",
            peer_title=pr.peer_title,
            peer_ring_label=pr.peer_ring_label,
            peer_segment_label=pr.peer_segment_label,
            summary=pr.summary,
        )
        for pr in peer_refs
    ]

    links = session.exec(select(TopicPersonLink).where(TopicPersonLink.topic_id == topic.id)).all()
    persons_public: list[dict[str, object]] = []
    for link in links:
        person = session.get(Person, link.person_id)
        if person is not None:
            persons_public.append(
                {
                    "link_id": str(link.id),
                    "link_role": link.link_role,
                    "person": PersonReadPublic.model_validate(person).model_dump(),
                }
            )

    hero_image_url: str | None = None
    if tech is not None and tech.hero_image_id is not None:
        hero_image_url = f"/api/media/{tech.hero_image_id}"

    created_by: dict[str, str] | None = None
    if tech is not None and tech.created_by_id is not None:
        creator = session.get(User, tech.created_by_id)
        if creator is not None:
            created_by = {
                "id": str(creator.id),
                "username": creator.username,
                "full_name": f"{creator.first_name} {creator.last_name}".strip(),
            }

    public_only = is_public_only(user)

    def _visible(t: Topic) -> bool:
        return not (public_only and t.not_for_external_publication)

    parent_map = build_parent_map(session)
    ancestor_topics = [
        session.get(Topic, aid) for aid in reversed(ancestor_ids(parent_map, topic.id))
    ]
    ancestors = [
        _group_brief(session, t).model_dump(mode="json")
        for t in ancestor_topics
        if t is not None and _visible(t)
    ]
    child_topics = session.exec(
        select(Topic).where(Topic.parent_topic_id == topic.id).order_by(Topic.canonical_name)
    ).all()
    children = [
        _group_brief(session, t).model_dump(mode="json") for t in child_topics if _visible(t)
    ]
    siblings: list[dict[str, object]] = []
    if topic.parent_topic_id is not None:
        sibling_topics = session.exec(
            select(Topic)
            .where(Topic.parent_topic_id == topic.parent_topic_id)
            .where(Topic.id != topic.id)
            .order_by(Topic.canonical_name)
        ).all()
        siblings = [
            _group_brief(session, t).model_dump(mode="json") for t in sibling_topics if _visible(t)
        ]

    payload: dict[str, object] = {
        "topic": _topic_to_read(topic, session).model_dump(),
        "technology": TechnologyRead.model_validate(tech).model_dump() if tech else None,
        "group_ancestors": ancestors,
        "group_children": children,
        "group_siblings": siblings,
        "factsheet": factsheet_read.model_dump() if factsheet_read else None,
        "assessment": assessment_read.model_dump() if assessment_read else None,
        "aliases": [AliasRead.model_validate(a).model_dump() for a in aliases],
        "recent_events": [MovementEventRead.model_validate(e).model_dump() for e in events],
        "peer_references": [pr.model_dump() for pr in peer_ref_summaries],
        "peer_reference_count": len(peer_ref_summaries),
        "initiatives": initiatives,
        "persons": persons_public,
        "hero_image_url": hero_image_url,
        "created_by": created_by,
        "linked_projects": topic_linked_projects(
            session, tech.id if tech is not None else None, user
        ),
    }

    config = load_visibility_config(session)
    if not field_visible(user, "peer_references", config):
        payload["peer_reference_count"] = 0
    return apply_field_visibility(payload, session, user, config=config)


@router.post("/topics", response_model=TopicCreateResponse, status_code=201)
def create_topic(
    payload: TopicCreate,
    session: SessionDep,
    user: WriterDep,
) -> TopicCreateResponse:
    """Create a new Topic with alias dedup. Optionally creates a Technology.

    Parameters
    ----------
    payload : TopicCreate
        Topic creation fields.
    session : SessionDep
        Database session.

    Returns
    -------
    TopicCreateResponse
        Created topic (and optional technology), or candidate matches.
    """
    exact = find_exact_alias_match(session, payload.canonical_name)
    if exact is not None:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "An alias matching this name already exists.",
                "existing": _topic_to_read(exact, session).model_dump(mode="json"),
            },
        )

    if not payload.force_create:
        fuzzy_matches = find_fuzzy_alias_matches(session, payload.canonical_name)
        if fuzzy_matches:
            candidates = [
                TopicCandidate(topic=_topic_to_read(t, session), score=score)
                for t, score in fuzzy_matches
            ]
            return TopicCreateResponse(match_candidates=candidates)

    slug = _ensure_unique_slug(session, _slugify(payload.canonical_name))
    topic = Topic(
        canonical_name=payload.canonical_name,
        slug=slug,
        not_for_external_publication=payload.not_for_external_publication,
    )
    session.add(topic)
    session.flush()

    if payload.parent_topic_id is not None:
        _validate_parent(session, topic.id, payload.parent_topic_id)
        topic.parent_topic_id = payload.parent_topic_id
        session.add(topic)

    canonical_alias = Alias(
        topic_id=topic.id,
        alias_name=payload.canonical_name,
        alias_name_normalised=normalize_alias(payload.canonical_name),
    )
    session.add(canonical_alias)

    tech: Technology | None = None
    if payload.create_technology:
        tech = Technology(
            topic_id=topic.id,
            registry_status=payload.registry_status,
            current_segment_id=payload.current_segment_id,
            current_ring=payload.current_ring,
            created_by_id=user.id,
        )
        session.add(tech)
        session.flush()

        record_event(
            session=session,
            technology_id=tech.id,
            event_type=EventType.Added,
            from_value=None,
            to_value=str(payload.registry_status),
            rationale="Technology created via topic creation.",
        )

    session.commit()
    session.refresh(topic)
    if tech is not None:
        session.refresh(tech)

    return TopicCreateResponse(
        topic=_topic_to_read(topic, session),
        technology=TechnologyRead.model_validate(tech) if tech else None,
    )


@router.patch("/topics/{topic_id}", response_model=TopicRead)
def update_topic(
    topic_id: uuid.UUID,
    payload: TopicUpdate,
    session: SessionDep,
    _user: WriterDep,
) -> TopicRead:
    """Update mutable fields on a Topic.

    Covers the name and slug, publication visibility, the parent link, and the
    group profile (``group_description`` / ``group_scope``). An empty string
    clears a profile field; omitting it leaves it alone.

    Parameters
    ----------
    topic_id : uuid.UUID
        Topic identifier.
    payload : TopicUpdate
        Fields to update.
    session : SessionDep
        Database session.

    Returns
    -------
    TopicRead
        Updated topic.
    """
    topic = session.get(Topic, topic_id)
    if topic is None:
        raise HTTPException(status_code=404, detail="Topic not found")

    if payload.canonical_name is not None:
        topic.canonical_name = payload.canonical_name
        topic.slug = _ensure_unique_slug(
            session, _slugify(payload.canonical_name), exclude_id=topic_id
        )
    if payload.not_for_external_publication is not None:
        topic.not_for_external_publication = payload.not_for_external_publication
    if payload.group_description is not None:
        topic.group_description = payload.group_description.strip() or None
    if payload.group_scope is not None:
        topic.group_scope = payload.group_scope.strip() or None

    if payload.clear_parent:
        topic.parent_topic_id = None
    elif payload.parent_topic_id is not None:
        _validate_parent(session, topic.id, payload.parent_topic_id)
        topic.parent_topic_id = payload.parent_topic_id

    session.add(topic)
    session.commit()
    session.refresh(topic)
    return _topic_to_read(topic, session)


@router.delete("/technologies/{tech_id}", status_code=204)
def delete_technology(
    tech_id: uuid.UUID,
    session: SessionDep,
    _user: AdminDep,
    delete_topic_too: bool = Query(default=False),
) -> None:
    """Permanently delete a Technology and everything it owns.

    Archiving is the normal way to retire a technology: the registry is meant to
    be institutional memory, and an assessed-and-declined entry answers "what did
    we choose not to pursue?". This endpoint exists for the entries that were
    never a decision at all — rows an importer created from someone else's index
    or from a scraped page, which only pollute search and duplicate detection.

    Refuses anything still On Radar, so a live radar entry cannot be removed by
    accident; archive it first. Admin only.

    Deletes the factsheet stream and each factsheet's assessment, the movement
    events and the initiatives. Pass ``delete_topic_too`` to remove the Topic
    itself along with its aliases, person links, peer references and every
    relation touching it, lifting any group children to the Topic's own parent
    so no subtree is orphaned.

    Relations survive a Technology-only delete on purpose. They are edges
    between Topics, and dropping the Technology row is how a topic becomes a
    grouper -- an umbrella that keeps its cross-family links.

    Parameters
    ----------
    tech_id : uuid.UUID
        Technology identifier.
    delete_topic_too : bool
        Also delete the owning Topic, its aliases, person links, peer
        references and relations.
    """
    tech = session.get(Technology, tech_id)
    if tech is None:
        raise HTTPException(status_code=404, detail="Technology not found")
    if tech.registry_status == str(RegistryStatus.OnRadar):
        raise HTTPException(
            status_code=409,
            detail="This technology is On Radar; archive it before deleting.",
        )

    topic_id = tech.topic_id

    # current_factsheet_id is a circular FK, so break it before the factsheets go.
    tech.current_factsheet_id = None
    session.add(tech)
    session.flush()

    for factsheet in session.exec(
        select(Factsheet).where(Factsheet.technology_id == tech_id)
    ).all():
        for assessment in session.exec(
            select(Assessment).where(Assessment.factsheet_id == factsheet.id)
        ).all():
            session.delete(assessment)
        session.flush()
        session.delete(factsheet)
    session.flush()

    for event in session.exec(
        select(MovementEvent).where(MovementEvent.technology_id == tech_id)
    ).all():
        session.delete(event)

    for initiative in session.exec(
        select(Initiative).where(Initiative.technology_id == tech_id)
    ).all():
        session.delete(initiative)

    session.delete(tech)
    session.flush()

    if delete_topic_too:
        topic = session.get(Topic, topic_id)
        if topic is not None:
            # Relations belong to the Topic, not the Technology, so they only go
            # when the Topic does. Demoting a technology to a grouper -- dropping
            # the Technology row and keeping the Topic as an umbrella -- has to
            # leave the umbrella's edges intact.
            for relation in session.exec(
                select(Relation).where(
                    or_(
                        col(Relation.from_topic_id) == topic_id,
                        col(Relation.to_topic_id) == topic_id,
                    )
                )
            ).all():
                session.delete(relation)
            for child in session.exec(select(Topic).where(Topic.parent_topic_id == topic_id)).all():
                child.parent_topic_id = topic.parent_topic_id
                session.add(child)
            for alias in session.exec(select(Alias).where(Alias.topic_id == topic_id)).all():
                session.delete(alias)
            for link in session.exec(
                select(TopicPersonLink).where(TopicPersonLink.topic_id == topic_id)
            ).all():
                session.delete(link)
            refs = session.exec(
                select(PeerReference).where(PeerReference.topic_id == topic_id)
            ).all()
            for ref in refs:
                for url in session.exec(
                    select(PeerReferenceUrl).where(PeerReferenceUrl.peer_reference_id == ref.id)
                ).all():
                    session.delete(url)
            # Children before parents. SQLite enforces foreign keys on every
            # connection, so a parent DELETE that reaches the database first is
            # rejected outright.
            session.flush()
            for ref in refs:
                session.delete(ref)
            session.flush()
            session.delete(topic)

    session.commit()


@router.delete("/topics/{topic_id}", status_code=204)
def delete_topic(
    topic_id: uuid.UUID,
    session: SessionDep,
    _user: WriterDep,
) -> None:
    """Delete a label group (a Topic with no Technology), reparenting its children.

    Children are lifted to the deleted node's own parent in the same transaction
    so no subtree is orphaned and the FK constraint never trips. Topics that back
    a Technology must be archived instead of deleted.
    """
    topic = session.get(Topic, topic_id)
    if topic is None:
        raise HTTPException(status_code=404, detail="Topic not found")

    tech = session.exec(select(Technology).where(Technology.topic_id == topic_id)).first()
    if tech is not None:
        raise HTTPException(
            status_code=409,
            detail="This topic is on the radar; archive the technology instead of deleting.",
        )

    children = session.exec(select(Topic).where(Topic.parent_topic_id == topic_id)).all()
    for child in children:
        child.parent_topic_id = topic.parent_topic_id
        session.add(child)

    for alias in session.exec(select(Alias).where(Alias.topic_id == topic_id)).all():
        session.delete(alias)

    session.delete(topic)
    session.commit()


@router.patch("/technologies/{tech_id}", response_model=TechnologyRead)
def update_technology_header(
    tech_id: uuid.UUID,
    payload: TechnologyHeaderUpdate,
    session: SessionDep,
    _user: WriterDep,
) -> TechnologyRead:
    """Update Technology header fields; status transitions emit a MovementEvent.

    Parameters
    ----------
    tech_id : uuid.UUID
        Technology identifier.
    payload : TechnologyHeaderUpdate
        Fields to update (status, ring, segment, hero_image_id).
    session : SessionDep
        Database session.

    Returns
    -------
    TechnologyRead
        Updated technology.
    """
    tech = session.get(Technology, tech_id)
    if tech is None:
        raise HTTPException(status_code=404, detail="Technology not found")

    old_status = tech.registry_status
    old_ring = tech.current_ring

    if payload.registry_status is not None:
        tech.registry_status = str(payload.registry_status)
    if payload.current_segment_id is not None:
        tech.current_segment_id = payload.current_segment_id
    if payload.current_ring is not None:
        tech.current_ring = str(payload.current_ring)
    if payload.hero_image_id is not None:
        tech.hero_image_id = payload.hero_image_id

    # Only an On Radar entry holds a wheel position, so leaving that status
    # clears ring and segment. The table CHECK enforces this, so a status change
    # that skipped it would fail at flush time rather than here.
    if (
        payload.registry_status is not None
        and str(payload.registry_status) != old_status
        and str(payload.registry_status) != str(RegistryStatus.OnRadar)
    ):
        tech.current_ring = None
        tech.current_segment_id = None

    session.add(tech)

    if payload.registry_status is not None and str(payload.registry_status) != old_status:
        rationale = payload.rationale or (
            f"Status changed from {old_status} to {tech.registry_status}."
        )
        new_status = str(payload.registry_status)
        if new_status == str(RegistryStatus.OnRadar):
            event_type = (
                EventType.Reactivated
                if old_status in (str(RegistryStatus.Archive), str(RegistryStatus.Adopted))
                else EventType.Added
            )
        else:
            event_type = EventType.StatusChanged
        record_event(
            session=session,
            technology_id=tech.id,
            event_type=event_type,
            from_value=old_status,
            to_value=tech.registry_status,
            rationale=rationale,
        )

    if payload.current_ring is not None and str(payload.current_ring) != old_ring:
        ring_rationale = payload.rationale or (
            f"Ring changed from {old_ring} to {tech.current_ring}."
        )
        record_event(
            session=session,
            technology_id=tech.id,
            event_type=EventType.RingChanged,
            from_value=old_ring,
            to_value=tech.current_ring,
            rationale=ring_rationale,
        )

    session.commit()
    session.refresh(tech)
    return TechnologyRead.model_validate(tech)


@router.post("/topics/{topic_id}/aliases", response_model=AliasRead, status_code=201)
def add_alias(
    topic_id: uuid.UUID,
    payload: AliasCreate,
    session: SessionDep,
    _user: WriterDep,
) -> AliasRead:
    """Add an alias to a Topic.

    Parameters
    ----------
    topic_id : uuid.UUID
        Topic identifier.
    payload : AliasCreate
        Alias name and optional source.
    session : SessionDep
        Database session.

    Returns
    -------
    AliasRead
        Created alias.
    """
    topic = session.get(Topic, topic_id)
    if topic is None:
        raise HTTPException(status_code=404, detail="Topic not found")

    normalised = normalize_alias(payload.alias_name)
    existing = session.exec(select(Alias).where(Alias.alias_name_normalised == normalised)).first()
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail="An alias with this normalised form already exists in the registry.",
        )

    alias = Alias(
        topic_id=topic_id,
        party_id=payload.party_id,
        alias_name=payload.alias_name,
        alias_name_normalised=normalised,
        source=payload.source,
    )
    session.add(alias)
    session.commit()
    session.refresh(alias)
    return AliasRead.model_validate(alias)


@router.delete("/topics/{topic_id}/aliases/{alias_id}", status_code=204)
def remove_alias(
    topic_id: uuid.UUID,
    alias_id: uuid.UUID,
    session: SessionDep,
    _user: WriterDep,
) -> None:
    """Remove an alias from a Topic.

    Parameters
    ----------
    topic_id : uuid.UUID
        Topic identifier.
    alias_id : uuid.UUID
        Alias identifier.
    session : SessionDep
        Database session.
    """
    alias = session.get(Alias, alias_id)
    if alias is None or alias.topic_id != topic_id:
        raise HTTPException(status_code=404, detail="Alias not found")
    session.delete(alias)
    session.commit()


@router.post("/technologies/{tech_id}/factsheet", response_model=FactsheetRead, status_code=201)
def create_factsheet(
    tech_id: uuid.UUID,
    payload: FactsheetCreate,
    session: SessionDep,
    _user: WriterDep,
) -> FactsheetRead:
    """Create a new versioned Factsheet for a Technology.

    Parameters
    ----------
    tech_id : uuid.UUID
        Technology identifier.
    payload : FactsheetCreate
        Factsheet content fields; may include nested assessment.
    session : SessionDep
        Database session.

    Returns
    -------
    FactsheetRead
        Newly created factsheet version.
    """
    tech = session.get(Technology, tech_id)
    if tech is None:
        raise HTTPException(status_code=404, detail="Technology not found")

    existing_versions = session.exec(
        select(Factsheet).where(Factsheet.technology_id == tech_id)
    ).all()
    next_version = max((fs.version for fs in existing_versions), default=0) + 1

    fs = Factsheet(
        technology_id=tech_id,
        version=next_version,
        summary=payload.summary,
        description=payload.description,
        key_players=payload.key_players,
        tax_credit_candidate=payload.tax_credit_candidate,
        publication_links=json.dumps([link.model_dump() for link in payload.publication_links]),
        recommended_next_steps=payload.recommended_next_steps,
        current_challenges=payload.current_challenges,
        last_updated=payload.last_updated,
        strategic_innovation_field_id=payload.strategic_innovation_field_id,
    )
    session.add(fs)
    session.flush()

    assessment = payload.assessment
    if assessment is not None:
        asmt = Assessment(
            factsheet_id=fs.id,
            trl=assessment.trl,
            trl_notes=assessment.trl_notes,
            strategic_relevance=assessment.strategic_relevance,
            strategic_relevance_notes=assessment.strategic_relevance_notes,
            impact_potential=assessment.impact_potential,
            impact_potential_notes=assessment.impact_potential_notes,
            implementation_feasibility=assessment.implementation_feasibility,
            implementation_feasibility_notes=assessment.implementation_feasibility_notes,
            time_to_mainstream=assessment.time_to_mainstream,
            time_to_mainstream_notes=assessment.time_to_mainstream_notes,
            collaboration_potential=assessment.collaboration_potential,
            collaboration_potential_notes=assessment.collaboration_potential_notes,
        )
        session.add(asmt)
        if assessment.trl is not None:
            tech.last_assessed_at = now_utc()

    tech.current_factsheet_id = fs.id
    session.add(tech)

    record_event(
        session=session,
        technology_id=tech_id,
        event_type=EventType.FactsheetEdited,
        from_value=None,
        to_value=str(next_version),
        rationale=f"Factsheet version {next_version} created.",
    )

    session.commit()
    session.refresh(fs)
    return FactsheetRead.model_validate(fs)


def _require_visible_technology(session: SessionDep, tech_id: uuid.UUID, user: User | None) -> None:
    """Raise 404 when the technology is missing or its topic is hidden from ``user``."""
    tech = session.get(Technology, tech_id)
    if tech is None:
        raise HTTPException(status_code=404, detail="Technology not found")
    if is_public_only(user):
        topic = session.get(Topic, tech.topic_id)
        if topic is None or topic.not_for_external_publication:
            raise HTTPException(status_code=404, detail="Technology not found")


def _factsheet_visible_to(
    fs: Factsheet, user: User | None, config: dict[str, list[str]]
) -> dict[str, object]:
    """Serialise a factsheet without the fields ``user`` may not see."""
    return strip_factsheet_fields(
        FactsheetRead.model_validate(fs).model_dump(mode="json"), user, config
    )


@router.get("/technologies/{tech_id}/factsheets", response_model=list[FactsheetRead])
def list_factsheets(tech_id: uuid.UUID, session: SessionDep, user: OptionalUserDep) -> JSONResponse:
    """List all factsheet versions for a Technology.

    Non-public topics are a 404 for public-only callers. Factsheet fields
    the caller's role may not see are left out of every version.

    Parameters
    ----------
    tech_id : uuid.UUID
        Technology identifier.
    session : SessionDep
        Database session.

    Returns
    -------
    JSONResponse
        All versions as ``FactsheetRead`` objects, ordered by version ascending.
    """
    _require_visible_technology(session, tech_id, user)

    factsheets = session.exec(
        select(Factsheet).where(Factsheet.technology_id == tech_id).order_by(asc(Factsheet.version))  # type: ignore[arg-type]
    ).all()
    config = load_visibility_config(session)
    return JSONResponse([_factsheet_visible_to(fs, user, config) for fs in factsheets])


@router.get("/technologies/{tech_id}/factsheets/{version}", response_model=FactsheetRead)
def get_factsheet_version(
    tech_id: uuid.UUID,
    version: int,
    session: SessionDep,
    user: OptionalUserDep,
) -> JSONResponse:
    """Retrieve a specific factsheet version.

    Non-public topics are a 404 for public-only callers. Factsheet fields
    the caller's role may not see are left out.

    Parameters
    ----------
    tech_id : uuid.UUID
        Technology identifier.
    version : int
        Version number to retrieve.
    session : SessionDep
        Database session.

    Returns
    -------
    JSONResponse
        The requested factsheet version as a ``FactsheetRead`` object.
    """
    _require_visible_technology(session, tech_id, user)

    fs = session.exec(
        select(Factsheet)
        .where(Factsheet.technology_id == tech_id)
        .where(Factsheet.version == version)
    ).first()
    if fs is None:
        raise HTTPException(status_code=404, detail="Factsheet version not found")
    return JSONResponse(_factsheet_visible_to(fs, user, load_visibility_config(session)))
