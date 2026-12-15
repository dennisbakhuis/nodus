"""Authority decisions: submitting a checkpoint, who may decide, recording results, sessions.

An editor submits a checkpoint whose rule is ``authority_decides``: an open
attempt is stored with a recommendation, evidence links, a target date and a
frozen snapshot of the phase, and one pending review per authority. Each
authority then records its own result once; the attempt closes as soon as one
result does not pass or all have recorded, and the worst result is applied
with the same effects as a directly recorded decision.

Who may record for an authority:

- a team authority: members of the team bound to it for the project's method,
  except members who hold an owner or editor grant on the project (unless the
  method allows editor approval); unbound means only an admin;
- a role authority: holders of the role on the project with a linked account;
  when the holders have no account, a writer or admin records on their behalf;
- an admin who is not a decider records an administrative override.
"""

import json
import uuid
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, select

from app import time_utils
from app.auth import is_internal_user
from app.models.decision import CheckpointReview, DecisionSession, ReviewStatus
from app.models.method import AuthorityBinding
from app.models.person import Person
from app.models.project import (
    PROJECT_RECORD_TYPE,
    ActionStatus,
    AttemptKind,
    AttemptStatus,
    CheckpointAttempt,
    Project,
    ProjectAction,
    ProjectRoleAssignment,
    ProjectStatus,
)
from app.models.team import Team, TeamMember
from app.models.user import User
from app.schemas.method import Checkpoint, MethodDefinition, Outcome, Phase
from app.services import grants
from app.services import project_checkpoints as checkpoints
from app.services.grants import actor_snapshot
from app.services.method_logic import PASS_EFFECTS, add_working_days, steps_for
from app.services.method_migration import upgrade_if_possible
from app.services.project_checkpoints import (
    AUTHORITY_RULE,
    DecisionInput,
    add_decision_actions,
    applicable_checkpoints,
    apply_effect,
    authority_label,
    criteria_record,
    find_checkpoint,
    next_attempt_no,
    require_not_blocked,
    validate_outcome,
)
from app.services.project_next_step import checkpoint_readiness
from app.services.projects import (
    BUSINESS_OWNER_ROLE_KEYS,
    END_STATUSES,
    SOURCE_MANUAL,
    Definitions,
    ProjectConflictError,
    ProjectForbiddenError,
    ProjectInputError,
    ProjectNotFoundError,
    add_event,
    aware,
    check_url,
    display_value,
    dumps,
    is_admin,
    is_writer,
    loads,
    phase_label,
    phase_of,
    require_editor,
    step_states,
    void_open_attempts,
)
from app.services.teams import MemberDisplay, team_members
from app.time_utils import now_utc

TEAM_KIND = "team"
ROLE_KIND = "role"
SEVERITY = {"stop": 5, "return": 4, "hold": 3, "stay": 2, "advance": 1, "complete": 1}
MAX_EVIDENCE = 20
WINDOW_RULE = "objection_window"
DEFAULT_WAIT_DAYS = 5

MODE_MEMBER = "member"
MODE_ROLE_HOLDER = "role_holder"
MODE_ON_BEHALF = "on_behalf"
MODE_ADMIN = "admin_override"


@dataclass(frozen=True, slots=True)
class EvidenceLink:
    """A link to evidence submitted with a checkpoint."""

    label: str
    url: str


@dataclass
class AuthorityInfo:
    """Who stands behind one authority of a checkpoint, for one project."""

    key: str
    label: str
    kind: str
    role_key: str | None = None
    team: Team | None = None
    members: list[MemberDisplay] = field(default_factory=list)
    member_ids: frozenset[uuid.UUID] = frozenset()
    holders: list[tuple[str, uuid.UUID | None]] = field(default_factory=list)
    note: str | None = None

    @property
    def bound(self) -> bool:
        """A team is bound (team authority), or someone holds the role (role authority)."""
        return self.team is not None if self.kind == TEAM_KIND else bool(self.holders)

    @property
    def holder_ids(self) -> frozenset[uuid.UUID]:
        """Accounts of the role holders that have one."""
        return frozenset(user_id for _, user_id in self.holders if user_id is not None)


@dataclass(frozen=True, slots=True)
class DecideAs:
    """One way the caller may record a result: for which authority, and how."""

    authority_key: str
    mode: str


def _active_internal_ids(session: Session, user_ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
    ids = list(set(user_ids))
    if not ids:
        return set()
    users = session.exec(select(User).where(col(User.id).in_(ids))).all()
    return {u.id for u in users if is_internal_user(u)}


def _bindings(session: Session, method_id: uuid.UUID) -> dict[str, uuid.UUID]:
    rows = session.exec(
        select(AuthorityBinding).where(AuthorityBinding.method_id == method_id)
    ).all()
    return {row.authority_key: row.team_id for row in rows}


def role_holders(
    session: Session, project: Project, role_key: str | None
) -> list[tuple[str, uuid.UUID | None]]:
    """Return the holders of ``role_key`` on the project, earliest assigned first.

    A holder named by account or by a person linked to an account carries that
    account's id while it is an active internal account, otherwise None. A
    business-owner role without rows falls back to the header business owner.

    Returns
    -------
    list of tuple
        ``(name, user_id)`` per holder; ``user_id`` is None when the holder
        cannot decide in person.
    """
    if role_key is None:
        return []
    rows = session.exec(
        select(ProjectRoleAssignment)
        .where(ProjectRoleAssignment.project_id == project.id)
        .where(ProjectRoleAssignment.role_key == role_key)
    ).all()
    raw: list[tuple[str, uuid.UUID | None]] = []
    for row in sorted(rows, key=lambda r: aware(r.created_at)):
        user_id = row.user_id
        if user_id is None and row.person_id is not None:
            person = session.get(Person, row.person_id)
            user_id = person.user_id if person is not None else None
        raw.append((row.name, user_id))
    if not raw and role_key in BUSINESS_OWNER_ROLE_KEYS and project.business_owner_name:
        user_id = None
        if project.business_owner_person_id is not None:
            person = session.get(Person, project.business_owner_person_id)
            user_id = person.user_id if person is not None else None
        raw.append((project.business_owner_name, user_id))
    usable = _active_internal_ids(session, (u for _, u in raw if u is not None))
    return [(name, user_id if user_id in usable else None) for name, user_id in raw]


def authority_infos(
    session: Session,
    project: Project,
    definition: MethodDefinition,
    checkpoint: Checkpoint,
    keys: Sequence[str] | None = None,
) -> list[AuthorityInfo]:
    """Return who stands behind each authority of the checkpoint for this project.

    ``keys`` replaces the checkpoint's own authorities, for attempts reviewed by
    the authorities a self-assessment names.
    """
    authorities = {a.key: a for a in definition.authorities}
    bound = _bindings(session, project.method_id)
    result: list[AuthorityInfo] = []
    for key in checkpoint.authorities if keys is None else keys:
        authority = authorities.get(key)
        kind = authority.kind if authority is not None else TEAM_KIND
        info = AuthorityInfo(
            key=key,
            label=authority.label if authority is not None else key,
            kind=kind,
            role_key=authority.role_key if authority is not None else None,
        )
        if kind == TEAM_KIND:
            team = session.get(Team, bound[key]) if key in bound else None
            info.team = team
            if team is None:
                info.note = f"'{info.label}' is not bound to a team: only an admin can decide"
            else:
                info.members = team_members(session, team)
                member_rows = session.exec(
                    select(TeamMember.user_id).where(TeamMember.team_id == team.id)
                ).all()
                info.member_ids = frozenset(_active_internal_ids(session, member_rows))
                if not info.member_ids:
                    info.note = f"Team '{team.name}' has no members: only an admin can decide"
        else:
            info.holders = role_holders(session, project, info.role_key)
            if not info.holders:
                info.note = (
                    f"Nobody holds the role for '{info.label}' on this project: "
                    "only an admin can decide"
                )
            elif not info.holder_ids:
                info.note = (
                    f"{', '.join(name for name, _ in info.holders)} has no account: "
                    "a writer or admin can record the decision on their behalf"
                )
        result.append(info)
    return result


def decide_options(
    session: Session,
    project: Project,
    definition: MethodDefinition,
    infos: Sequence[AuthorityInfo],
    user: User | None,
    pending: Iterable[str] | None = None,
) -> tuple[list[DecideAs], str | None]:
    """Return how ``user`` may record for each (pending) authority, and why they are excluded.

    An owner or editor of the project may not decide for a team they belong to,
    nor record a decision on behalf of a role holder without an account, unless
    the method's ``allow_editor_approval`` is set; an admin still may.

    Parameters
    ----------
    pending
        Authority keys still open; None considers every authority.

    Returns
    -------
    tuple[list[DecideAs], str | None]
        The ways the caller may record, and the reason an owner or editor of
        the project is excluded, if any.
    """
    if user is None or not user.is_active:
        return [], None
    open_keys = set(pending) if pending is not None else None
    level = grants.user_level(session, PROJECT_RECORD_TYPE, project.id, user)
    allow = definition.settings.allow_editor_approval
    options: list[DecideAs] = []
    excluded: str | None = None
    for info in infos:
        if open_keys is not None and info.key not in open_keys:
            continue
        mode: str | None = None
        if info.kind == TEAM_KIND:
            if user.id in info.member_ids:
                if level is not None and not allow:
                    word = "the project lead" if level == "owner" else "an editor"
                    excluded = (
                        f"You are {word} of this project, so you may not decide for '{info.label}'"
                    )
                else:
                    mode = MODE_MEMBER
        elif user.id in info.holder_ids:
            mode = MODE_ROLE_HOLDER
        elif info.holders and not info.holder_ids and is_writer(user):
            if level is not None and not allow:
                word = "the project lead" if level == "owner" else "an editor"
                excluded = (
                    f"You are {word} of this project, so you may not record "
                    f"'{info.label}' on behalf of its holder"
                )
            else:
                mode = MODE_ON_BEHALF
        if mode is None and is_admin(user):
            mode = MODE_ADMIN
        if mode is not None:
            options.append(DecideAs(info.key, mode))
    return options, excluded


def open_attempt(
    session: Session, project: Project, checkpoint_key: str
) -> CheckpointAttempt | None:
    """Return the open attempt at a checkpoint, or None."""
    return session.exec(
        select(CheckpointAttempt)
        .where(CheckpointAttempt.project_id == project.id)
        .where(CheckpointAttempt.checkpoint_key == checkpoint_key)
        .where(CheckpointAttempt.status == AttemptStatus.Open.value)
    ).first()


def reviews_by_attempt(
    session: Session, attempt_ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, list[CheckpointReview]]:
    """Return the reviews of each attempt, in creation order."""
    ids = list(attempt_ids)
    if not ids:
        return {}
    rows = session.exec(
        select(CheckpointReview).where(col(CheckpointReview.attempt_id).in_(ids))
    ).all()
    result: dict[uuid.UUID, list[CheckpointReview]] = {}
    for row in sorted(rows, key=lambda r: aware(r.created_at)):
        result.setdefault(row.attempt_id, []).append(row)
    return result


def ordered_reviews(
    reviews: Sequence[CheckpointReview], checkpoint: Checkpoint | None
) -> list[CheckpointReview]:
    """Return reviews in the order the checkpoint lists its authorities."""
    order = {key: i for i, key in enumerate(checkpoint.authorities)} if checkpoint else {}
    return sorted(reviews, key=lambda r: order.get(r.authority_key, len(order)))


def attempt_authority_keys(
    checkpoint: Checkpoint, reviews: Sequence[CheckpointReview]
) -> list[str]:
    """Return the authorities of an attempt: its reviews, else the checkpoint's authorities."""
    return [r.authority_key for r in reviews] if reviews else list(checkpoint.authorities)


def fresh_reviews(
    session: Session, attempt_id: uuid.UUID, checkpoint: Checkpoint | None
) -> list[CheckpointReview]:
    """Reload an attempt's reviews from the database, bypassing the session's cached rows."""
    rows = session.exec(
        select(CheckpointReview)
        .where(CheckpointReview.attempt_id == attempt_id)
        .execution_options(populate_existing=True)
    ).all()
    return ordered_reviews(sorted(rows, key=lambda r: aware(r.created_at)), checkpoint)


@dataclass
class Closing:
    """How an attempt closes: the outcome applied and who stands behind it."""

    outcome: Outcome
    effect_data: DecisionInput
    authority_key: str | None
    rationale: str | None
    on_behalf: str | None
    admin_override: bool
    decided_by_id: uuid.UUID | None
    decided_by_name: str | None
    decision_date: date
    vote_for: int | None = None
    vote_against: int | None = None
    veto: bool = False
    note: str | None = None
    keep_hold: bool = False
    decider_is_editor: bool = False


def worst_review(reviews: Sequence[CheckpointReview]) -> CheckpointReview | None:
    """Return the recorded review with the most severe effect (ties: first listed)."""
    recorded = [
        r
        for r in reviews
        if r.status in (ReviewStatus.Passed.value, ReviewStatus.NotPassed.value)
        and r.outcome_key is not None
    ]
    if not recorded:
        return None
    order = {r.id: i for i, r in enumerate(reviews)}
    return max(recorded, key=lambda r: (SEVERITY.get(r.effect or "", 0), -order[r.id]))


def closing_from_reviews(
    checkpoint: Checkpoint,
    reviews: Sequence[CheckpointReview],
    decided_by: tuple[uuid.UUID | None, str | None],
    decision_date: date,
) -> Closing | None:
    """Return the closing the worst recorded review stands for, or None."""
    winner = worst_review(reviews)
    if winner is None:
        return None
    outcome = next((o for o in checkpoint.outcomes if o.key == winner.outcome_key), None)
    if outcome is None:
        return None
    return Closing(
        outcome=outcome,
        effect_data=DecisionInput(
            outcome_key=outcome.key,
            rationale=winner.rationale,
            stop_reason=winner.stop_reason,
            lesson_learned=winner.lesson_learned,
        ),
        authority_key=winner.authority_key,
        rationale=winner.rationale,
        on_behalf=winner.on_behalf,
        admin_override=any(r.admin_override for r in reviews if r.decided_at is not None),
        decided_by_id=decided_by[0],
        decided_by_name=decided_by[1],
        decision_date=decision_date,
    )


def close_attempt(
    session: Session,
    project: Project,
    actor: User | None,
    definition: MethodDefinition,
    phase: Phase,
    checkpoint: Checkpoint,
    attempt: CheckpointAttempt,
    closing: Closing,
    reviews: Sequence[CheckpointReview],
    *,
    session_id: uuid.UUID | None = None,
    unpaused: bool = False,
) -> bool:
    """Close an open attempt and apply its outcome, without committing.

    The status changes through a conditional update, so of two concurrent
    callers only one closes the attempt and applies the effect. With
    ``unpaused`` the attempt only closes while its clock is not paused.

    Returns
    -------
    bool
        False when the attempt was no longer open (nothing was changed).

    Raises
    ------
    ProjectConflictError
        The outcome passes a phase-end checkpoint while a required earlier
        checkpoint has not passed; nothing was changed.
    """
    session.flush()
    require_not_blocked(session, project, definition, checkpoint, closing.outcome)
    statement = (
        update(CheckpointAttempt)
        .where(col(CheckpointAttempt.id) == attempt.id)
        .where(col(CheckpointAttempt.status) == AttemptStatus.Open.value)
    )
    if unpaused:
        statement = statement.where(col(CheckpointAttempt.paused_at).is_(None))
    changed = session.exec(statement.values(status=AttemptStatus.Decided.value))
    if changed.rowcount == 0:
        return False
    session.refresh(attempt)
    session.refresh(project)
    outcome = closing.outcome
    phase_before = project.phase_key
    status_before, reason_before = project.status, project.status_reason
    apply_effect(project, definition, phase, checkpoint, outcome, closing.effect_data)
    if (
        closing.keep_hold
        and status_before == ProjectStatus.OnHold.value
        and outcome.effect == "advance"
        and project.phase_key == phase_before
    ):
        project.status, project.status_reason = status_before, reason_before
    now = now_utc()
    attempt.result = outcome.effect
    attempt.outcome_key = outcome.key
    attempt.effect = outcome.effect
    attempt.outcome_label = outcome.label
    attempt.authority_key = closing.authority_key
    attempt.authority_label = authority_label(definition, closing.authority_key)
    attempt.decision_date = closing.decision_date
    attempt.decided_at = now
    attempt.decided_by_id = closing.decided_by_id
    attempt.decided_by_name = closing.decided_by_name
    attempt.on_behalf = closing.on_behalf
    attempt.rationale = closing.rationale
    attempt.vote_for = closing.vote_for
    attempt.vote_against = closing.vote_against
    attempt.veto = closing.veto
    attempt.admin_override = closing.admin_override
    attempt.phase_before = phase_before
    attempt.phase_before_label = phase_label(definition, phase_before)
    attempt.phase_after = project.phase_key
    attempt.phase_after_label = phase_label(definition, project.phase_key)
    attempt.status_after = project.status
    attempt.paths_after = project.paths
    if session_id is not None:
        attempt.session_id = session_id
    session.add(attempt)
    session.flush()
    if project.phase_key != phase_before or project.status in END_STATUSES:
        void_open_attempts(
            session, project, actor, f"{checkpoint.label}: {outcome.label}", keep=attempt.id
        )
    summary = f"{checkpoint.label}: {outcome.label}"
    if attempt.authority_label:
        summary += f" ({attempt.authority_label})"
    if closing.note:
        summary += f" ({closing.note})"
    elif closing.admin_override:
        behalf = closing.on_behalf
        summary += " (administrative record" + (f" for {behalf})" if behalf else ")")
    elif closing.on_behalf:
        summary += f" on behalf of {closing.on_behalf}"
    add_event(
        session,
        project,
        actor,
        "decision_recorded",
        summary,
        {
            "attempt_id": str(attempt.id),
            "checkpoint": checkpoint.key,
            "outcome": outcome.key,
            "effect": outcome.effect,
            "phase_before": phase_before,
            "phase_after": project.phase_key,
            "status_after": project.status,
            "admin_override": closing.admin_override,
            "authorities": {r.authority_key: r.status for r in reviews},
            "session_id": str(attempt.session_id) if attempt.session_id else None,
            "system": closing.decided_by_id is None and closing.note is not None,
        }
        | ({"decider_is_editor": True} if closing.decider_is_editor else {}),
    )
    session.add(project)
    upgrade_if_possible(session, project, actor)
    return True


def settle_attempt(
    session: Session,
    project: Project,
    definitions: Definitions,
    attempt_id: uuid.UUID,
    actor: User | None = None,
) -> bool:
    """Close an open attempt whose reviews are all recorded, or one of which did not pass.

    Safe to call at any time and from concurrent requests: the close is a
    conditional update and the effect is applied once. Commits when it closes.

    Returns
    -------
    bool
        True when this call closed the attempt.
    """
    attempt = session.get(CheckpointAttempt, attempt_id, populate_existing=True)
    if attempt is None or attempt.status != AttemptStatus.Open.value:
        return False
    if project.archived_at is not None or project.status in END_STATUSES:
        return False
    definition = definitions.definition(attempt.method_version_id)
    found = find_checkpoint(definition, attempt.checkpoint_key or "")
    if found is None:
        return False
    phase, checkpoint = found
    reviews = fresh_reviews(session, attempt.id, checkpoint)
    if not reviews:
        return False
    rejected = any(r.status == ReviewStatus.NotPassed.value for r in reviews)
    waiting = any(
        r.status in (ReviewStatus.Pending.value, ReviewStatus.MoreInfo.value) for r in reviews
    )
    if waiting and not rejected:
        return False
    decided = [r for r in reviews if r.decided_at is not None]
    last = max(decided, key=lambda r: aware(r.decided_at or r.created_at), default=None)
    winner = worst_review(reviews)
    source = winner if rejected else last
    closing = closing_from_reviews(
        checkpoint,
        reviews,
        (source.decided_by_id, source.decided_by_name) if source else (None, None),
        (source.decision_date if source and source.decision_date else now_utc().date()),
    )
    if closing is None:
        return False
    closing.vote_for = winner.vote_for if winner else None
    closing.vote_against = winner.vote_against if winner else None
    closing.veto = bool(winner.veto) if winner else False
    try:
        closed = close_attempt(
            session, project, actor, definition, phase, checkpoint, attempt, closing, reviews
        )
    except ProjectConflictError:
        session.rollback()
        return False
    if not closed:
        session.rollback()
        return False
    session.commit()
    return True


def evidence_of(attempt: CheckpointAttempt) -> dict[str, Any]:
    """Return the stored evidence document of an attempt (links, snapshot, withdrawal)."""
    return loads(attempt.evidence)


def evidence_snapshot(
    session: Session,
    project: Project,
    definition: MethodDefinition,
    checkpoint: Checkpoint | None = None,
) -> dict[str, Any]:
    """Freeze the phase's step progress, deliverables, field values and open actions.

    Steps carry their state from :func:`app.services.projects.step_state`;
    fields carry ``display``, the value as text with option labels. With a
    ``checkpoint`` the snapshot also freezes what its decision rests on and
    what of it was missing (``readiness``).
    """
    phase = phase_of(definition, project.phase_key)
    progress = loads(project.progress)
    values = loads(project.field_values)
    steps: list[dict[str, Any]] = []
    if phase is not None:
        phase_steps = steps_for(definition, phase.key, project.track_key, loads(project.paths))
        states = step_states(project, phase_steps)
        for step in phase_steps:
            entry = progress.get(step.key) or {}
            filled = dict(entry.get("deliverables") or {})
            state = states[step.key]
            steps.append(
                {
                    "key": step.key,
                    "label": step.label,
                    "done": state.done,
                    "done_source": state.source,
                    "done_at": state.manual_at if state.source == SOURCE_MANUAL else None,
                    "done_by_name": (
                        state.manual_by_name if state.source == SOURCE_MANUAL else None
                    ),
                    "deliverables": [
                        {
                            "key": d.key,
                            "label": d.label,
                            "kind": d.kind,
                            "value": filled.get(d.key),
                        }
                        for d in step.deliverables
                    ],
                }
            )
    fields = [
        {
            "key": f.key,
            "label": f.label,
            "value": values[f.key],
            "display": display_value(f, values[f.key]),
        }
        for f in definition.fields
        if values.get(f.key) not in (None, "", [])
    ]
    actions = session.exec(
        select(ProjectAction)
        .where(ProjectAction.project_id == project.id)
        .where(ProjectAction.status == ActionStatus.Open.value)
    ).all()
    snapshot: dict[str, Any] = {
        "taken_at": now_utc().isoformat(),
        "phase_key": project.phase_key,
        "phase_label": phase_label(definition, project.phase_key),
        "steps": steps,
        "fields": fields,
        "open_actions": [
            {
                "text": a.text,
                "kind": a.kind,
                "owner_name": a.owner_name,
                "due_date": a.due_date.isoformat() if a.due_date else None,
            }
            for a in sorted(actions, key=lambda a: aware(a.created_at))
        ],
    }
    if checkpoint is not None:
        readiness = checkpoint_readiness(definition, project, checkpoint)
        snapshot["readiness"] = {
            key: readiness[key] for key in ("ready", "steps_open", "item_count", "missing_count")
        }
        snapshot["missing"] = readiness["missing"]
    return snapshot


def _authority_checkpoint(
    definitions: Definitions, project: Project, checkpoint_key: str
) -> tuple[MethodDefinition, Phase, Checkpoint]:
    definition = definitions.of(project)
    found = find_checkpoint(definition, checkpoint_key)
    if found is None:
        raise ProjectNotFoundError(f"The method has no checkpoint '{checkpoint_key}'")
    return definition, found[0], found[1]


def submit(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    checkpoint_key: str,
    *,
    recommendation: str,
    evidence: Sequence[EvidenceLink] = (),
    target_date: date | None = None,
) -> CheckpointAttempt:
    """Submit a checkpoint for decision by its authority (editors).

    Raises
    ------
    ProjectForbiddenError
        The caller is not an editor.
    ProjectNotFoundError
        The method has no such checkpoint.
    ProjectConflictError
        The checkpoint is not decided by an authority or does not apply now,
        it ends the phase while a required earlier checkpoint has not passed,
        it already has an open attempt, or the project is ended or archived.
    ProjectInputError
        A blank recommendation, too many evidence links or a non-http(s) link.
    """
    require_editor(session, project, actor)
    definition, _, checkpoint = _authority_checkpoint(definitions, project, checkpoint_key)
    if checkpoint.rule == WINDOW_RULE and checkpoint.form.questionnaires:
        raise ProjectConflictError(
            f"Checkpoint '{checkpoint.label}' has a self-assessment; fill it in and submit that"
        )
    if checkpoint.rule not in (AUTHORITY_RULE, WINDOW_RULE):
        raise ProjectConflictError(
            f"Checkpoint '{checkpoint.label}' is not decided by an authority; record it directly"
        )
    if project.status in END_STATUSES:
        raise ProjectConflictError(f"The project is {project.status}; reopen it first")
    if checkpoint.key not in {cp.key for cp in applicable_checkpoints(definition, project)}:
        raise ProjectConflictError(
            f"Checkpoint '{checkpoint.label}' does not apply to the project's current phase"
        )
    require_not_blocked(session, project, definition, checkpoint)
    existing = open_attempt(session, project, checkpoint.key)
    if existing is not None:
        raise ProjectConflictError(
            f"'{checkpoint.label}' was already submitted by "
            f"{existing.submitted_by_name or 'someone'} and waits for a decision; withdraw it first"
        )
    text = recommendation.strip()
    if not text:
        raise ProjectInputError("A recommendation is required")
    if len(evidence) > MAX_EVIDENCE:
        raise ProjectInputError(f"At most {MAX_EVIDENCE} evidence links")
    links = []
    for link in evidence:
        label = link.label.strip()
        if not label:
            raise ProjectInputError("An evidence link needs a label")
        links.append({"label": label[:200], "url": check_url(link.url)})
    actor_id, actor_name = actor_snapshot(actor)
    now = time_utils.now_utc()
    attempt = CheckpointAttempt(
        project_id=project.id,
        kind=AttemptKind.Checkpoint.value,
        checkpoint_key=checkpoint.key,
        method_version_id=project.method_version_id,
        attempt_no=next_attempt_no(session, project, checkpoint.key),
        status=AttemptStatus.Open.value,
        checkpoint_label=checkpoint.label,
        recommendation=text[:4000],
        evidence=dumps(
            {
                "links": links,
                "snapshot": evidence_snapshot(session, project, definition, checkpoint),
            }
        ),
        target_date=target_date,
        submitted_at=now,
        submitted_by_id=actor_id,
        submitted_by_name=actor_name,
        due_at=(
            add_working_days(now, checkpoint.wait_days or DEFAULT_WAIT_DAYS)
            if checkpoint.rule == WINDOW_RULE
            else None
        ),
        created_at=now,
    )
    session.add(attempt)
    try:
        session.flush()
    except IntegrityError:
        session.rollback()
        raise ProjectConflictError(
            f"'{checkpoint.label}' was already submitted and waits for a decision"
        ) from None
    for key in checkpoint.authorities:
        session.add(
            CheckpointReview(
                attempt_id=attempt.id,
                project_id=project.id,
                authority_key=key,
                authority_label=authority_label(definition, key),
                created_at=now,
            )
        )
    asked = ", ".join(authority_label(definition, k) or k for k in checkpoint.authorities)
    purpose = "for objections" if checkpoint.rule == WINDOW_RULE else "for decision"
    add_event(
        session,
        project,
        actor,
        "submitted",
        f"Submitted {checkpoint.label} {purpose}" + (f" by {asked}" if asked else ""),
        {
            "attempt_id": str(attempt.id),
            "checkpoint": checkpoint.key,
            "target_date": target_date.isoformat() if target_date else None,
        },
    )
    session.commit()
    session.refresh(attempt)
    return attempt


def withdraw(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    checkpoint_key: str,
    reason: str,
) -> CheckpointAttempt:
    """Withdraw the open attempt at a checkpoint (editors), with a reason."""
    require_editor(session, project, actor)
    _, _, checkpoint = _authority_checkpoint(definitions, project, checkpoint_key)
    attempt = open_attempt(session, project, checkpoint.key)
    if attempt is None:
        raise ProjectConflictError(f"'{checkpoint.label}' has no open submission")
    text = reason.strip()
    if not text:
        raise ProjectInputError("A reason is required")
    _, actor_name = actor_snapshot(actor)
    evidence = evidence_of(attempt)
    evidence["withdrawal"] = {
        "reason": text[:2000],
        "by_name": actor_name,
        "at": now_utc().isoformat(),
        "voided": False,
    }
    session.flush()
    changed = session.exec(
        update(CheckpointAttempt)
        .where(col(CheckpointAttempt.id) == attempt.id)
        .where(col(CheckpointAttempt.status) == AttemptStatus.Open.value)
        .values(status=AttemptStatus.Withdrawn.value, evidence=dumps(evidence))
    )
    if changed.rowcount != 1:
        session.rollback()
        raise ProjectConflictError(f"'{checkpoint.label}' was decided while you withdrew it")
    session.refresh(attempt)
    add_event(
        session,
        project,
        actor,
        "submission_withdrawn",
        f"Withdrew {checkpoint.label}: {text}",
        {"attempt_id": str(attempt.id), "checkpoint": checkpoint.key, "reason": text},
    )
    session.flush()
    upgrade_if_possible(session, project, actor)
    session.commit()
    session.refresh(attempt)
    return attempt


def _already_decided(review: CheckpointReview | CheckpointAttempt) -> ProjectConflictError:
    when = review.decision_date.isoformat() if review.decision_date else "an earlier date"
    who = review.decided_by_name or "someone"
    return ProjectConflictError(f"Already decided by {who} on {when}")


def is_session_manager(session: Session, ds: DecisionSession, user: User | None) -> bool:
    """Whether ``user`` may change the session: an admin, or a member of its team."""
    if is_admin(user):
        return True
    return ds.team_id is not None and grants.is_team_member(session, ds.team_id, user)


def _session_items(ds: DecisionSession) -> list[uuid.UUID]:
    try:
        raw = json.loads(ds.items or "[]")
    except ValueError:
        return []
    result = []
    for value in raw if isinstance(raw, list) else []:
        try:
            result.append(uuid.UUID(str(value)))
        except ValueError:
            continue
    return result


def session_items(ds: DecisionSession) -> list[uuid.UUID]:
    """Return the attempt ids of a session in their stored order."""
    return _session_items(ds)


def _store_items(ds: DecisionSession, ids: Sequence[uuid.UUID]) -> None:
    ds.items = json.dumps([str(i) for i in ids])


def _teams_deciding(
    session: Session, definitions: Definitions, attempt: CheckpointAttempt, project: Project
) -> set[uuid.UUID]:
    definition = definitions.definition(attempt.method_version_id)
    found = find_checkpoint(definition, attempt.checkpoint_key or "")
    if found is None:
        return set()
    bound = _bindings(session, project.method_id)
    authorities = {a.key: a for a in definition.authorities}
    return {
        bound[key]
        for key in found[1].authorities
        if key in bound and (key not in authorities or authorities[key].kind == TEAM_KIND)
    }


def _attach(
    session: Session,
    definitions: Definitions,
    ds: DecisionSession,
    attempt: CheckpointAttempt,
) -> None:
    project = session.get(Project, attempt.project_id)
    if project is None:
        raise ProjectNotFoundError("Project not found")
    if ds.team_id is None or ds.team_id not in _teams_deciding(
        session, definitions, attempt, project
    ):
        raise ProjectInputError(
            f"{project.identifier} '{attempt.checkpoint_label}' is not decided by this "
            "session's team"
        )
    if attempt.session_id is not None and attempt.session_id != ds.id:
        other = session.get(DecisionSession, attempt.session_id)
        if other is not None and other.closed_at is None:
            raise ProjectConflictError(
                f"{project.identifier} is already on the agenda of session '{other.title}'"
            )
    attempt.session_id = ds.id
    session.add(attempt)


def _open_session(session: Session, session_id: uuid.UUID) -> DecisionSession:
    ds = session.get(DecisionSession, session_id)
    if ds is None:
        raise ProjectNotFoundError("Decision session not found")
    return ds


def _decide_attempt(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    attempt: CheckpointAttempt,
    data: DecisionInput,
) -> CheckpointAttempt:
    if project.archived_at is not None:
        raise ProjectConflictError("Project is archived")
    definition = definitions.definition(attempt.method_version_id)
    found = find_checkpoint(definition, attempt.checkpoint_key or "")
    if found is None:
        raise ProjectNotFoundError(f"The method has no checkpoint '{attempt.checkpoint_key}'")
    phase, checkpoint = found
    infos = authority_infos(session, project, definition, checkpoint)
    by_key = {info.key: info for info in infos}
    reviews = ordered_reviews(
        reviews_by_attempt(session, [attempt.id]).get(attempt.id, []), checkpoint
    )
    pending = [r for r in reviews if r.status == ReviewStatus.Pending.value]
    options, excluded = decide_options(
        session, project, definition, infos, actor, [r.authority_key for r in pending]
    )
    mode_of = {o.authority_key: o.mode for o in options}
    if data.authority_key is not None:
        review = next((r for r in reviews if r.authority_key == data.authority_key), None)
        if review is None:
            raise ProjectInputError(
                f"'{data.authority_key}' is not an authority of checkpoint '{checkpoint.key}'"
            )
        if review.status != ReviewStatus.Pending.value:
            raise _already_decided(review)
        key = review.authority_key
    elif reviews:
        if not pending:
            raise _already_decided(attempt)
        key = options[0].authority_key if options else pending[0].authority_key
        review = next(r for r in reviews if r.authority_key == key)
    else:
        key, review = "", None
    mode = mode_of.get(key) if review is not None else (MODE_ADMIN if is_admin(actor) else None)
    if mode is None:
        info = by_key.get(key)
        if info is not None and info.note and not info.bound:
            raise ProjectConflictError(info.note)
        if excluded is not None:
            raise ProjectForbiddenError(excluded)
        label = info.label if info is not None else "this checkpoint"
        raise ProjectForbiddenError(f"You cannot decide for '{label}'")
    on_behalf = (data.on_behalf or "").strip()[:200] or None
    if mode in (MODE_ON_BEHALF, MODE_ADMIN) and on_behalf is None:
        raise ProjectInputError(
            "Say for whom the decision is entered in 'on_behalf'"
            if mode == MODE_ON_BEHALF
            else "An administrative record needs 'on_behalf': for whom the decision is entered"
        )
    if project.status in END_STATUSES:
        raise ProjectConflictError(f"The project is {project.status}; reopen it first")
    checked = DecisionInput(
        outcome_key=data.outcome_key,
        rationale=data.rationale,
        conditions=data.conditions,
        stop_reason=data.stop_reason,
        lesson_learned=data.lesson_learned,
        authority_key=key or None,
        criteria_ticked=data.criteria_ticked,
    )
    outcome = validate_outcome(checkpoint, checked)
    require_not_blocked(session, project, definition, checkpoint, outcome)
    passing = outcome.effect in PASS_EFFECTS
    rationale = (data.rationale or "").strip() or None
    if not passing and rationale is None:
        raise ProjectInputError(f"Outcome '{outcome.label}' does not pass and needs a rationale")
    ds = None
    if data.session_id is not None:
        ds = _open_session(session, data.session_id)
        if ds.closed_at is not None:
            raise ProjectConflictError("This decision session is closed")
        if not is_session_manager(session, ds, actor):
            raise ProjectForbiddenError("Only members of the session's team can use it")
        if attempt.id not in _session_items(ds):
            _attach(session, definitions, ds, attempt)
            _store_items(ds, [*_session_items(ds), attempt.id])
            session.add(ds)
        attempt.session_id = ds.id
    if data.criteria_ticked is not None:
        attempt.evidence = dumps(
            evidence_of(attempt) | {"criteria": criteria_record(checkpoint, checked)}
        )

    actor_id, actor_name = actor_snapshot(actor)
    decider_is_editor = (
        mode == MODE_ROLE_HOLDER
        and grants.user_level(session, PROJECT_RECORD_TYPE, project.id, actor) is not None
    )
    now = now_utc()
    decision_date = data.decision_date or now.date()
    if review is not None:
        changed = session.exec(
            update(CheckpointReview)
            .where(col(CheckpointReview.id) == review.id)
            .where(col(CheckpointReview.status) == ReviewStatus.Pending.value)
            .values(
                status=(ReviewStatus.Passed if passing else ReviewStatus.NotPassed).value,
                outcome_key=outcome.key,
                outcome_label=outcome.label,
                effect=outcome.effect,
                decision_date=decision_date,
                decided_at=now,
                decided_by_id=actor_id,
                decided_by_name=actor_name,
                rationale=rationale,
                on_behalf=on_behalf,
                admin_override=mode == MODE_ADMIN,
                vote_for=data.vote_for,
                vote_against=data.vote_against,
                veto=data.veto,
                stop_reason=(data.stop_reason or "").strip() or None,
                lesson_learned=(data.lesson_learned or "").strip() or None,
                session_id=ds.id if ds is not None else None,
            )
        )
        if changed.rowcount == 0:
            session.rollback()
            fresh = session.get(CheckpointReview, review.id)
            raise _already_decided(fresh if fresh is not None else review)
        session.refresh(review)
    add_decision_actions(session, project, actor, data, attempt.id)
    for row in reviews:
        session.refresh(row)
    open_statuses = (ReviewStatus.Pending.value, ReviewStatus.MoreInfo.value)
    closed = not passing or all(r.status not in open_statuses for r in reviews)
    if not closed:
        add_event(
            session,
            project,
            actor,
            "review_recorded",
            f"{checkpoint.label}: {review.authority_label if review else ''} recorded "
            f"{outcome.label}",
            {"attempt_id": str(attempt.id), "authority": key, "outcome": outcome.key}
            | ({"decider_is_editor": True} if decider_is_editor else {}),
        )
        session.add(attempt)
        session.commit()
        settle_attempt(session, project, definitions, attempt.id, actor)
        session.refresh(attempt)
        return attempt

    closing = closing_from_reviews(checkpoint, reviews, (actor_id, actor_name), decision_date)
    if closing is None:
        closing = Closing(
            outcome=outcome,
            effect_data=checked,
            authority_key=None,
            rationale=rationale,
            on_behalf=on_behalf,
            admin_override=True,
            decided_by_id=actor_id,
            decided_by_name=actor_name,
            decision_date=decision_date,
        )
    closing.vote_for = data.vote_for
    closing.vote_against = data.vote_against
    closing.veto = data.veto
    closing.decider_is_editor = decider_is_editor
    if not close_attempt(
        session, project, actor, definition, phase, checkpoint, attempt, closing, reviews
    ):
        session.rollback()
        fresh_attempt = session.get(CheckpointAttempt, attempt.id)
        raise _already_decided(fresh_attempt if fresh_attempt is not None else attempt)
    session.commit()
    session.refresh(attempt)
    return attempt


def record(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    checkpoint_key: str,
    data: DecisionInput,
) -> CheckpointAttempt:
    """Record a checkpoint result: on its open attempt when there is one, else directly.

    Raises
    ------
    ProjectNotFoundError
        Unknown checkpoint, attempt or session.
    ProjectForbiddenError
        The caller may not decide for the authority (an excluded editor, an
        outsider) or may not use the session.
    ProjectConflictError
        The authority or attempt was already decided, the authority is unbound,
        no attempt is open (non-admins), or the project state does not allow it.
    ProjectInputError
        Invalid outcome, missing rationale or ``on_behalf``, unknown authority.
    """
    definition = definitions.of(project)
    found = find_checkpoint(definition, checkpoint_key)
    if found is None or data.supersedes_id is not None:
        return checkpoints.record_decision(
            session, project, actor, definitions, checkpoint_key, data
        )
    checkpoint = found[1]
    attempt: CheckpointAttempt | None
    if data.attempt_id is not None:
        attempt = session.get(CheckpointAttempt, data.attempt_id)
        if (
            attempt is None
            or attempt.project_id != project.id
            or attempt.checkpoint_key != checkpoint.key
        ):
            raise ProjectNotFoundError("Submission not found")
        if attempt.status == AttemptStatus.Decided.value:
            raise _already_decided(attempt)
        if attempt.status != AttemptStatus.Open.value:
            raise ProjectConflictError("This submission was withdrawn")
    else:
        attempt = open_attempt(session, project, checkpoint.key)
    if attempt is None:
        return checkpoints.record_decision(
            session, project, actor, definitions, checkpoint_key, data
        )
    return _decide_attempt(session, project, actor, definitions, attempt, data)


def create_session(
    session: Session,
    actor: User,
    definitions: Definitions,
    *,
    title: str,
    held_on: date,
    team_id: uuid.UUID,
    notes: str | None = None,
    attempt_ids: Sequence[uuid.UUID] = (),
) -> DecisionSession:
    """Create a decision session for a team (its members and admins)."""
    team = session.get(Team, team_id)
    if team is None:
        raise ProjectInputError("Team not found")
    if not (is_admin(actor) or grants.is_team_member(session, team.id, actor)):
        raise ProjectForbiddenError("Only members of the team can create its sessions")
    clean = title.strip()
    if not clean:
        raise ProjectInputError("A title is required")
    actor_id, actor_name = actor_snapshot(actor)
    ds = DecisionSession(
        title=clean[:200],
        held_on=held_on,
        team_id=team.id,
        team_name=team.name,
        notes=(notes or "").strip()[:4000] or None,
        created_by_id=actor_id,
        created_by_name=actor_name,
    )
    session.add(ds)
    session.flush()
    if attempt_ids:
        _set_items(session, definitions, ds, attempt_ids)
    session.commit()
    session.refresh(ds)
    return ds


def _require_manager(session: Session, ds: DecisionSession, actor: User) -> None:
    if not is_session_manager(session, ds, actor):
        raise ProjectForbiddenError("Only members of the session's team can change it")
    if ds.closed_at is not None:
        raise ProjectConflictError("This decision session is closed")


def _set_items(
    session: Session,
    definitions: Definitions,
    ds: DecisionSession,
    attempt_ids: Sequence[uuid.UUID],
) -> None:
    wanted = list(dict.fromkeys(attempt_ids))
    current = _session_items(ds)
    for attempt_id in wanted:
        attempt = session.get(CheckpointAttempt, attempt_id)
        if attempt is None:
            raise ProjectNotFoundError(f"Submission {attempt_id} not found")
        if attempt_id in current and attempt.session_id == ds.id:
            continue
        if attempt.status != AttemptStatus.Open.value:
            raise ProjectConflictError("Only open submissions can be added to a session")
        _attach(session, definitions, ds, attempt)
    for attempt_id in current:
        if attempt_id in wanted:
            continue
        attempt = session.get(CheckpointAttempt, attempt_id)
        if attempt is None:
            continue
        if attempt.status == AttemptStatus.Decided.value:
            raise ProjectConflictError("A decided item cannot be removed from the session")
        if attempt.session_id == ds.id:
            attempt.session_id = None
            session.add(attempt)
    _store_items(ds, wanted)
    ds.updated_at = now_utc()
    session.add(ds)


def set_session_items(
    session: Session,
    actor: User,
    definitions: Definitions,
    ds: DecisionSession,
    attempt_ids: Sequence[uuid.UUID],
) -> DecisionSession:
    """Replace the session's ordered list of attempts."""
    _require_manager(session, ds, actor)
    _set_items(session, definitions, ds, attempt_ids)
    session.commit()
    session.refresh(ds)
    return ds


def update_session(
    session: Session, actor: User, ds: DecisionSession, changes: Mapping[str, Any]
) -> DecisionSession:
    """Change the title, date or notes of an open session."""
    _require_manager(session, ds, actor)
    if changes.get("title") is not None:
        title = str(changes["title"]).strip()
        if not title:
            raise ProjectInputError("A title is required")
        ds.title = title[:200]
    if changes.get("held_on") is not None:
        ds.held_on = changes["held_on"]
    if "notes" in changes:
        ds.notes = (changes["notes"] or "").strip()[:4000] or None
    ds.updated_at = now_utc()
    session.add(ds)
    session.commit()
    session.refresh(ds)
    return ds


def close_session(session: Session, actor: User, ds: DecisionSession) -> DecisionSession:
    """Close a session; its items stay as they are."""
    _require_manager(session, ds, actor)
    ds.closed_at = now_utc()
    ds.updated_at = ds.closed_at
    session.add(ds)
    session.commit()
    session.refresh(ds)
    return ds
