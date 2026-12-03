"""Checkpoint decisions on projects and advancing a phase without a checkpoint.

This round records decisions directly (no submission or review step):

- Rule ``team_records``: the project's editors (and admins) record the outcome.
- Any other rule needs a decision by the checkpoint's authority, which a later
  round builds. Until then only an admin may enter it, as an administrative
  record: ``admin_override`` is set and ``on_behalf`` says for whom.

A decision is never edited or deleted. Only the project's latest decision can
be superseded, by a new record on the same checkpoint that references it. The
superseded effect is not undone and nothing is replayed: the new record applies
its own effect from where the project is now.
"""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date

from sqlalchemy import func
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
    apply_outcome_path,
    checkpoints_for,
    next_phase,
    phase_end_checkpoint,
)
from app.services.projects import (
    END_STATUSES,
    ActionInput,
    Definitions,
    ProjectConflictError,
    ProjectInputError,
    ProjectNotFoundError,
    add_event,
    aware,
    dumps,
    is_admin,
    loads,
    new_action,
    phase_label,
    require_editor,
)
from app.time_utils import now_utc

TEAM_RULE = "team_records"
AUTHORITY_NEEDED = (
    "This checkpoint needs a decision by its authority, which is not available yet; "
    "an admin can enter an administrative record on its behalf"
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


def _authority_label(definition: MethodDefinition, key: str | None) -> str | None:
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
        raise ProjectConflictError(AUTHORITY_NEEDED)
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


def _validate(checkpoint: Checkpoint, data: DecisionInput) -> Outcome:
    outcome = next((o for o in checkpoint.outcomes if o.key == data.outcome_key), None)
    if outcome is None:
        raise ProjectInputError(
            f"Checkpoint '{checkpoint.key}' has no outcome '{data.outcome_key}'"
        )
    if outcome.requires_rationale and not (data.rationale or "").strip():
        raise ProjectInputError(f"Outcome '{outcome.label}' requires a rationale")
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


def _apply_effect(
    project: Project,
    definition: MethodDefinition,
    phase: Phase,
    checkpoint: Checkpoint,
    outcome: Outcome,
    data: DecisionInput,
) -> None:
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
    if target_phase != project.phase_key:
        project.phase_key = target_phase
        project.phase_entered_at = now_utc()


def _next_attempt_no(session: Session, project: Project, checkpoint_key: str | None) -> int:
    count = session.exec(
        select(func.count())
        .select_from(CheckpointAttempt)
        .where(CheckpointAttempt.project_id == project.id)
        .where(col(CheckpointAttempt.checkpoint_key) == checkpoint_key)
    ).one()
    return count + 1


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
        current phase, the project is stopped, completed or archived, or the
        supersede target is not the latest decision.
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
    outcome = _validate(checkpoint, data)

    phase_before = project.phase_key
    _apply_effect(project, definition, phase, checkpoint, outcome, data)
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
        attempt_no=_next_attempt_no(session, project, checkpoint.key),
        status=AttemptStatus.Decided.value,
        result=outcome.effect,
        outcome_key=outcome.key,
        effect=outcome.effect,
        checkpoint_label=checkpoint.label,
        outcome_label=outcome.label,
        authority_key=authority_key,
        authority_label=_authority_label(definition, authority_key),
        decision_date=data.decision_date or now.date(),
        decided_at=now,
        decided_by_id=actor_id,
        decided_by_name=actor_name,
        on_behalf=(data.on_behalf or "").strip()[:200] or None,
        rationale=(data.rationale or "").strip() or None,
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
    session.add(attempt)
    session.flush()
    for condition in data.conditions:
        new_action(
            session,
            project,
            actor,
            ActionInput(
                text=condition.text,
                kind="condition",
                owner_name=condition.owner_name,
                owner_user_id=condition.owner_user_id,
                due_date=condition.due_date,
            ),
            source_attempt_id=attempt.id,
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
        },
    )
    session.add(project)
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
        A phase-end checkpoint applies, the phase is the final one, or the
        project is not active or on hold.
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
    before = project.phase_key
    project.phase_key = following.key
    project.phase_entered_at = now_utc()
    project.status = ProjectStatus.Active.value
    project.status_reason = None
    actor_id, actor_name = actor_snapshot(actor)
    now = now_utc()
    attempt = CheckpointAttempt(
        project_id=project.id,
        kind=AttemptKind.Advance.value,
        checkpoint_key=None,
        method_version_id=project.method_version_id,
        attempt_no=_next_attempt_no(session, project, None),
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
    session.commit()
    session.refresh(attempt)
    return attempt
