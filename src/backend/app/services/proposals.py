"""Project proposals: triage, the proposer's draft and submission, and validation.

Any funnel reader may propose a project. A proposal is visible to its proposer
and, once submitted, to writers and admins. A writer or admin accepts it, which
creates the project (or two paired projects) with the proposer as owner, or
declines it with a reason. The triage result is advice: a proposal can be
submitted whatever the result (a "stop" needs a justification), and the
validator may override it with a reason.
"""

import json
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy import or_
from sqlalchemy import update as sql_update
from sqlmodel import Session, col, select

from app.auth import is_internal_user, is_synthetic_admin
from app.models.decision import ProjectProposal, ProposalStatus
from app.models.method import Method, MethodVersion
from app.models.person import Person
from app.models.project import Project, ProjectRelation, RelationKind
from app.models.technology import Technology
from app.models.topic import Topic
from app.models.user import User
from app.schemas.method import MethodDefinition
from app.services.grants import actor_snapshot
from app.services.method_logic import evaluate_intake
from app.services.methods import published_of, stored_definition
from app.services.projects import (
    ProjectConflictError,
    ProjectForbiddenError,
    ProjectInput,
    ProjectInputError,
    ProjectNotFoundError,
    TechnologyInput,
    add_event,
    aware,
    aware_or_none,
    create_project,
    is_admin,
    is_writer,
    loads,
    published_methods,
)
from app.time_utils import now_utc

UNSET: Any = object()
OPEN_STATUSES = (ProposalStatus.Draft.value, ProposalStatus.Submitted.value)


@dataclass(frozen=True, slots=True)
class ProposalInput:
    """Fields of a proposal; ``UNSET`` leaves a field unchanged on update."""

    method_key: Any = UNSET
    title: Any = UNSET
    summary: Any = UNSET
    division: Any = UNSET
    business_owner_person_id: Any = UNSET
    business_owner_name: Any = UNSET
    suggested_track_key: Any = UNSET
    intake_answers: Any = UNSET
    technology_id: Any = UNSET
    relevance: Any = UNSET


@dataclass(frozen=True, slots=True)
class AcceptInput:
    """What the validator chooses on acceptance; None fields take the default."""

    kind: str | None = None
    method_key: str | None = None
    track_key: Any = UNSET
    tracks: Sequence[str] | None = None
    override_reason: str | None = None


def _published(session: Session, method: Method) -> tuple[MethodVersion, MethodDefinition]:
    version = published_of(session, method)
    if version is None or method.archived_at is not None:
        raise ProjectConflictError(f"Method '{method.key}' has no published version")
    return version, stored_definition(version)


def pick_method(session: Session, method_key: str | None) -> Method:
    """Return the published method with ``method_key``, or the only published one."""
    candidates = published_methods(session)
    if method_key is not None:
        for method, _ in candidates:
            if method.key == method_key:
                return method
        raise ProjectInputError(f"No published method '{method_key}'")
    if not candidates:
        raise ProjectConflictError("There is no published method to propose a project in")
    if len(candidates) > 1:
        raise ProjectInputError("Several methods are published; choose one with method_key")
    return candidates[0][0]


def _track_label(definition: MethodDefinition | None, key: str | None) -> str | None:
    if key is None:
        return None
    if definition is None:
        return key
    track = next((t for t in definition.tracks if t.key == key), None)
    return track.label if track is not None else key


def triage(session: Session, method: Method, answers: Mapping[str, bool | None]) -> dict[str, Any]:
    """Evaluate intake answers against the method's published intake; nothing is stored.

    Returns
    -------
    dict
        The triage result: kind (proceed, track, paired, method, stop or none),
        the result's key and label, where a project would start, the advice
        and the unanswered questions.
    """
    _, definition = _published(session, method)
    intake = definition.intake
    missing = [q.key for q in intake.questions if answers.get(q.key) is None] if intake else []
    result = evaluate_intake(intake, answers) if intake is not None else None
    target_key = method.key
    target_name: str | None = method.name
    if result is not None and result.kind == "method" and result.method:
        target_key = result.method
        other = session.exec(select(Method).where(Method.key == target_key)).first()
        usable = other is not None and other.archived_at is None and published_of(session, other)
        target_name = other.name if other is not None and usable else None
    tracks = list(result.tracks) if result is not None and result.kind == "paired" else []
    track = result.track if result is not None and result.kind == "track" else None
    return {
        "kind": result.kind if result is not None else "none",
        "result_key": result.key if result is not None else None,
        "label": result.label if result is not None else None,
        "method_key": target_key,
        "method_name": target_name,
        "track_key": track,
        "track_label": _track_label(definition, track),
        "tracks": [{"key": k, "label": _track_label(definition, k)} for k in tracks],
        "advice": result.advice if result is not None else "",
        "missing": missing,
    }


def intake_methods(session: Session) -> list[dict[str, Any]]:
    """Return the published methods with their tracks and intake questions."""
    rows = []
    for method, version in published_methods(session):
        definition = stored_definition(version)
        rows.append(
            {
                "key": method.key,
                "name": method.name,
                "item_word": definition.settings.item_word,
                "tracks": [{"key": t.key, "label": t.label} for t in definition.tracks],
                "intake": (
                    {
                        "questions": [
                            {"key": q.key, "text": q.text, "help": q.help}
                            for q in definition.intake.questions
                        ]
                    }
                    if definition.intake is not None
                    else None
                ),
            }
        )
    return rows


def is_proposer(proposal: ProjectProposal, user: User | None) -> bool:
    """Whether ``user`` made the proposal (the local admin owns proposals without an account)."""
    if user is None:
        return False
    if proposal.proposer_id is None:
        return is_synthetic_admin(user)
    return proposal.proposer_id == user.id and not is_synthetic_admin(user)


def can_see(proposal: ProjectProposal, user: User | None) -> bool:
    """The proposer always; writers and admins once it is no longer a draft."""
    if is_proposer(proposal, user):
        return True
    return is_writer(user) and proposal.status != ProposalStatus.Draft.value


def get_proposal(session: Session, proposal_id: uuid.UUID, user: User | None) -> ProjectProposal:
    """Return a proposal the caller may see; 404 otherwise."""
    row = session.get(ProjectProposal, proposal_id)
    if row is None or not can_see(row, user):
        raise ProjectNotFoundError("Proposal not found")
    return row


def visible_proposals(
    session: Session,
    user: User,
    *,
    statuses: Sequence[str] = (),
    mine: bool = False,
    q: str | None = None,
) -> list[ProjectProposal]:
    """Return the proposals the caller may see, newest first."""
    stmt = select(ProjectProposal)
    if is_synthetic_admin(user):
        own: Any = col(ProjectProposal.proposer_id).is_(None)
    else:
        own = col(ProjectProposal.proposer_id) == user.id
    if mine or not is_writer(user):
        stmt = stmt.where(own)
    else:
        stmt = stmt.where(or_(own, col(ProjectProposal.status) != ProposalStatus.Draft.value))
    if statuses:
        stmt = stmt.where(col(ProjectProposal.status).in_(list(statuses)))
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                col(ProjectProposal.title).ilike(pattern),
                col(ProjectProposal.summary).ilike(pattern),
            )
        )
    rows = session.exec(stmt).all()
    return sorted(rows, key=lambda p: aware(p.updated_at), reverse=True)


def _text(value: Any, *, limit: int, required: bool = False, label: str = "") -> str | None:
    cleaned = (value or "").strip()
    if required and not cleaned:
        raise ProjectInputError(f"{label} is required")
    if len(cleaned) > limit:
        raise ProjectInputError(f"{label} is longer than {limit} characters")
    return cleaned or None


def _apply(session: Session, row: ProjectProposal, data: ProposalInput) -> None:
    if data.method_key is not UNSET:
        row.method_id = pick_method(session, data.method_key).id
    method = session.get(Method, row.method_id)
    if method is None:
        raise ProjectInputError("Method not found")
    _, definition = _published(session, method)
    if data.title is not UNSET:
        row.title = _text(data.title, limit=200, required=True, label="A title") or ""
    if data.summary is not UNSET:
        row.summary = _text(data.summary, limit=2000, label="The summary") or ""
    if data.division is not UNSET:
        row.division = _text(data.division, limit=120, label="The division")
    if data.business_owner_person_id is not UNSET or data.business_owner_name is not UNSET:
        person_id = (
            data.business_owner_person_id
            if data.business_owner_person_id is not UNSET
            else row.business_owner_person_id
        )
        if person_id is not None:
            person = session.get(Person, person_id)
            if person is None:
                raise ProjectInputError("The person does not exist")
            row.business_owner_person_id, row.business_owner_name = person.id, person.full_name
        else:
            row.business_owner_person_id = None
            if data.business_owner_name is not UNSET:
                row.business_owner_name = _text(
                    data.business_owner_name, limit=200, label="The business owner"
                )
    if data.suggested_track_key is not UNSET:
        row.suggested_track_key = data.suggested_track_key
    if row.suggested_track_key is not None and row.suggested_track_key not in {
        t.key for t in definition.tracks
    }:
        raise ProjectInputError(f"The method has no track '{row.suggested_track_key}'")
    if data.intake_answers is not UNSET:
        answers = dict(data.intake_answers or {})
        known = {q.key for q in definition.intake.questions} if definition.intake else set()
        unknown = sorted(set(answers) - known)
        if unknown:
            raise ProjectInputError(f"Unknown intake question(s): {', '.join(unknown)}")
        row.intake_answers = json.dumps(answers, sort_keys=True)
    if data.technology_id is not UNSET:
        row.technology_id = data.technology_id
        if data.technology_id is not None and session.get(Technology, data.technology_id) is None:
            raise ProjectInputError("Technology not found")
    if data.relevance is not UNSET:
        row.relevance = _text(data.relevance, limit=500, label="The relevance line")
    if row.technology_id is not None and not row.relevance:
        raise ProjectInputError("A line on relevance is required with a technology")
    if row.technology_id is None:
        row.relevance = None


def answers_of(row: ProjectProposal) -> dict[str, bool | None]:
    """Return the stored intake answers."""
    raw = loads(row.intake_answers)
    return {k: v if isinstance(v, bool) else None for k, v in raw.items()}


def create(session: Session, actor: User, data: ProposalInput) -> ProjectProposal:
    """Create a draft proposal for the caller."""
    if data.title is UNSET:
        raise ProjectInputError("A title is required")
    actor_id, actor_name = actor_snapshot(actor)
    method = pick_method(session, None if data.method_key is UNSET else data.method_key)
    row = ProjectProposal(
        method_id=method.id,
        title="",
        proposer_id=actor_id,
        proposer_name=actor_name,
    )
    _apply(session, row, data)
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def _own(row: ProjectProposal, actor: User) -> None:
    if not is_proposer(row, actor):
        raise ProjectForbiddenError("Only the proposer can do this")


def _touch(row: ProjectProposal) -> None:
    row.updated_at = now_utc()


def update(
    session: Session, row: ProjectProposal, actor: User, data: ProposalInput
) -> ProjectProposal:
    """Change the caller's own draft."""
    _own(row, actor)
    if row.status != ProposalStatus.Draft.value:
        raise ProjectConflictError("Only a draft can be edited")
    _apply(session, row, data)
    _touch(row)
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def _method_of(session: Session, row: ProjectProposal) -> Method:
    method = session.get(Method, row.method_id)
    if method is None:
        raise ProjectConflictError("The proposal's method no longer exists")
    return method


def submit(
    session: Session, row: ProjectProposal, actor: User, justification: str | None = None
) -> ProjectProposal:
    """Submit the caller's draft; a "stop" triage result needs a justification."""
    _own(row, actor)
    if row.status != ProposalStatus.Draft.value:
        raise ProjectConflictError("Only a draft can be submitted")
    if not row.title.strip():
        raise ProjectInputError("A title is required")
    result = triage(session, _method_of(session, row), answers_of(row))
    text = _text(justification, limit=2000, label="The justification")
    if result["kind"] == "stop" and text is None:
        raise ProjectInputError(
            "The triage result is 'stop'; a justification is needed to submit anyway"
        )
    row.computed_result = json.dumps(result, sort_keys=True)
    row.justification = text
    row.status = ProposalStatus.Submitted.value
    row.submitted_at = now_utc()
    _touch(row)
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def withdraw(
    session: Session, row: ProjectProposal, actor: User, reason: str | None = None
) -> ProjectProposal:
    """Withdraw the caller's draft or submitted proposal."""
    _own(row, actor)
    if row.status not in OPEN_STATUSES:
        raise ProjectConflictError("Only a draft or submitted proposal can be withdrawn")
    row.status = ProposalStatus.Withdrawn.value
    row.withdraw_reason = _text(reason, limit=2000, label="The reason")
    _touch(row)
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def successor(session: Session, row: ProjectProposal) -> ProjectProposal | None:
    """Return the proposal that resubmits ``row``, if any."""
    return session.exec(
        select(ProjectProposal).where(ProjectProposal.previous_id == row.id)
    ).first()


def resubmit(
    session: Session,
    row: ProjectProposal,
    actor: User,
    data: ProposalInput,
    *,
    justification: str | None = None,
    as_draft: bool = False,
) -> ProjectProposal:
    """Start a new proposal from a declined one; the declined one is kept."""
    _own(row, actor)
    if row.status != ProposalStatus.Declined.value:
        raise ProjectConflictError("Only a declined proposal can be resubmitted")
    if successor(session, row) is not None:
        raise ProjectConflictError("This proposal was already resubmitted")
    actor_id, actor_name = actor_snapshot(actor)
    fresh = ProjectProposal(
        method_id=row.method_id,
        title=row.title,
        summary=row.summary,
        division=row.division,
        business_owner_person_id=row.business_owner_person_id,
        business_owner_name=row.business_owner_name,
        suggested_track_key=row.suggested_track_key,
        intake_answers=row.intake_answers,
        technology_id=row.technology_id,
        relevance=row.relevance,
        proposer_id=actor_id,
        proposer_name=actor_name,
        previous_id=row.id,
    )
    _apply(session, fresh, data)
    session.add(fresh)
    session.flush()
    if as_draft:
        session.commit()
        session.refresh(fresh)
        return fresh
    return submit(session, fresh, actor, justification)


def default_final(row: ProjectProposal, method_key: str) -> dict[str, Any] | None:
    """Return the final result the computed triage result suggests, None for "stop"."""
    computed = loads(row.computed_result)
    kind = computed.get("kind", "none")
    if kind == "stop":
        return None
    if kind == "track":
        return {
            "kind": "track",
            "method_key": method_key,
            "track_key": computed.get("track_key"),
            "tracks": [],
        }
    if kind == "paired":
        return {
            "kind": "paired",
            "method_key": method_key,
            "track_key": None,
            "tracks": [t["key"] for t in computed.get("tracks", [])],
        }
    if kind == "method":
        return {
            "kind": "proceed",
            "method_key": computed.get("method_key") or method_key,
            "track_key": None,
            "tracks": [],
        }
    if kind == "proceed":
        return {
            "kind": "proceed",
            "method_key": method_key,
            "track_key": row.suggested_track_key,
            "tracks": [],
        }
    if row.suggested_track_key:
        return {
            "kind": "track",
            "method_key": method_key,
            "track_key": row.suggested_track_key,
            "tracks": [],
        }
    return {"kind": "proceed", "method_key": method_key, "track_key": None, "tracks": []}


def _same(final: Mapping[str, Any], default: Mapping[str, Any] | None) -> bool:
    if default is None:
        return False
    if final["kind"] != default["kind"] or final["method_key"] != default["method_key"]:
        return False
    if final["kind"] == "track":
        return bool(final["track_key"] == default["track_key"])
    if final["kind"] == "paired":
        return set(final["tracks"]) == set(default["tracks"])
    return True


def _final(
    session: Session, row: ProjectProposal, method: Method, data: AcceptInput
) -> tuple[dict[str, Any], MethodDefinition]:
    default = default_final(row, method.key)
    if data.kind is None and default is None:
        raise ProjectInputError(
            "The triage result is 'stop': choose what to create and give an override reason"
        )
    base = default or {"kind": data.kind, "method_key": method.key, "track_key": None, "tracks": []}
    kind = data.kind or base["kind"]
    method_key = data.method_key or base["method_key"]
    if data.track_key is not UNSET:
        track_key = data.track_key
    elif kind == base["kind"]:
        track_key = base["track_key"]
    else:
        track_key = row.suggested_track_key
    tracks = list(data.tracks) if data.tracks is not None else list(base["tracks"])
    target = pick_method(session, method_key)
    _, definition = _published(session, target)
    known = {t.key for t in definition.tracks}
    if kind == "track":
        if track_key is None:
            raise ProjectInputError("Choose a track")
        tracks = []
    elif kind == "paired":
        if len(tracks) != 2 or len(set(tracks)) != 2:
            raise ProjectInputError("A paired result needs two different tracks")
        track_key = None
    else:
        tracks = []
    for key in [track_key, *tracks]:
        if key is not None and key not in known:
            raise ProjectInputError(f"Method '{target.key}' has no track '{key}'")
    final = {"kind": kind, "method_key": target.key, "track_key": track_key, "tracks": tracks}
    final["overridden"] = not _same(final, default)
    return final, definition


def _owner_account(session: Session, row: ProjectProposal) -> User | None:
    if row.proposer_id is None:
        return None
    user = session.get(User, row.proposer_id)
    if user is None or not is_internal_user(user) or is_synthetic_admin(user):
        return None
    return user


def accept(
    session: Session, row: ProjectProposal, actor: User, data: AcceptInput
) -> ProjectProposal:
    """Accept a submitted proposal and create its project(s) with the proposer as owner.

    The status flips through a conditional update first, so of two concurrent
    callers only the one that moved the proposal from submitted creates projects.

    Raises
    ------
    ProjectForbiddenError
        The caller is not a writer or admin, or is the proposer and not an admin.
    ProjectConflictError
        The proposal is not submitted.
    ProjectInputError
        A stop result without a chosen kind, an override without a reason,
        an unknown method or track, or a paired result without two tracks.
    """
    if not is_writer(actor):
        raise ProjectForbiddenError("Only writers and admins can accept proposals")
    if is_proposer(row, actor) and not is_admin(actor):
        raise ProjectForbiddenError("You cannot accept your own proposal")
    if row.status != ProposalStatus.Submitted.value:
        raise ProjectConflictError("Only a submitted proposal can be accepted")
    method = _method_of(session, row)
    final, _ = _final(session, row, method, data)
    reason = _text(data.override_reason, limit=2000, label="The override reason")
    if final["overridden"] and reason is None:
        raise ProjectInputError("Accepting a result other than the triage result needs a reason")
    owner = _owner_account(session, row)
    tracks: list[str | None] = (
        list(final["tracks"]) if final["kind"] == "paired" else [final["track_key"]]
    )
    technologies = (
        (TechnologyInput(row.technology_id, row.relevance or ""),)
        if row.technology_id is not None
        else ()
    )
    _, actor_name = actor_snapshot(actor)
    claimed = session.exec(
        sql_update(ProjectProposal)
        .where(col(ProjectProposal.id) == row.id)
        .where(col(ProjectProposal.status) == ProposalStatus.Submitted.value)
        .values(status=ProposalStatus.Accepted.value)
    )
    if claimed.rowcount != 1:
        session.rollback()
        raise ProjectConflictError("Only a submitted proposal can be accepted")
    created: list[Project] = []
    for track in tracks:
        project = create_project(
            session,
            actor,
            ProjectInput(
                title=row.title,
                summary=row.summary,
                method_key=final["method_key"],
                track_key=track,
                division=row.division,
                business_owner_person_id=row.business_owner_person_id,
                business_owner_name=row.business_owner_name,
                technologies=technologies,
            ),
            owner=owner,
            registrant=(owner.id if owner else None, row.proposer_name),
            commit=False,
        )
        add_event(
            session,
            project,
            actor,
            "created_from_proposal",
            f"Accepted from proposal by {actor_name}, proposed by {row.proposer_name}",
            {
                "proposal_id": str(row.id),
                "proposer": row.proposer_name,
                "accepted_by": actor_name,
                "overridden": final["overridden"],
                "owner_granted": owner is not None,
            },
        )
        created.append(project)
    if len(created) == 2:
        first, second = created
        actor_id, _ = actor_snapshot(actor)
        session.add(
            ProjectRelation(
                from_project_id=first.id,
                to_project_id=second.id,
                kind=RelationKind.Paired.value,
                note="Created together from one proposal",
                created_by_id=actor_id,
                created_by_name=actor_name,
            )
        )
        add_event(
            session,
            first,
            actor,
            "relation_added",
            f"Related to {second.identifier} (paired)",
            {"to": second.identifier, "kind": RelationKind.Paired.value},
        )
    actor_id, _ = actor_snapshot(actor)
    row.status = ProposalStatus.Accepted.value
    row.final_result = json.dumps(final, sort_keys=True)
    row.override_reason = reason
    row.decided_at = now_utc()
    row.decided_by_id = actor_id
    row.decided_by_name = actor_name
    row.project_id = created[0].id
    row.second_project_id = created[1].id if len(created) > 1 else None
    _touch(row)
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def decline(session: Session, row: ProjectProposal, actor: User, reason: str) -> ProjectProposal:
    """Decline a submitted proposal with a required reason (writers and admins)."""
    if not is_writer(actor):
        raise ProjectForbiddenError("Only writers and admins can decline proposals")
    if row.status != ProposalStatus.Submitted.value:
        raise ProjectConflictError("Only a submitted proposal can be declined")
    text = _text(reason, limit=2000, required=True, label="A reason")
    actor_id, actor_name = actor_snapshot(actor)
    row.status = ProposalStatus.Declined.value
    row.decline_reason = text
    row.decided_at = now_utc()
    row.decided_by_id = actor_id
    row.decided_by_name = actor_name
    _touch(row)
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def proposal_dicts(
    session: Session, rows: Sequence[ProjectProposal], user: User | None
) -> list[dict[str, Any]]:
    """Return proposals as the API shows them, with the caller's permissions."""
    if not rows:
        return []
    methods = {m.id: m for m in session.exec(select(Method)).all()}
    definitions: dict[uuid.UUID, MethodDefinition | None] = {}
    project_ids = {i for r in rows for i in (r.project_id, r.second_project_id) if i}
    identifiers = (
        {
            p.id: p.identifier
            for p in session.exec(select(Project).where(col(Project.id).in_(project_ids))).all()
        }
        if project_ids
        else {}
    )
    row_ids = [r.id for r in rows]
    successors = {
        s.previous_id: s.id
        for s in session.exec(
            select(ProjectProposal).where(col(ProjectProposal.previous_id).in_(row_ids))
        ).all()
    }
    result = []
    for row in rows:
        method = methods.get(row.method_id)
        if row.method_id not in definitions:
            version = published_of(session, method) if method is not None else None
            definitions[row.method_id] = stored_definition(version) if version else None
        definition = definitions[row.method_id]
        technology = None
        if row.technology_id is not None:
            tech = session.get(Technology, row.technology_id)
            topic = session.get(Topic, tech.topic_id) if tech is not None else None
            if tech is not None and topic is not None:
                technology = {
                    "technology_id": tech.id,
                    "name": topic.canonical_name,
                    "topic_slug": topic.slug,
                    "relevance": row.relevance or "",
                }
        own = is_proposer(row, user)
        writer = is_writer(user)
        status = row.status
        computed = loads(row.computed_result) or None
        if computed is None and status == ProposalStatus.Draft.value and method is not None:
            try:
                computed = triage(session, method, answers_of(row))
            except ProjectConflictError:
                computed = None
        result.append(
            {
                "id": row.id,
                "status": status,
                "method_key": method.key if method else None,
                "method_name": method.name if method else None,
                "title": row.title,
                "summary": row.summary,
                "division": row.division,
                "business_owner": (
                    {"person_id": row.business_owner_person_id, "name": row.business_owner_name}
                    if row.business_owner_name
                    else None
                ),
                "suggested_track_key": row.suggested_track_key,
                "suggested_track_label": _track_label(definition, row.suggested_track_key),
                "intake_answers": answers_of(row),
                "computed_result": computed,
                "justification": row.justification,
                "final_result": loads(row.final_result) or None,
                "override_reason": row.override_reason,
                "proposer": {"user_id": row.proposer_id, "name": row.proposer_name or ""},
                "technology": technology,
                "submitted_at": aware_or_none(row.submitted_at),
                "decided_at": aware_or_none(row.decided_at),
                "decided_by_name": row.decided_by_name,
                "decline_reason": row.decline_reason,
                "withdraw_reason": row.withdraw_reason,
                "project_identifier": identifiers.get(row.project_id) if row.project_id else None,
                "second_project_identifier": (
                    identifiers.get(row.second_project_id) if row.second_project_id else None
                ),
                "previous_id": row.previous_id,
                "next_id": successors.get(row.id),
                "created_at": aware(row.created_at),
                "updated_at": aware(row.updated_at),
                "permissions": {
                    "can_edit": own and status == ProposalStatus.Draft.value,
                    "can_submit": own and status == ProposalStatus.Draft.value,
                    "can_withdraw": own and status in OPEN_STATUSES,
                    "can_resubmit": own
                    and status == ProposalStatus.Declined.value
                    and row.id not in successors,
                    "can_accept": writer
                    and status == ProposalStatus.Submitted.value
                    and (not own or is_admin(user)),
                    "can_decline": writer and status == ProposalStatus.Submitted.value,
                },
            }
        )
    return result


def proposal_dict(session: Session, row: ProjectProposal, user: User | None) -> dict[str, Any]:
    """Return one proposal as the API shows it."""
    return proposal_dicts(session, [row], user)[0]


def to_validate(session: Session, user: User) -> list[ProjectProposal]:
    """Submitted proposals the caller may accept: writers others', admins all."""
    if not is_writer(user):
        return []
    rows = session.exec(
        select(ProjectProposal).where(ProjectProposal.status == ProposalStatus.Submitted.value)
    ).all()
    allowed = [r for r in rows if is_admin(user) or not is_proposer(r, user)]
    return sorted(allowed, key=lambda r: aware(r.submitted_at or r.created_at))


def my_open(session: Session, user: User) -> list[ProjectProposal]:
    """The caller's drafts, submitted proposals and declined ones not yet resubmitted."""
    mine = visible_proposals(session, user, mine=True)
    resubmitted = {r.previous_id for r in mine if r.previous_id is not None}
    return [
        r
        for r in mine
        if r.status in OPEN_STATUSES
        or (r.status == ProposalStatus.Declined.value and r.id not in resubmitted)
    ]
