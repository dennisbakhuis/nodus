"""Checkpoint decisions recorded directly, and advancing a phase without a checkpoint.

- Rule ``team_records``: the project's editors (and admins) record the outcome.
- Rule ``authority_decides``: an editor submits the checkpoint and its
  authority decides the open attempt (see :mod:`app.services.project_decisions`).
  Without an open attempt only an admin may enter it directly, as an
  administrative record: ``admin_override`` is set and ``on_behalf`` says for whom.
- Other rules are recorded the same administrative way until their round.

A decision is never edited or deleted. Only the project's latest decision can
be superseded, by a new record on the same checkpoint that references it. The
superseded effect is not undone and nothing is replayed: the new record applies
its own effect from where the project is now.
"""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date

from sqlalchemy import func, update
from sqlmodel import Session, col, select

from app.models.project import (
    AttemptKind,
    AttemptStatus,
    CheckpointAttempt,
    Project,
    ProjectStatus,
)
from app.models.user import User
from app.schemas.method import Checkpoint, MethodDefinition, Outcome, Phase
from app.services.grants import actor_snapshot
from app.services.method_logic import (
    PASS_EFFECTS,
    apply_outcome_path,
    checkpoints_for,
    next_phase,
    phase_end_checkpoint,
)
from app.services.method_migration import upgrade_if_possible
from app.services.projects import (
    END_STATUSES,
    ActionInput,
    Definitions,
    ProjectConflictError,
    ProjectInputError,
    ProjectNotFoundError,
    add_event,
    aware,
    clear_next_decision_date,
    dumps,
    is_admin,
    loads,
    new_action,
    phase_label,
    require_editor,
    void_open_attempts,
)
from app.time_utils import now_utc

TEAM_RULE = "team_records"
AUTHORITY_RULE = "authority_decides"
AUTHORITY_NEEDED = (
    "This checkpoint needs a decision by its authority, which is not available yet; "
    "an admin can enter an administrative record on its behalf"
)
SUBMIT_FIRST = (
    "This checkpoint needs a decision by its authority: submit it for decision first "
    "(an admin can enter an administrative record on its behalf)"
)


@dataclass(frozen=True, slots=True)
class DecisionInput:
    """What the caller records on a checkpoint."""

    outcome_key: str
    decision_date: date | None = None
    rationale: str | None = None
    conditions: tuple[ActionInput, ...] = ()
    stop_reason: str | None = None
    lesson_learned: str | None = None
    authority_key: str | None = None
    on_behalf: str | None = None
    supersedes_id: uuid.UUID | None = None
    attempt_id: uuid.UUID | None = None
    follow_ups: tuple[ActionInput, ...] = ()
    vote_for: int | None = None
    vote_against: int | None = None
    veto: bool = False
    session_id: uuid.UUID | None = None
    criteria_ticked: tuple[str, ...] | None = None


def find_checkpoint(
    definition: MethodDefinition, checkpoint_key: str
) -> tuple[Phase, Checkpoint] | None:
    """Return the phase and checkpoint with ``checkpoint_key``, or None."""
    for phase in definition.phases:
        for checkpoint in phase.checkpoints:
            if checkpoint.key == checkpoint_key:
                return phase, checkpoint
    return None


def applicable_checkpoints(definition: MethodDefinition, project: Project) -> list[Checkpoint]:
    """Return the checkpoints of the project's phase for its track and paths."""
    try:
        return checkpoints_for(
            definition, project.phase_key, project.track_key, loads(project.paths)
        )
    except KeyError:
        return []


def decided_attempts(session: Session, project: Project) -> list[CheckpointAttempt]:
    """Return the project's decided attempts, newest first."""
    rows = session.exec(
        select(CheckpointAttempt)
        .where(CheckpointAttempt.project_id == project.id)
        .where(CheckpointAttempt.status == AttemptStatus.Decided.value)
    ).all()
    return sorted(
        rows,
        key=lambda a: (aware(a.decided_at or a.created_at), aware(a.created_at), a.attempt_no),
        reverse=True,
    )


def superseded_ids(attempts: Sequence[CheckpointAttempt]) -> set[uuid.UUID]:
    """Return the ids of attempts some other attempt supersedes."""
    return {a.supersedes_id for a in attempts if a.supersedes_id is not None}


def passed_since_entry(project: Project, attempts: Sequence[CheckpointAttempt]) -> set[str]:
    """Return the keys of the checkpoints the project passed since it entered its phase.

    A checkpoint passed when a decided attempt at it that no other attempt
    supersedes has an effect that passes (advance or complete) and was decided
    in the current stay in the phase.

    Parameters
    ----------
    project
        The project.
    attempts
        Its decided attempts (other projects' attempts and open ones are ignored).
    """
    replaced = superseded_ids(attempts)
    entered = aware(project.phase_entered_at)
    return {
        a.checkpoint_key
        for a in attempts
        if a.project_id == project.id
        and a.status == AttemptStatus.Decided.value
        and a.checkpoint_key
        and a.id not in replaced
        and a.effect in PASS_EFFECTS
        and aware(a.decided_at or a.created_at) >= entered
    }


def phase_end_blockers(
    definition: MethodDefinition, project: Project, checkpoint: Checkpoint, passed: set[str]
) -> list[Checkpoint]:
    """Return the required earlier checkpoints that keep a phase-end checkpoint from moving on.

    Only a phase-end checkpoint of the project's current phase can be blocked.
    It is blocked by every checkpoint of the phase that applies to the project
    (track and chosen paths), sits after a step, is required and has not passed.

    Parameters
    ----------
    definition
        The project's method version.
    project
        The project.
    checkpoint
        The checkpoint whose forward outcome is asked for.
    passed
        The keys :func:`passed_since_entry` returns.
    """
    if checkpoint.position != "phase_end":
        return []
    applicable = applicable_checkpoints(definition, project)
    if checkpoint.key not in {cp.key for cp in applicable}:
        return []
    return [
        cp
        for cp in applicable
        if cp.position != "phase_end" and cp.required and cp.key not in passed
    ]


def _and_list(labels: Sequence[str]) -> str:
    if len(labels) <= 1:
        return "".join(labels)
    return f"{', '.join(labels[:-1])} and {labels[-1]}"


def blocked_message(checkpoint: Checkpoint, blockers: Sequence[Checkpoint]) -> str:
    """Return why a phase-end checkpoint cannot go ahead, naming every blocker."""
    verb = "has" if len(blockers) == 1 else "have"
    names = _and_list([b.label for b in blockers])
    return f"{checkpoint.label} cannot go ahead yet: {names} {verb} not passed"


def current_blockers(
    session: Session, project: Project, definition: MethodDefinition, checkpoint: Checkpoint
) -> list[Checkpoint]:
    """Load the project's decisions and return :func:`phase_end_blockers` for ``checkpoint``."""
    if checkpoint.position != "phase_end":
        return []
    passed = passed_since_entry(project, decided_attempts(session, project))
    return phase_end_blockers(definition, project, checkpoint, passed)


def require_not_blocked(
    session: Session,
    project: Project,
    definition: MethodDefinition,
    checkpoint: Checkpoint,
    outcome: Outcome | None = None,
) -> None:
    """Refuse to move past a phase-end checkpoint while a required earlier one has not passed.

    Parameters
    ----------
    outcome
        The outcome asked for; None when it is not known yet (a submission).
        An outcome that does not pass (hold, stay, return, stop) is always allowed.

    Raises
    ------
    ProjectConflictError
        The checkpoint is blocked; the message names every blocker.
    """
    if outcome is not None and outcome.effect not in PASS_EFFECTS:
        return
    blockers = current_blockers(session, project, definition, checkpoint)
    if blockers:
        raise ProjectConflictError(blocked_message(checkpoint, blockers))


def authority_label(definition: MethodDefinition, key: str | None) -> str | None:
    """Return the label of an authority, the key itself when unknown, None for None."""
    if key is None:
        return None
    authority = next((a for a in definition.authorities if a.key == key), None)
    return authority.label if authority is not None else key


def _check_permission(
    session: Session, project: Project, actor: User, checkpoint: Checkpoint, data: DecisionInput
) -> bool:
    """Return whether the record is an administrative record; raise when not allowed."""
    if checkpoint.rule == TEAM_RULE:
        require_editor(session, project, actor)
        return False
    if not is_admin(actor):
        raise ProjectConflictError(
            SUBMIT_FIRST if checkpoint.rule == AUTHORITY_RULE else AUTHORITY_NEEDED
        )
    if project.archived_at is not None:
        raise ProjectConflictError("Project is archived")
    if not (data.on_behalf or "").strip():
        raise ProjectInputError(
            "An administrative record needs 'on_behalf': for whom the decision is entered"
        )
    return True


def _check_supersede(
    session: Session, project: Project, checkpoint_key: str, supersedes_id: uuid.UUID
) -> CheckpointAttempt:
    attempts = decided_attempts(session, project)
    replaced = superseded_ids(attempts)
    target = next((a for a in attempts if a.id == supersedes_id), None)
    if target is None:
        raise ProjectNotFoundError("The decision to supersede was not found")
    if target.id in replaced:
        raise ProjectConflictError("This decision has already been superseded")
    latest = next((a for a in attempts if a.id not in replaced), None)
    if latest is None or latest.id != target.id:
        raise ProjectConflictError("Only the latest decision can be superseded")
    if target.kind != AttemptKind.Checkpoint.value or target.checkpoint_key != checkpoint_key:
        raise ProjectConflictError("A decision is superseded by one on the same checkpoint")
    return target


def outcome_hint(checkpoint: Checkpoint) -> dict[str, str | None] | None:
    """Return the outcome to preselect when every criterion is ticked, and when one is not.

    ``passing`` is the first outcome that moves the project on (advance or
    complete), ``failing`` the first one that does not. None for a checkpoint
    without criteria.
    """
    if not checkpoint.form.criteria:
        return None
    passing = next((o.key for o in checkpoint.outcomes if o.effect in PASS_EFFECTS), None)
    failing = next((o.key for o in checkpoint.outcomes if o.effect not in PASS_EFFECTS), None)
    return {"passing": passing, "failing": failing}


def unticked_criteria(checkpoint: Checkpoint, data: DecisionInput) -> list[str]:
    """Return the labels of the criteria not ticked; empty when the caller sent no ticks."""
    if data.criteria_ticked is None:
        return []
    ticked = set(data.criteria_ticked)
    return [c.label for c in checkpoint.form.criteria if c.key not in ticked]


def validate_outcome(checkpoint: Checkpoint, data: DecisionInput) -> Outcome:
    """Return the chosen outcome; raise ProjectInputError for invalid input.

    On a checkpoint the team records itself, a passing outcome recorded with
    criteria left unticked (``criteria_ticked`` sent and incomplete) needs a
    rationale, as an outcome with ``requires_rationale`` does. Callers that
    send no ticks are not checked.
    """
    outcome = next((o for o in checkpoint.outcomes if o.key == data.outcome_key), None)
    if outcome is None:
        raise ProjectInputError(
            f"Checkpoint '{checkpoint.key}' has no outcome '{data.outcome_key}'"
        )
    if outcome.requires_rationale and not (data.rationale or "").strip():
        raise ProjectInputError(f"Outcome '{outcome.label}' requires a rationale")
    unticked = unticked_criteria(checkpoint, data) if checkpoint.rule == TEAM_RULE else []
    if outcome.effect in PASS_EFFECTS and unticked and not (data.rationale or "").strip():
        count = len(unticked)
        noun = "criterion is" if count == 1 else "criteria are"
        raise ProjectInputError(
            f"Outcome '{outcome.label}' while {count} {noun} not ticked "
            f"({', '.join(unticked)}) needs a rationale"
        )
    if data.conditions and not outcome.allows_conditions:
        raise ProjectInputError(f"Outcome '{outcome.label}' does not take conditions")
    if outcome.effect == "stop" and not (
        (data.stop_reason or "").strip() and (data.lesson_learned or "").strip()
    ):
        raise ProjectInputError("Stopping needs a stop reason and a lesson learned")
    if data.authority_key is not None and data.authority_key not in checkpoint.authorities:
        raise ProjectInputError(
            f"'{data.authority_key}' is not an authority of checkpoint '{checkpoint.key}'"
        )
    return outcome


def apply_effect(
    project: Project,
    definition: MethodDefinition,
    phase: Phase,
    checkpoint: Checkpoint,
    outcome: Outcome,
    data: DecisionInput,
) -> None:
    """Apply an outcome's effect to the project from where it is now."""
    effect = outcome.effect
    target_phase = project.phase_key
    if effect == "advance":
        if checkpoint.position == "phase_end" and phase.key == project.phase_key:
            following = next_phase(definition, project.phase_key)
            if following is None:
                raise ProjectConflictError(
                    "This is the final phase; record an outcome that completes the project"
                )
            target_phase = following.key
        project.status = ProjectStatus.Active.value
        project.status_reason = None
    elif effect == "hold":
        project.status = ProjectStatus.OnHold.value
        project.status_reason = (data.rationale or "").strip() or outcome.label
    elif effect == "return":
        if outcome.target_phase is not None:
            target_phase = outcome.target_phase
        project.status = ProjectStatus.Active.value
        project.status_reason = None
    elif effect == "stop":
        project.status = ProjectStatus.Stopped.value
        project.end_state_key = outcome.end_state
        project.stop_reason = (data.stop_reason or "").strip()
        project.lesson_learned = (data.lesson_learned or "").strip()
        project.status_reason = project.stop_reason
    elif effect == "complete":
        project.status = ProjectStatus.Completed.value
        project.end_state_key = outcome.end_state
        project.status_reason = None
    project.paths = dumps(apply_outcome_path(definition, loads(project.paths), outcome))
    if target_phase != project.phase_key or project.status in END_STATUSES:
        clear_next_decision_date(project)
    if target_phase != project.phase_key:
        project.phase_key = target_phase
        project.phase_entered_at = now_utc()


def criteria_record(checkpoint: Checkpoint, data: DecisionInput) -> dict[str, list[str]]:
    """Return the ticked and unticked criterion keys to store with a decision."""
    ticked = set(data.criteria_ticked or ())
    keys = [c.key for c in checkpoint.form.criteria]
    return {
        "ticked": [k for k in keys if k in ticked],
        "unticked": [k for k in keys if k not in ticked],
    }


def next_attempt_no(session: Session, project: Project, checkpoint_key: str | None) -> int:
    """Return the number of the next attempt at a checkpoint."""
    count = session.exec(
        select(func.count())
        .select_from(CheckpointAttempt)
        .where(CheckpointAttempt.project_id == project.id)
        .where(col(CheckpointAttempt.checkpoint_key) == checkpoint_key)
    ).one()
    return count + 1


def add_decision_actions(
    session: Session,
    project: Project,
    actor: User,
    data: DecisionInput,
    attempt_id: uuid.UUID,
) -> int:
    """Add the decision's conditions and follow-ups as actions; returns how many."""
    items = [(c, "condition") for c in data.conditions] + [
        (f, "follow_up") for f in data.follow_ups
    ]
    for item, kind in items:
        new_action(
            session,
            project,
            actor,
            ActionInput(
                text=item.text,
                kind=kind,
                owner_name=item.owner_name,
                owner_user_id=item.owner_user_id,
                due_date=item.due_date,
            ),
            source_attempt_id=attempt_id,
        )
    return len(items)


def _claim_state(session: Session, project: Project) -> None:
    """Touch the project only while it is as this request read it.

    A conditional update, so of two concurrent records on the same project
    state only one goes on; the other is rolled back with a conflict.
    """
    changed = session.exec(
        update(Project)
        .where(col(Project.id) == project.id)
        .where(col(Project.phase_key) == project.phase_key)
        .where(col(Project.status) == project.status)
        .where(col(Project.updated_at) == project.updated_at)
        .values(updated_at=now_utc())
    )
    if changed.rowcount != 1:
        session.rollback()
        raise ProjectConflictError(
            "The project changed while this request was handled; reload and try again"
        )
    session.refresh(project)


def record_decision(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    checkpoint_key: str,
    data: DecisionInput,
) -> CheckpointAttempt:
    """Record a checkpoint outcome and apply its effect in one transaction.

    Raises
    ------
    ProjectNotFoundError
        Unknown checkpoint, or unknown decision to supersede.
    ProjectForbiddenError
        A ``team_records`` checkpoint and the caller is not an editor.
    ProjectConflictError
        The checkpoint needs its authority (non-admin caller), is not in the
        current phase, the project is stopped, completed or archived, the
        supersede target is not the latest decision, or the outcome moves past
        a phase-end checkpoint while a required earlier one has not passed.
    ProjectInputError
        Unknown outcome, missing rationale, stop reason or lesson learned,
        conditions the outcome does not take, or an administrative record
        without ``on_behalf``.
    """
    definition = definitions.of(project)
    found = find_checkpoint(definition, checkpoint_key)
    if found is None:
        raise ProjectNotFoundError(f"The method has no checkpoint '{checkpoint_key}'")
    phase, checkpoint = found
    admin_record = _check_permission(session, project, actor, checkpoint, data)
    if project.status in END_STATUSES:
        raise ProjectConflictError(f"The project is {project.status}; reopen it first")
    supersedes = None
    if data.supersedes_id is not None:
        supersedes = _check_supersede(session, project, checkpoint_key, data.supersedes_id)
    elif checkpoint.key not in {cp.key for cp in applicable_checkpoints(definition, project)}:
        raise ProjectConflictError(
            f"Checkpoint '{checkpoint.label}' does not apply to the project's current phase"
        )
    outcome = validate_outcome(checkpoint, data)
    require_not_blocked(session, project, definition, checkpoint, outcome)
    _claim_state(session, project)

    phase_before = project.phase_key
    apply_effect(project, definition, phase, checkpoint, outcome, data)
    authority_key = data.authority_key or (
        checkpoint.authorities[0] if checkpoint.authorities else None
    )
    actor_id, actor_name = actor_snapshot(actor)
    now = now_utc()
    attempt = CheckpointAttempt(
        project_id=project.id,
        kind=AttemptKind.Checkpoint.value,
        checkpoint_key=checkpoint.key,
        method_version_id=project.method_version_id,
        attempt_no=next_attempt_no(session, project, checkpoint.key),
        status=AttemptStatus.Decided.value,
        result=outcome.effect,
        outcome_key=outcome.key,
        effect=outcome.effect,
        checkpoint_label=checkpoint.label,
        outcome_label=outcome.label,
        authority_key=authority_key,
        authority_label=authority_label(definition, authority_key),
        decision_date=data.decision_date or now.date(),
        decided_at=now,
        decided_by_id=actor_id,
        decided_by_name=actor_name,
        on_behalf=(data.on_behalf or "").strip()[:200] or None,
        rationale=(data.rationale or "").strip() or None,
        vote_for=data.vote_for,
        vote_against=data.vote_against,
        veto=data.veto,
        admin_override=admin_record,
        supersedes_id=supersedes.id if supersedes is not None else None,
        phase_before=phase_before,
        phase_before_label=phase_label(definition, phase_before),
        phase_after=project.phase_key,
        phase_after_label=phase_label(definition, project.phase_key),
        status_after=project.status,
        paths_after=project.paths,
        created_at=now,
    )
    if data.criteria_ticked is not None:
        attempt.evidence = dumps({"criteria": criteria_record(checkpoint, data)})
    session.add(attempt)
    session.flush()
    add_decision_actions(session, project, actor, data, attempt.id)
    if project.phase_key != phase_before or project.status in END_STATUSES:
        void_open_attempts(
            session, project, actor, f"{checkpoint.label}: {outcome.label}", keep=attempt.id
        )
    summary = f"{checkpoint.label}: {outcome.label}"
    if admin_record:
        summary += f" (administrative record for {attempt.on_behalf})"
    if supersedes is not None:
        summary += f", superseding '{supersedes.outcome_label}'"
    add_event(
        session,
        project,
        actor,
        "decision_superseded" if supersedes is not None else "decision_recorded",
        summary,
        {
            "attempt_id": str(attempt.id),
            "checkpoint": checkpoint.key,
            "outcome": outcome.key,
            "effect": outcome.effect,
            "phase_before": phase_before,
            "phase_after": project.phase_key,
            "status_after": project.status,
            "admin_override": admin_record,
            "supersedes_id": str(supersedes.id) if supersedes is not None else None,
            "conditions": len(data.conditions),
            "follow_ups": len(data.follow_ups),
        }
        | (
            {"criteria": criteria_record(checkpoint, data)}
            if data.criteria_ticked is not None
            else {}
        ),
    )
    session.add(project)
    session.flush()
    upgrade_if_possible(session, project, actor)
    session.commit()
    session.refresh(attempt)
    return attempt


def can_advance(definition: MethodDefinition, project: Project) -> bool:
    """Whether the phase has no applicable phase-end checkpoint and a next phase exists."""
    if project.status not in (ProjectStatus.Active.value, ProjectStatus.OnHold.value):
        return False
    try:
        closing = phase_end_checkpoint(
            definition, project.phase_key, project.track_key, loads(project.paths)
        )
        following = next_phase(definition, project.phase_key)
    except KeyError:
        return False
    return closing is None and following is not None


def advance(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    note: str | None = None,
) -> CheckpointAttempt:
    """Move to the next phase when no phase-end checkpoint applies (editors).

    Raises
    ------
    ProjectConflictError
        A phase-end checkpoint applies, the phase is the final one, the
        project is not active or on hold, or it changed concurrently.
    """
    require_editor(session, project, actor)
    definition = definitions.of(project)
    if project.status not in (ProjectStatus.Active.value, ProjectStatus.OnHold.value):
        raise ProjectConflictError(f"A project that is {project.status} cannot advance")
    closing = phase_end_checkpoint(
        definition, project.phase_key, project.track_key, loads(project.paths)
    )
    if closing is not None:
        raise ProjectConflictError(
            f"This phase ends with checkpoint '{closing.label}'; record its outcome instead"
        )
    following = next_phase(definition, project.phase_key)
    if following is None:
        raise ProjectConflictError("This is the final phase")
    _claim_state(session, project)
    before = project.phase_key
    project.phase_key = following.key
    project.phase_entered_at = now_utc()
    project.status = ProjectStatus.Active.value
    project.status_reason = None
    clear_next_decision_date(project)
    void_open_attempts(session, project, actor, f"Advanced to {following.label}")
    actor_id, actor_name = actor_snapshot(actor)
    now = now_utc()
    attempt = CheckpointAttempt(
        project_id=project.id,
        kind=AttemptKind.Advance.value,
        checkpoint_key=None,
        method_version_id=project.method_version_id,
        attempt_no=next_attempt_no(session, project, None),
        status=AttemptStatus.Decided.value,
        result="advance",
        effect="advance",
        decision_date=now.date(),
        decided_at=now,
        decided_by_id=actor_id,
        decided_by_name=actor_name,
        rationale=(note or "").strip() or None,
        phase_before=before,
        phase_before_label=phase_label(definition, before),
        phase_after=following.key,
        phase_after_label=following.label,
        status_after=project.status,
        paths_after=project.paths,
        created_at=now,
    )
    session.add(attempt)
    session.flush()
    add_event(
        session,
        project,
        actor,
        "phase_advanced",
        f"Advanced from {phase_label(definition, before)} to {following.label}",
        {"attempt_id": str(attempt.id), "phase_before": before, "phase_after": following.key},
    )
    session.flush()
    upgrade_if_possible(session, project, actor)
    session.commit()
    session.refresh(attempt)
    return attempt
