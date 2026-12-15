"""Project proposals: triage, the proposer's draft and submission, and validation.

A funnel reader may propose a project unless the method's intake lets only
writers start one. A proposal is visible to its proposer and, once submitted,
to writers and admins. In a method with ``validated`` intake a writer or admin
accepts it, which creates the project (or two paired projects) with the
proposer as owner, or declines it with a reason; the triage result is advice
there: a proposal can be submitted whatever the result (a "stop" needs a
justification), and the validator may override it with a reason. In a method
with ``direct`` intake submitting creates the project(s) at once, and a "stop"
result refuses the submission with its advice.
"""

import json
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import delete as sql_delete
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
from app.schemas.method import MethodDefinition, MethodField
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
    refuse_naming_self,
)
from app.time_utils import now_utc

UNSET: Any = object()
DIVISION_FIELD_KEY = "division"
OPEN_STATUSES = (ProposalStatus.Draft.value, ProposalStatus.Submitted.value)
DELETABLE_STATUSES = (*OPEN_STATUSES, ProposalStatus.Withdrawn.value)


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
    seen_updated_at: datetime | None = None


def _published(session: Session, method: Method) -> tuple[MethodVersion, MethodDefinition]:
    version = published_of(session, method)
    if version is None or method.archived_at is not None:
        raise ProjectConflictError(f"Method '{method.key}' has no published version")
    return version, stored_definition(version)


def intake_mode(definition: MethodDefinition | None) -> str:
    """Return ``direct`` or ``validated``; a method without intake is validated."""
    return definition.intake.mode if definition and definition.intake else "validated"


def who_may_start(definition: MethodDefinition | None) -> str:
    """Return ``reader`` or ``writer``; a method without intake lets readers start."""
    return definition.intake.who_may_start if definition and definition.intake else "reader"


def may_start(definition: MethodDefinition | None, user: User | None) -> bool:
    """Whether ``user`` may propose or start a project in the method."""
    return who_may_start(definition) == "reader" or is_writer(user)


def _require_may_start(method: Method, definition: MethodDefinition, user: User) -> None:
    """Raise ProjectForbiddenError when ``user`` may not start a project in the method."""
    if not may_start(definition, user):
        raise ProjectForbiddenError(
            f"Only writers and admins can start a project in '{method.name}'"
        )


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


def division_field(definition: MethodDefinition | None) -> MethodField | None:
    """Return the method's select field with key ``division``, or None."""
    if definition is None:
        return None
    for field in definition.fields:
        if field.key == DIVISION_FIELD_KEY and field.type == "select" and field.options:
            return field
    return None


def _division_label(field: MethodField, value: str) -> str:
    """Return the option label for an option key or label; raise for anything else."""
    for option in field.options:
        if value in (option.key, option.label):
            return option.label
    raise ProjectInputError(
        f"The division must be one of: {', '.join(o.label for o in field.options)}"
    )


def _division_values(definition: MethodDefinition, division: str | None) -> dict[str, str]:
    """Return the method field value that matches the stored division label, or nothing."""
    field = division_field(definition)
    if field is None or division is None:
        return {}
    for option in field.options:
        if option.label == division:
            return {DIVISION_FIELD_KEY: option.key}
    return {}


def _division_field_dict(definition: MethodDefinition) -> dict[str, Any] | None:
    """Return the division field's label, help and options for the intake form, or None."""
    field = division_field(definition)
    if field is None:
        return None
    return {
        "label": field.label,
        "help": field.help,
        "options": [{"key": o.key, "label": o.label} for o in field.options],
    }


def intake_methods(session: Session, user: User | None) -> list[dict[str, Any]]:
    """Return the published methods with their tracks, intake questions and intake settings.

    ``can_start`` tells whether ``user`` may propose (validated) or start
    (direct) a project in the method.
    """
    rows = []
    for method, version in published_methods(session):
        definition = stored_definition(version)
        rows.append(
            {
                "key": method.key,
                "name": method.name,
                "item_word": definition.settings.item_word,
                "mode": intake_mode(definition),
                "who_may_start": who_may_start(definition),
                "can_start": may_start(definition, user),
                "tracks": [{"key": t.key, "label": t.label} for t in definition.tracks],
                "division_field": _division_field_dict(definition),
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


def _apply(
    session: Session, row: ProjectProposal, data: ProposalInput
) -> tuple[Method, MethodDefinition]:
    """Validate and copy the given fields onto ``row``; return its method and definition."""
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
        division = _text(data.division, limit=120, label="The division")
        field = division_field(definition)
        keep = division is not None and division == row.division
        row.division = (
            _division_label(field, division) if field and division and not keep else division
        )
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
    return method, definition


def answers_of(row: ProjectProposal) -> dict[str, bool | None]:
    """Return the stored intake answers."""
    raw = loads(row.intake_answers)
    return {k: v if isinstance(v, bool) else None for k, v in raw.items()}


def create(session: Session, actor: User, data: ProposalInput) -> ProjectProposal:
    """Create a draft proposal for the caller.

    Raises
    ------
    ProjectForbiddenError
        The method lets only writers and admins start a project and the caller is a reader.
    """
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
    method, definition = _apply(session, row, data)
    _require_may_start(method, definition, actor)
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def _own(row: ProjectProposal, actor: User) -> None:
    if not is_proposer(row, actor):
        raise ProjectForbiddenError("Only the proposer can do this")


def _touch(row: ProjectProposal) -> None:
    row.updated_at = now_utc()


def _claim_status(
    session: Session, row: ProjectProposal, allowed: Sequence[str], message: str
) -> None:
    """Lock ``row`` for this transaction while its stored status is still the one read.

    A conditional update on the status, so a change committed meanwhile by
    another session (submitted, accepted, declined, withdrawn) is refused
    instead of overwritten.

    Raises
    ------
    ProjectConflictError
        With ``message`` when the status is not in ``allowed`` or changed underneath.
    """
    if row.status not in allowed:
        raise ProjectConflictError(message)
    claimed = session.exec(
        sql_update(ProjectProposal)
        .where(col(ProjectProposal.id) == row.id)
        .where(col(ProjectProposal.status) == row.status)
        .values(updated_at=now_utc())
        .execution_options(synchronize_session=False)
    )
    if claimed.rowcount != 1:
        session.rollback()
        raise ProjectConflictError(f"{message}; it changed meanwhile, reload it")


def _require_justified(result: Mapping[str, Any], justification: str | None) -> None:
    """Raise ProjectInputError for a "stop" result without a justification."""
    if result["kind"] == "stop" and justification is None:
        raise ProjectInputError(
            "The triage result is 'stop'; a justification is needed to submit anyway"
        )


def update(
    session: Session,
    row: ProjectProposal,
    actor: User,
    data: ProposalInput,
    *,
    justification: Any = UNSET,
) -> ProjectProposal:
    """Change the caller's own draft or submitted proposal.

    A submitted proposal stays submitted: its triage result is computed again,
    ``edited_at`` is set, and a "stop" result needs a justification (the
    stored one, or ``justification`` when given).

    Raises
    ------
    ProjectForbiddenError
        The caller is not the proposer, or moves the proposal to a method in
        which they may not start a project.
    ProjectConflictError
        The proposal is accepted, declined or withdrawn, also when that
        happened in another session after it was read.
    """
    _own(row, actor)
    _claim_status(session, row, OPEN_STATUSES, "Only a draft or submitted proposal can be edited")
    previous_method_id = row.method_id
    method, definition = _apply(session, row, data)
    if row.method_id != previous_method_id:
        _require_may_start(method, definition, actor)
    if row.status == ProposalStatus.Submitted.value:
        if not row.title.strip():
            raise ProjectInputError("A title is required")
        if justification is not UNSET:
            row.justification = _text(justification, limit=2000, label="The justification")
        result = triage(session, method, answers_of(row))
        _require_justified(result, row.justification)
        row.computed_result = json.dumps(result, sort_keys=True)
        row.edited_at = now_utc()
    _touch(row)
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def delete(session: Session, row: ProjectProposal, actor: User) -> None:
    """Delete the caller's own draft, submitted or withdrawn proposal.

    A proposal that resubmits it forgets the link back to it.

    Raises
    ------
    ProjectForbiddenError
        The caller is not the proposer.
    ProjectConflictError
        The proposal is accepted or declined; those stay as the record. Also
        when it was accepted or declined in another session after it was read.
    """
    _own(row, actor)
    message = "An accepted or declined proposal cannot be deleted"
    if row.status not in DELETABLE_STATUSES:
        raise ProjectConflictError(message)
    session.exec(
        sql_update(ProjectProposal)
        .where(col(ProjectProposal.previous_id) == row.id)
        .values(previous_id=None)
    )
    deleted = session.exec(
        sql_delete(ProjectProposal)
        .where(col(ProjectProposal.id) == row.id)
        .where(col(ProjectProposal.status).in_(DELETABLE_STATUSES))
        .execution_options(synchronize_session=False)
    )
    if deleted.rowcount != 1:
        session.rollback()
        raise ProjectConflictError(f"{message}; it changed meanwhile, reload it")
    session.expunge(row)
    session.commit()


def _method_of(session: Session, row: ProjectProposal) -> Method:
    method = session.get(Method, row.method_id)
    if method is None:
        raise ProjectConflictError("The proposal's method no longer exists")
    return method


def _refuse_unanswered(result: Mapping[str, Any]) -> None:
    """Raise ProjectInputError when intake questions are unanswered (direct intake)."""
    missing = len(result.get("missing") or [])
    if not missing:
        return
    noun = "question is" if missing == 1 else "questions are"
    raise ProjectInputError(
        f"{missing} intake {noun} unanswered; answer every question to start a project"
    )


def _refuse_stop(result: Mapping[str, Any]) -> None:
    """Raise ProjectInputError with the result's advice for a "stop" in direct intake."""
    if result["kind"] != "stop":
        return
    label = result.get("label") or "stop"
    advice = (result.get("advice") or "").strip()
    message = f"The triage result '{label}' does not start a project."
    raise ProjectInputError(f"{message} {advice}" if advice else message)


def _direct_target(
    session: Session, row: ProjectProposal, method: Method, actor: User, result: Mapping[str, Any]
) -> dict[str, Any] | None:
    """Store the triage result on ``row`` and return the final result a direct start creates.

    Returns
    -------
    dict or None
        The final result, or None when it hands over to a method with
        validated intake: nobody may skip that method's validation, so the
        proposal is submitted for it instead.

    Raises
    ------
    ProjectInputError
        Unanswered intake questions, a "stop" result, or a result that hands
        over to a method that is not published or is archived.
    ProjectForbiddenError
        The caller may not start a project in the method handed over to.
    """
    _refuse_unanswered(result)
    _refuse_stop(result)
    if result["kind"] == "method" and result["method_name"] is None:
        raise ProjectInputError(
            f"The triage result '{result.get('label') or result['method_key']}' hands over to "
            f"method '{result['method_key']}', which is not published; no project can be started"
        )
    row.computed_result = json.dumps(dict(result), sort_keys=True)
    final, definition = _final(session, row, method, AcceptInput())
    if final["method_key"] != method.key:
        if intake_mode(definition) == "validated":
            return None
        target = pick_method(session, final["method_key"])
        _require_may_start(target, definition, actor)
    final["direct"] = True
    return final


def submit(
    session: Session, row: ProjectProposal, actor: User, justification: str | None = None
) -> ProjectProposal:
    """Submit the caller's draft.

    In a method with validated intake the proposal waits for validation and a
    "stop" triage result needs a justification. In a method with direct
    intake the proposal is accepted at once and its project(s) are created
    with the caller as owner; unanswered intake questions are refused, and so
    is a "stop" result, with its advice. A direct result that hands over to a
    method with validated intake waits for validation like a validated submit.

    Raises
    ------
    ProjectForbiddenError
        The caller is not the proposer, or may not start a project in the method.
    ProjectConflictError
        The proposal is not a draft (also when a concurrent submit won), or its
        method has no published version.
    ProjectInputError
        No title, a "stop" result without justification (validated) or at all
        (direct), unanswered intake questions (direct), or a hand-over to a
        method that cannot be started.
    """
    _own(row, actor)
    if row.status != ProposalStatus.Draft.value:
        raise ProjectConflictError("Only a draft can be submitted")
    if not row.title.strip():
        raise ProjectInputError("A title is required")
    method = _method_of(session, row)
    _, definition = _published(session, method)
    _require_may_start(method, definition, actor)
    result = triage(session, method, answers_of(row))
    text = _text(justification, limit=2000, label="The justification")
    if intake_mode(definition) == "direct":
        final = _direct_target(session, row, method, actor, result)
        if final is not None:
            return _start_directly(session, row, actor, final, text)
    _require_justified(result, text)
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
    _claim_status(
        session, row, OPEN_STATUSES, "Only a draft or submitted proposal can be withdrawn"
    )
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
    """Start a new proposal from a declined one; the declined one is kept.

    Unless ``as_draft``, the new proposal is submitted as :func:`submit`
    does, which in a method with direct intake starts its project(s).
    """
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
    method, definition = _apply(session, fresh, data)
    _require_may_start(method, definition, actor)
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
        The proposal is not submitted, or changed after the caller saw it
        (``data.seen_updated_at``).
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
    if data.seen_updated_at is not None and aware(data.seen_updated_at) != aware(row.updated_at):
        raise ProjectConflictError("The proposal changed since you opened it; review it again")
    method = _method_of(session, row)
    final, _ = _final(session, row, method, data)
    reason = _text(data.override_reason, limit=2000, label="The override reason")
    if final["overridden"] and reason is None:
        raise ProjectInputError("Accepting a result other than the triage result needs a reason")
    _, actor_name = actor_snapshot(actor)
    _create_projects(
        session,
        row,
        actor,
        final,
        claim_from=ProposalStatus.Submitted.value,
        conflict="Only a submitted proposal can be accepted",
        summary=f"Accepted from proposal by {actor_name}, proposed by {row.proposer_name}",
        detail={"accepted_by": actor_name, "overridden": final["overridden"]},
    )
    actor_id, _ = actor_snapshot(actor)
    row.override_reason = reason
    row.decided_by_id = actor_id
    row.decided_by_name = actor_name
    _touch(row)
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def _create_projects(
    session: Session,
    row: ProjectProposal,
    actor: User,
    final: Mapping[str, Any],
    *,
    claim_from: str,
    conflict: str,
    summary: str,
    detail: Mapping[str, Any],
    allow_reader: bool = False,
) -> list[Project]:
    """Accept ``row`` and create the project(s) of its final result; nothing is committed.

    The proposal moves from ``claim_from`` to accepted through a conditional
    update first, so of two concurrent callers only the one that moved it
    creates projects. Each project gets the proposer as owner, the proposal's
    division, business owner and technology link, and a "created_from_proposal"
    event; a paired result creates two projects related as paired.

    Parameters
    ----------
    final
        The final result: ``kind``, ``method_key``, ``track_key`` and ``tracks``.
    claim_from
        The status the proposal must still have in the database.
    conflict
        Message of the ProjectConflictError raised when the claim fails.
    summary, detail
        Summary and extra detail of the "created_from_proposal" event.
    allow_reader
        Let a reader ``actor`` create the projects (direct intake).

    Returns
    -------
    list[Project]
        The created project, or the two paired ones.
    """
    owner = _owner_account(session, row)
    _, target_definition = _published(session, pick_method(session, final["method_key"]))
    if owner is not None and not is_admin(owner):
        refuse_naming_self(session, target_definition, owner, row.business_owner_person_id)
    division_values = _division_values(target_definition, row.division)
    tracks: list[str | None] = (
        list(final["tracks"]) if final["kind"] == "paired" else [final["track_key"]]
    )
    technologies = (
        (TechnologyInput(row.technology_id, row.relevance or ""),)
        if row.technology_id is not None
        else ()
    )
    actor_id, actor_name = actor_snapshot(actor)
    claimed = session.exec(
        sql_update(ProjectProposal)
        .where(col(ProjectProposal.id) == row.id)
        .where(col(ProjectProposal.status) == claim_from)
        .values(status=ProposalStatus.Accepted.value)
    )
    if claimed.rowcount != 1:
        session.rollback()
        raise ProjectConflictError(conflict)
    created: list[Project] = []
    try:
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
                    field_values=division_values,
                    business_owner_person_id=row.business_owner_person_id,
                    business_owner_name=row.business_owner_name,
                    technologies=technologies,
                ),
                owner=owner,
                registrant=(owner.id if owner else None, row.proposer_name),
                commit=False,
                allow_reader=allow_reader,
            )
            add_event(
                session,
                project,
                actor,
                "created_from_proposal",
                summary,
                {
                    "proposal_id": str(row.id),
                    "proposer": row.proposer_name,
                    **detail,
                    "owner_granted": owner is not None,
                },
            )
            created.append(project)
        if len(created) == 2:
            first, second = created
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
    except Exception:
        session.rollback()
        raise
    row.status = ProposalStatus.Accepted.value
    row.final_result = json.dumps(dict(final), sort_keys=True)
    row.decided_at = now_utc()
    row.project_id = created[0].id
    row.second_project_id = created[1].id if len(created) > 1 else None
    return created


def _start_directly(
    session: Session,
    row: ProjectProposal,
    actor: User,
    final: Mapping[str, Any],
    justification: str | None,
) -> ProjectProposal:
    """Submit and accept the caller's draft at once, creating its project(s) (direct intake).

    No one validates it, so the decider stays empty and ``final``, from
    :func:`_direct_target`, carries ``direct: true``.
    """
    _create_projects(
        session,
        row,
        actor,
        final,
        claim_from=ProposalStatus.Draft.value,
        conflict="Only a draft can be submitted",
        summary=f"Started directly from a proposal by {row.proposer_name}",
        detail={"direct": True},
        allow_reader=True,
    )
    now = now_utc()
    row.justification = justification
    row.submitted_at = now
    row.decided_at = now
    row.decided_by_id = None
    row.decided_by_name = None
    _touch(row)
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def decline(session: Session, row: ProjectProposal, actor: User, reason: str) -> ProjectProposal:
    """Decline a submitted proposal with a required reason (writers and admins)."""
    if not is_writer(actor):
        raise ProjectForbiddenError("Only writers and admins can decline proposals")
    text = _text(reason, limit=2000, required=True, label="A reason")
    _claim_status(
        session,
        row,
        (ProposalStatus.Submitted.value,),
        "Only a submitted proposal can be declined",
    )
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
        final = loads(row.final_result) or None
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
                "final_result": final,
                "direct": bool(final and final.get("direct")),
                "override_reason": row.override_reason,
                "proposer": {"user_id": row.proposer_id, "name": row.proposer_name or ""},
                "technology": technology,
                "submitted_at": aware_or_none(row.submitted_at),
                "edited_at": aware_or_none(row.edited_at),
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
                    "can_edit": own and status in OPEN_STATUSES,
                    "can_submit": own
                    and status == ProposalStatus.Draft.value
                    and (definition is None or may_start(definition, user)),
                    "can_withdraw": own and status in OPEN_STATUSES,
                    "can_delete": own and status in DELETABLE_STATUSES,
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
