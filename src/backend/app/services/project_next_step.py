"""What a project is waiting for, as small facts the list rows and the detail share."""

import uuid
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from sqlmodel import Session, col, select

from app.models.method import AuthorityBinding
from app.models.project import (
    AttemptStatus,
    CheckpointAttempt,
    Project,
    ProjectRoleAssignment,
)
from app.models.team import Team
from app.schemas.method import Checkpoint, MethodDefinition, Phase, Step
from app.services.method_logic import next_phase, steps_for
from app.services.project_checkpoints import (
    applicable_checkpoints,
    find_checkpoint,
    passed_since_entry,
)
from app.services.projects import (
    BUSINESS_OWNER_ROLE_KEYS,
    Definitions,
    StepState,
    is_filled,
    loads,
    phase_of,
    step_states,
)

TEAM_KIND = "team"


@dataclass
class DeciderNames:
    """Bound team names and role holder names, loaded once for a set of projects."""

    teams: dict[tuple[uuid.UUID, str], str] = field(default_factory=dict)
    holders: dict[uuid.UUID, dict[str, list[str]]] = field(default_factory=dict)

    def of(
        self, project: Project, definition: MethodDefinition, checkpoint: Checkpoint
    ) -> list[str]:
        """Return the names of whoever decides ``checkpoint``, no e-mail addresses.

        A team authority is named by its bound team, or its label when unbound; a
        role authority by the people who hold the role on the project, or its
        label when nobody does.
        """
        by_key = {a.key: a for a in definition.authorities}
        names: list[str] = []
        for key in checkpoint.authorities:
            authority = by_key.get(key)
            if authority is None:
                names.append(key)
            elif authority.kind == TEAM_KIND:
                names.append(self.teams.get((project.method_id, key), authority.label))
            else:
                held = self.holders.get(project.id, {}).get(authority.role_key or "", [])
                if not held and (authority.role_key or "") in BUSINESS_OWNER_ROLE_KEYS:
                    held = [project.business_owner_name] if project.business_owner_name else []
                names.extend(held or [authority.label])
        return names


def decider_names(session: Session, projects: Sequence[Project]) -> DeciderNames:
    """Load the team bindings of the projects' methods and their role holders."""
    result = DeciderNames()
    method_ids = {p.method_id for p in projects}
    if method_ids:
        rows = session.exec(
            select(AuthorityBinding).where(col(AuthorityBinding.method_id).in_(method_ids))
        ).all()
        team_ids = {r.team_id for r in rows}
        teams = (
            {t.id: t.name for t in session.exec(select(Team).where(col(Team.id).in_(team_ids)))}
            if team_ids
            else {}
        )
        for row in rows:
            if row.team_id in teams:
                result.teams[(row.method_id, row.authority_key)] = teams[row.team_id]
    ids = [p.id for p in projects]
    if ids:
        assignments = session.exec(
            select(ProjectRoleAssignment)
            .where(col(ProjectRoleAssignment.project_id).in_(ids))
            .order_by(col(ProjectRoleAssignment.created_at))
        ).all()
        held: dict[uuid.UUID, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
        for assignment in assignments:
            held[assignment.project_id][assignment.role_key].append(assignment.name)
        result.holders = {pid: dict(roles) for pid, roles in held.items()}
    return result


def passed_keys(session: Session, projects: Sequence[Project]) -> dict[uuid.UUID, set[str]]:
    """Return the keys of the checkpoints each project passed since it entered its phase."""
    ids = [p.id for p in projects]
    if not ids:
        return {}
    attempts = session.exec(
        select(CheckpointAttempt)
        .where(col(CheckpointAttempt.project_id).in_(ids))
        .where(CheckpointAttempt.status == AttemptStatus.Decided.value)
    ).all()
    by_project: dict[uuid.UUID, list[CheckpointAttempt]] = defaultdict(list)
    for attempt in attempts:
        by_project[attempt.project_id].append(attempt)
    return {p.id: passed_since_entry(p, by_project.get(p.id, [])) for p in projects}


def checkpoint_brief(
    project: Project,
    definition: MethodDefinition,
    checkpoint: Checkpoint,
    names: DeciderNames,
) -> dict[str, Any]:
    """Return the key, label, rule and decider names of a checkpoint."""
    return {
        "key": checkpoint.key,
        "label": checkpoint.label,
        "rule": checkpoint.rule,
        "deciders": names.of(project, definition, checkpoint),
        "has_assessment": bool(checkpoint.form.questionnaires),
    }


KIND_STEP = "step"
KIND_CHECKPOINT = "checkpoint"
KIND_FIELD = "field"
KIND_DELIVERABLE = "deliverable"
KIND_QUESTIONNAIRE = "questionnaire"
KIND_CRITERION = "criterion"
REASON_FORM = "form"
REASON_EXPECTED = "expected_from_phase"
STATE_DONE = "done"
STATE_CURRENT = "current"
STATE_LATER = "later"


def phase_steps(definition: MethodDefinition, project: Project, phase_key: str) -> list[Step]:
    """Return the steps of a phase that apply to the project's track and paths, in order."""
    try:
        return steps_for(definition, phase_key, project.track_key, loads(project.paths))
    except KeyError:
        return []


def steps_before(steps: Sequence[Step], checkpoint: Checkpoint | None) -> list[Step]:
    """Return the steps that lead up to a checkpoint: up to its step, or all at the phase end."""
    if checkpoint is None or checkpoint.position == "phase_end":
        return list(steps)
    keys = [s.key for s in steps]
    after = checkpoint.position.after_step
    return list(steps[: keys.index(after) + 1]) if after in keys else list(steps)


def _expected_target(
    definition: MethodDefinition, phase: Phase, checkpoint: Checkpoint
) -> Phase | None:
    """Return the phase an outcome of a phase-end checkpoint moves the project into, if any."""
    if checkpoint.position != "phase_end":
        return None
    if not any(o.effect == "advance" for o in checkpoint.outcomes):
        return None
    try:
        return next_phase(definition, phase.key)
    except KeyError:
        return None


def checkpoint_readiness(
    definition: MethodDefinition,
    project: Project,
    checkpoint: Checkpoint,
    states: Mapping[str, StepState] | None = None,
) -> dict[str, Any]:
    """Return what a checkpoint's decision rests on and what of it is missing.

    Items are the checkpoint's ``form`` fields and deliverables, its
    questionnaires and criteria, and, for a phase-end checkpoint that moves
    the project on, the fields expected from the next phase that are not in
    the form. Questionnaires (answered in their own form) and criteria
    (ticked when the result is recorded) carry ``present: None`` and are not
    counted. Nothing here blocks anything.

    Parameters
    ----------
    states
        Step states of the checkpoint's phase, from :func:`step_states`;
        computed when omitted.

    Returns
    -------
    dict
        ``ready`` (steps before it done and nothing missing), ``steps_open``,
        ``item_count``, ``missing_count``, ``items`` and ``missing``.
    """
    found = find_checkpoint(definition, checkpoint.key)
    phase = found[0] if found is not None else phase_of(definition, project.phase_key)
    steps = phase_steps(definition, project, phase.key) if phase is not None else []
    if states is None or any(s.key not in states for s in steps):
        states = step_states(project, steps)
    values = loads(project.field_values)
    progress = loads(project.progress)
    fields = {f.key: f for f in definition.fields}
    bound: dict[str, str] = {}
    for step in steps:
        for key in step.fields:
            bound.setdefault(key, step.key)
    owners = {d.key: (p, s, d) for p in definition.phases for s in p.steps for d in s.deliverables}
    phase_key = phase.key if phase is not None else project.phase_key
    items: list[dict[str, Any]] = []

    def field_item(key: str, reason: str, where: str) -> dict[str, Any]:
        field = fields.get(key)
        return {
            "kind": KIND_FIELD,
            "key": key,
            "label": field.label if field is not None else key,
            "present": is_filled(values.get(key)),
            "reason": reason,
            "phase_key": where,
            "step_key": bound.get(key),
            "field_key": key,
        }

    for key in checkpoint.form.fields:
        items.append(field_item(key, REASON_FORM, phase_key))
    for key in checkpoint.form.deliverables:
        owner = owners.get(key)
        given = (progress.get(owner[1].key) or {}).get("deliverables") or {} if owner else {}
        items.append(
            {
                "kind": KIND_DELIVERABLE,
                "key": key,
                "label": owner[2].label if owner else key,
                "present": is_filled(given.get(key)),
                "reason": REASON_FORM,
                "phase_key": owner[0].key if owner else phase_key,
                "step_key": owner[1].key if owner else None,
                "field_key": None,
            }
        )
    labels = {q.key: q.label for q in definition.questionnaires}
    for key in checkpoint.form.questionnaires:
        items.append(
            {
                "kind": KIND_QUESTIONNAIRE,
                "key": key,
                "label": labels.get(key, key),
                "present": None,
                "reason": REASON_FORM,
                "phase_key": phase_key,
                "step_key": None,
                "field_key": None,
            }
        )
    for criterion in checkpoint.form.criteria:
        items.append(
            {
                "kind": KIND_CRITERION,
                "key": criterion.key,
                "label": criterion.label,
                "present": None,
                "reason": REASON_FORM,
                "phase_key": phase_key,
                "step_key": None,
                "field_key": None,
            }
        )
    target = _expected_target(definition, phase, checkpoint) if phase is not None else None
    if target is not None:
        listed = set(checkpoint.form.fields)
        for field in definition.fields:
            if field.required_from_phase == target.key and field.key not in listed:
                items.append(field_item(field.key, REASON_EXPECTED, target.key))
    counted = [i for i in items if i["present"] is not None]
    missing = [i for i in counted if not i["present"]]
    steps_open = sum(1 for s in steps_before(steps, checkpoint) if not states[s.key].done)
    return {
        "ready": steps_open == 0 and not missing,
        "steps_open": steps_open,
        "item_count": len(counted),
        "missing_count": len(missing),
        "items": items,
        "missing": missing,
    }


def expected_field_keys(definition: MethodDefinition, project: Project) -> list[str]:
    """Return the keys of fields expected from the phase a phase-end checkpoint leads into."""
    phase = phase_of(definition, project.phase_key)
    if phase is None:
        return []
    targets = {
        target.key
        for checkpoint in applicable_checkpoints(definition, project)
        if (target := _expected_target(definition, phase, checkpoint)) is not None
    }
    return [f.key for f in definition.fields if f.required_from_phase in targets]


def phase_path(
    definition: MethodDefinition,
    project: Project,
    passed: set[str],
    states: Mapping[str, StepState] | None = None,
) -> list[dict[str, Any]]:
    """Return the current phase as one ordered list of steps and checkpoints.

    Steps keep their method order; a checkpoint follows the step named in its
    ``position.after_step`` (checkpoints at the same place keep their order and
    do not wait for each other), checkpoints at the phase end come last. The
    first item that is not done (optional checkpoints aside) is ``current``,
    the rest ``done`` or ``later``. ``after_checkpoint`` names the nearest
    required checkpoint before the item that has not passed. Only items that
    apply to the project's track and paths are listed.

    Parameters
    ----------
    passed
        Keys of the checkpoints passed since the project entered the phase.
    states
        Step states from :func:`step_states`; computed when omitted.
    """
    phase = phase_of(definition, project.phase_key)
    if phase is None:
        return []
    steps = phase_steps(definition, project, phase.key)
    applicable_steps = {s.key for s in steps}
    if states is None or any(key not in states for key in applicable_steps):
        states = step_states(project, steps)
    checkpoints = applicable_checkpoints(definition, project)
    anchors = {s.key for s in phase.steps}
    groups: list[list[tuple[str, Step | Checkpoint]]] = []
    for step in phase.steps:
        group: list[tuple[str, Step | Checkpoint]] = []
        if step.key in applicable_steps:
            group.append((KIND_STEP, step))
        group.extend(
            (KIND_CHECKPOINT, cp)
            for cp in checkpoints
            if cp.position != "phase_end" and cp.position.after_step == step.key
        )
        groups.append(group)
    groups.append(
        [
            (KIND_CHECKPOINT, cp)
            for cp in checkpoints
            if cp.position == "phase_end" or cp.position.after_step not in anchors
        ]
    )
    result: list[dict[str, Any]] = []
    gates: list[Checkpoint] = []
    current_taken = False
    for group in groups:
        pending: list[Checkpoint] = []
        for kind, element in group:
            if kind == KIND_STEP:
                done = states[element.key].done
                optional = False
            else:
                assert isinstance(element, Checkpoint)
                done = element.key in passed
                optional = not element.required
                if element.required and not done:
                    pending.append(element)
            gate = gates[-1] if gates else None
            state = STATE_DONE if done else STATE_LATER
            if not done and not optional and not current_taken:
                state, current_taken = STATE_CURRENT, True
            result.append(
                {
                    "kind": kind,
                    "key": element.key,
                    "label": element.label,
                    "state": state,
                    "after_checkpoint": (
                        {"key": gate.key, "label": gate.label}
                        if gate is not None and not done
                        else None
                    ),
                    "optional": optional,
                }
            )
        gates.extend(pending)
    return result


def next_step_facts(
    project: Project,
    definition: MethodDefinition,
    passed: set[str],
    names: DeciderNames,
) -> dict[str, Any]:
    """Return the phase position, step counts, next checkpoint and its readiness.

    Step counts and ``steps_open_before_checkpoint`` use :func:`step_state`,
    like the project page and the submit summary.
    """
    phase = phase_of(definition, project.phase_key)
    upcoming = None
    steps: list[Step] = []
    states: dict[str, StepState] = {}
    if phase is not None:
        steps = phase_steps(definition, project, phase.key)
        states = step_states(project, steps)
        open_checkpoints = [
            c for c in applicable_checkpoints(definition, project) if c.key not in passed
        ]
        upcoming = next((c for c in open_checkpoints if c.required), None) or next(
            iter(open_checkpoints), None
        )
    position = next(
        (i for i, p in enumerate(definition.phases) if p.key == project.phase_key),
        len(definition.phases),
    )
    steps_open = sum(1 for s in steps_before(steps, upcoming) if not states[s.key].done)
    readiness = (
        checkpoint_readiness(definition, project, upcoming, states)
        if upcoming is not None
        else None
    )
    return {
        "phase_position": position + 1,
        "phase_count": len(definition.phases),
        "steps_done": sum(1 for s in steps if states[s.key].done),
        "steps_total": len(steps),
        "steps_open_before_checkpoint": steps_open,
        "checkpoint": (
            checkpoint_brief(project, definition, upcoming, names) if upcoming is not None else None
        ),
        "ready": readiness["ready"] if readiness is not None else steps_open == 0,
        "missing_count": readiness["missing_count"] if readiness is not None else 0,
        "item_count": readiness["item_count"] if readiness is not None else 0,
        "missing": readiness["missing"] if readiness is not None else [],
    }


def next_steps(
    session: Session, projects: Sequence[Project], definitions: Definitions
) -> dict[uuid.UUID, dict[str, Any]]:
    """Return :func:`next_step_facts` per project, loading shared rows once."""
    names = decider_names(session, projects)
    passed = passed_keys(session, projects)
    return {
        p.id: next_step_facts(p, definitions.of(p), passed.get(p.id, set()), names)
        for p in projects
    }
