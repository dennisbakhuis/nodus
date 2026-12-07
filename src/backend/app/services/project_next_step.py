"""What a project is waiting for, as small facts the list rows and the detail share."""

import uuid
from collections import defaultdict
from collections.abc import Sequence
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
from app.schemas.method import Checkpoint, MethodDefinition
from app.services.method_logic import PASS_EFFECTS, steps_for
from app.services.project_checkpoints import applicable_checkpoints
from app.services.projects import BUSINESS_OWNER_ROLE_KEYS, Definitions, aware, loads, phase_of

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
    replaced = {a.supersedes_id for a in attempts if a.supersedes_id is not None}
    entered = {p.id: aware(p.phase_entered_at) for p in projects}
    result: dict[uuid.UUID, set[str]] = defaultdict(set)
    for attempt in attempts:
        if (
            attempt.id not in replaced
            and attempt.checkpoint_key
            and attempt.effect in PASS_EFFECTS
            and aware(attempt.decided_at or attempt.created_at) >= entered[attempt.project_id]
        ):
            result[attempt.project_id].add(attempt.checkpoint_key)
    return dict(result)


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


def next_step_facts(
    project: Project,
    definition: MethodDefinition,
    passed: set[str],
    names: DeciderNames,
) -> dict[str, Any]:
    """Return the phase position, step counts and next checkpoint of a project."""
    phase = phase_of(definition, project.phase_key)
    done = total = 0
    upcoming = None
    steps: list[tuple[str, bool]] = []
    if phase is not None:
        progress = loads(project.progress)
        steps = [
            (step.key, bool((progress.get(step.key) or {}).get("done")))
            for step in steps_for(definition, phase.key, project.track_key, loads(project.paths))
        ]
        total = len(steps)
        done = sum(1 for _, finished in steps if finished)
        upcoming = next(
            (c for c in applicable_checkpoints(definition, project) if c.key not in passed),
            None,
        )
    before = steps
    if upcoming is not None and upcoming.position != "phase_end":
        keys = [key for key, _ in steps]
        after = upcoming.position.after_step
        before = steps[: keys.index(after) + 1] if after in keys else steps
    position = next(
        (i for i, p in enumerate(definition.phases) if p.key == project.phase_key),
        len(definition.phases),
    )
    return {
        "phase_position": position + 1,
        "phase_count": len(definition.phases),
        "steps_done": done,
        "steps_total": total,
        "steps_open_before_checkpoint": sum(1 for _, finished in before if not finished),
        "checkpoint": (
            checkpoint_brief(project, definition, upcoming, names) if upcoming is not None else None
        ),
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
