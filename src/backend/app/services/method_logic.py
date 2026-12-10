"""Pure functions over a method definition, shared by the engine, the API and the editor."""

import math
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

from pydantic import BaseModel

from app.schemas.method import (
    Checkpoint,
    EndState,
    Intake,
    IntakeResult,
    IntakeRule,
    KeyedModel,
    MethodDefinition,
    MethodField,
    NumberRange,
    Outcome,
    PathGroup,
    Phase,
    Question,
    Questionnaire,
    Step,
)

PASS_EFFECTS = ("advance", "complete")
END_EFFECTS = ("stop", "complete")
TEXT_ATTRIBUTES = frozenset(
    {
        "label",
        "name",
        "description",
        "help",
        "text",
        "intro",
        "guidance",
        "guidance_url",
        "notes",
        "advice",
        "group",
        "authors",
        "version_label",
        "url",
        "overview",
        "editor_note",
        "example",
        "filled_by",
        "template_url",
    }
)
TEXT_CHANGE_MESSAGES = {
    "help": "Help text of {owner} changed.",
    "overview": "The overview of the method changed.",
    "editor_note": "Note for editors on {owner} changed.",
    "example": "Example of {owner} changed.",
    "filled_by": "Who fills {owner} per track changed.",
    "template_url": "Template link of {owner} changed.",
}


@dataclass(frozen=True, slots=True)
class QuestionnaireEvaluation:
    """Result of evaluating answers against a questionnaire.

    Attributes
    ----------
    flagged_question_keys
        Answered questions whose answer is outside the safe answer, in question order.
    authorities_to_review
        Authorities that get a review: those of flagged questions plus ``always_review``;
        when everything is safe and the questionnaire is ``notify_wait``, every
        authority the questionnaire names.
    is_safe
        True when nothing is flagged and no required question is unanswered.
    missing
        Required questions without an answer, in question order.
    """

    flagged_question_keys: list[str]
    authorities_to_review: list[str]
    is_safe: bool
    missing: list[str]


@dataclass(frozen=True, slots=True)
class DefinitionChange:
    """One difference between two method versions.

    ``path`` is dotted; segments after a collection name are element keys.
    """

    kind: str
    path: str
    breaking: bool
    message: str


@dataclass(frozen=True, slots=True)
class DefinitionComparison:
    """All differences between two method versions and whether they are compatible."""

    compatible: bool
    changes: list[DefinitionChange] = field(default_factory=list)


def _unique(values: Iterable[str | None]) -> list[str]:
    """Return the non-empty values once each, in first-seen order."""
    return list(dict.fromkeys(v for v in values if v))


def _is_blank(answer: Any) -> bool:
    """Tell whether an answer counts as not given."""
    if answer is None:
        return True
    if isinstance(answer, str):
        return not answer.strip()
    return isinstance(answer, list | tuple | set) and not answer


def _as_number(answer: Any) -> float | None:
    """Read a numeric answer; booleans and unparseable values give None."""
    if isinstance(answer, bool):
        return None
    if isinstance(answer, int | float):
        value = float(answer)
    elif isinstance(answer, str):
        try:
            value = float(answer.strip())
        except ValueError:
            return None
    else:
        return None
    return value if math.isfinite(value) else None


def _in_range(value: float, safe: NumberRange) -> bool:
    """Tell whether a value lies inside an inclusive range."""
    if safe.min is not None and value < safe.min:
        return False
    return safe.max is None or value <= safe.max


def is_flagged(question: Question, answer: Any) -> bool:
    """Tell whether a given answer falls outside the question's safe answer.

    Unanswered questions, ``text`` questions and questions without ``safe`` are
    never flagged. An answer of the wrong type is flagged.
    """
    if _is_blank(answer) or question.type == "text" or question.safe is None:
        return False
    safe = question.safe
    if question.type == "yes_no":
        return not isinstance(answer, bool) or not isinstance(safe, bool) or answer != safe
    if question.type == "choice":
        if not isinstance(safe, list):
            return True
        chosen = [answer] if isinstance(answer, str) else answer
        if not isinstance(chosen, list | tuple):
            return True
        return any(choice not in safe for choice in chosen)
    number = _as_number(answer)
    if number is None or not isinstance(safe, NumberRange):
        return True
    return not _in_range(number, safe)


def question_authority(questionnaire: Questionnaire, question: Question) -> str | None:
    """Return the authority that reviews a question: its own, else the questionnaire's."""
    return question.authority or questionnaire.authority


def reviewing_authorities(questionnaire: Questionnaire) -> list[str]:
    """Return every authority a questionnaire names, in first-seen order."""
    return _unique(
        [
            questionnaire.authority,
            *(q.authority for q in questionnaire.questions),
            *questionnaire.always_review,
        ]
    )


def evaluate_questionnaire(
    questionnaire: Questionnaire, answers: Mapping[str, Any]
) -> QuestionnaireEvaluation:
    """Evaluate answers against a questionnaire.

    Parameters
    ----------
    questionnaire
        The questionnaire from the method.
    answers
        Answer per question key: a bool for ``yes_no``, an option key (or a list
        of keys) for ``choice``, a number for ``number``, a string for ``text``.

    Returns
    -------
    QuestionnaireEvaluation
        Flagged questions, the authorities to review, safety and missing answers.
    """
    flagged = [q for q in questionnaire.questions if is_flagged(q, answers.get(q.key))]
    missing = [
        q.key for q in questionnaire.questions if q.required and _is_blank(answers.get(q.key))
    ]
    is_safe = not flagged and not missing
    if is_safe and questionnaire.on_safe == "notify_wait":
        authorities = reviewing_authorities(questionnaire)
    else:
        authorities = _unique(
            [
                *(question_authority(questionnaire, q) for q in flagged),
                *questionnaire.always_review,
            ]
        )
    return QuestionnaireEvaluation(
        flagged_question_keys=[q.key for q in flagged],
        authorities_to_review=authorities,
        is_safe=is_safe,
        missing=missing,
    )


def is_default_rule(rule: IntakeRule) -> bool:
    """Tell whether an intake rule has no conditions and therefore always matches."""
    return not rule.conditions and rule.min_yes is None


def _rule_matches(rule: IntakeRule, intake: Intake, answers: Mapping[str, bool | None]) -> bool:
    """Tell whether every condition of an intake rule holds."""
    for condition in rule.conditions:
        if answers.get(condition.question) is not condition.answer:
            return False
    if rule.min_yes is not None:
        keys = rule.min_yes.questions
        if keys is None:
            keys = [q.key for q in intake.questions]
        if sum(1 for key in keys if answers.get(key) is True) < rule.min_yes.count:
            return False
    return True


def evaluate_intake(intake: Intake, answers: Mapping[str, bool | None]) -> IntakeResult | None:
    """Return the result of the first intake rule that matches the answers.

    Parameters
    ----------
    intake
        The method's intake.
    answers
        Yes (True) or no (False) per intake question key; absent means unanswered.

    Returns
    -------
    IntakeResult or None
        The result the first matching rule points to; None when no rule matches
        or the result does not exist.
    """
    results = {result.key: result for result in intake.results}
    for rule in intake.rules:
        if _rule_matches(rule, intake, answers):
            return results.get(rule.result)
    return None


def applies_to_track(tracks: Sequence[str] | None, track_key: str | None) -> bool:
    """Tell whether an element limited to ``tracks`` applies to a project on ``track_key``."""
    return tracks is None or (track_key is not None and track_key in tracks)


def path_group_map(definition: MethodDefinition) -> dict[str, str]:
    """Return the group key of every path key in the method."""
    return {path.key: group.key for group in definition.path_groups for path in group.paths}


def path_group_of(definition: MethodDefinition, path_key: str) -> PathGroup | None:
    """Return the path group a path belongs to, or None for an unknown path."""
    for group in definition.path_groups:
        if any(path.key == path_key for path in group.paths):
            return group
    return None


def path_filter_applies(
    path_filter: Sequence[str] | None,
    group_of: Mapping[str, str],
    paths: Mapping[str, str] | None,
) -> bool:
    """Tell whether an element limited to ``path_filter`` applies to the chosen paths.

    An element without a filter always applies. Otherwise it applies when, for
    every path group the filter mentions, the chosen path in that group is one of
    the listed paths; a group without a chosen path does not match. A filter
    without any known path never applies.

    Parameters
    ----------
    path_filter
        Path keys of the element, or None for no filter.
    group_of
        Group key per path key, as :func:`path_group_map` returns it.
    paths
        Chosen path key per group key.
    """
    if path_filter is None:
        return True
    allowed: dict[str, set[str]] = {}
    for key in path_filter:
        group = group_of.get(key)
        if group is not None:
            allowed.setdefault(group, set()).add(key)
    chosen = paths or {}
    return bool(allowed) and all(chosen.get(group) in keys for group, keys in allowed.items())


def applies_to_paths(
    element: Step | Checkpoint, definition: MethodDefinition, paths: Mapping[str, str] | None
) -> bool:
    """Tell whether a step or checkpoint applies to a project on the chosen paths."""
    return path_filter_applies(element.paths, path_group_map(definition), paths)


def apply_outcome_path(
    definition: MethodDefinition, paths: Mapping[str, str] | None, outcome: Outcome
) -> dict[str, str]:
    """Return the chosen paths after an outcome is recorded.

    An outcome with ``sets_path`` replaces the choice in that path's group; a
    ``stop`` or ``complete`` outcome and an unknown path leave the choices as they are.

    Parameters
    ----------
    definition
        The method.
    paths
        Chosen path key per group key before the outcome.
    outcome
        The recorded outcome.

    Returns
    -------
    dict[str, str]
        A new mapping of chosen path key per group key.
    """
    updated = dict(paths or {})
    if outcome.sets_path is None or outcome.effect in END_EFFECTS:
        return updated
    group = path_group_of(definition, outcome.sets_path)
    if group is not None:
        updated[group.key] = outcome.sets_path
    return updated


def possible_paths(definition: MethodDefinition) -> dict[str, list[str]]:
    """Return, per path group, the paths that some outcome of the method can set.

    Groups keep their order and paths their declared order; a group no outcome
    sets maps to an empty list.
    """
    settable = {
        outcome.sets_path
        for phase in definition.phases
        for checkpoint in phase.checkpoints
        for outcome in checkpoint.outcomes
        if outcome.sets_path is not None and outcome.effect not in END_EFFECTS
    }
    return {
        group.key: [path.key for path in group.paths if path.key in settable]
        for group in definition.path_groups
    }


def _phase_index(definition: MethodDefinition, phase_key: str) -> int:
    """Return the position of a phase, raising KeyError when it does not exist."""
    for index, phase in enumerate(definition.phases):
        if phase.key == phase_key:
            return index
    raise KeyError(phase_key)


def steps_for(
    definition: MethodDefinition,
    phase_key: str,
    track_key: str | None = None,
    paths: Mapping[str, str] | None = None,
) -> list[Step]:
    """Return the steps of a phase that apply to a track and the chosen paths, in order.

    Raises
    ------
    KeyError
        When the phase does not exist.
    """
    phase = definition.phases[_phase_index(definition, phase_key)]
    group_of = path_group_map(definition)
    return [
        step
        for step in phase.steps
        if applies_to_track(step.tracks, track_key)
        and path_filter_applies(step.paths, group_of, paths)
    ]


def checkpoints_for(
    definition: MethodDefinition,
    phase_key: str,
    track_key: str | None = None,
    paths: Mapping[str, str] | None = None,
) -> list[Checkpoint]:
    """Return the checkpoints of a phase that apply to a track and the chosen paths.

    Checkpoints after a step come in step order, phase-end checkpoints last;
    checkpoints at the same position keep their order in the method. ``paths``
    maps a group key to the chosen path key; without it, checkpoints limited to
    paths do not apply.

    Raises
    ------
    KeyError
        When the phase does not exist.
    """
    phase = definition.phases[_phase_index(definition, phase_key)]
    step_order = {step.key: index for index, step in enumerate(phase.steps)}
    group_of = path_group_map(definition)
    applicable = [
        cp
        for cp in phase.checkpoints
        if applies_to_track(cp.tracks, track_key) and path_filter_applies(cp.paths, group_of, paths)
    ]

    def order(checkpoint: Checkpoint) -> int:
        if checkpoint.position == "phase_end":
            return len(step_order)
        return step_order.get(checkpoint.position.after_step, len(step_order))

    return sorted(applicable, key=order)


def phase_end_checkpoint(
    definition: MethodDefinition,
    phase_key: str,
    track_key: str | None = None,
    paths: Mapping[str, str] | None = None,
) -> Checkpoint | None:
    """Return the checkpoint that closes a phase for a track and the chosen paths, if any."""
    for checkpoint in checkpoints_for(definition, phase_key, track_key, paths):
        if checkpoint.position == "phase_end":
            return checkpoint
    return None


def next_phase(definition: MethodDefinition, phase_key: str) -> Phase | None:
    """Return the phase after ``phase_key``, or None for the final phase.

    Raises
    ------
    KeyError
        When the phase does not exist.
    """
    index = _phase_index(definition, phase_key)
    return definition.phases[index + 1] if index + 1 < len(definition.phases) else None


def pass_outcome(checkpoint: Checkpoint) -> Outcome | None:
    """Return the outcome applied when a checkpoint passes by itself.

    That is the first outcome whose effect is ``advance`` or ``complete``.
    """
    for outcome in checkpoint.outcomes:
        if outcome.effect in PASS_EFFECTS:
            return outcome
    return None


def add_working_days[D: date](start: D, days: int) -> D:
    """Add a number of working days (Monday to Friday) to a date.

    Parameters
    ----------
    start
        The first day; a ``datetime`` keeps its time of day.
    days
        Working days to add; zero returns ``start``.

    Returns
    -------
    date
        The day on which the period ends.

    Raises
    ------
    ValueError
        When ``days`` is negative.
    """
    if days < 0:
        raise ValueError("days must not be negative")
    current = start
    remaining = days
    while remaining:
        current = current + timedelta(days=1)
        if current.weekday() < 5:
            remaining -= 1
    return current


def _dump(value: Any) -> Any:
    """Return a comparable plain form of a model attribute."""
    if isinstance(value, BaseModel):
        return value.model_dump(mode="json")
    if isinstance(value, list):
        return [_dump(item) for item in value]
    return value


class _Comparer:
    """Collect the differences between two definitions."""

    def __init__(self) -> None:
        self.changes: list[DefinitionChange] = []

    def add(self, kind: str, path: str, breaking: bool, message: str) -> None:
        self.changes.append(DefinitionChange(kind, path, breaking, message))

    def attributes(
        self, old: BaseModel, new: BaseModel, path: str, skip: Iterable[str] = ()
    ) -> None:
        """Report changed plain attributes as text or setting changes, recursing into models."""
        skipped = set(skip) | {"key"}
        for name in type(old).model_fields:
            if name in skipped:
                continue
            before, after = getattr(old, name), getattr(new, name)
            where = f"{path}.{name}" if path else name
            if isinstance(before, BaseModel) and type(before) is type(after):
                self.attributes(before, after, where)
            elif _dump(before) != _dump(after):
                if name in TEXT_ATTRIBUTES:
                    template = TEXT_CHANGE_MESSAGES.get(name, "Text of {where} changed.")
                    message = template.format(where=where, owner=path or "the method")
                    self.add("text_changed", where, False, message)
                else:
                    self.add("setting_changed", where, False, f"Setting {where} changed.")

    def keyed[T: KeyedModel](
        self,
        old: Sequence[T],
        new: Sequence[T],
        path: str,
        noun: str,
        *,
        removed_breaking: bool = False,
        inner: Callable[[T, T, str], None] | None = None,
    ) -> None:
        """Report added, removed and changed elements of a keyed collection."""
        old_map = {item.key: item for item in old}
        new_map = {item.key: item for item in new}
        for key in old_map:
            if key not in new_map:
                self.add(
                    f"{noun}_removed",
                    f"{path}.{key}",
                    removed_breaking,
                    f"The {noun.replace('_', ' ')} '{key}' was removed.",
                )
        for key, item in new_map.items():
            where = f"{path}.{key}"
            if key not in old_map:
                self.add(
                    f"{noun}_added",
                    where,
                    False,
                    f"The {noun.replace('_', ' ')} '{key}' was added.",
                )
            elif inner is not None:
                inner(old_map[key], item, where)
            else:
                self.attributes(old_map[key], item, where)

    def field(self, old: MethodField, new: MethodField, path: str) -> None:
        if old.type != new.type:
            self.add("field_type_changed", f"{path}.type", True, f"The type of {path} changed.")
        self.attributes(old, new, path, skip=("type",))

    def questionnaire(self, old: Questionnaire, new: Questionnaire, path: str) -> None:
        self.attributes(old, new, path, skip=("questions",))
        self.keyed(old.questions, new.questions, f"{path}.questions", "question")

    def end_state(self, old: EndState, new: EndState, path: str) -> None:
        if old.kind != new.kind:
            self.add("end_state_changed", f"{path}.kind", True, f"The kind of {path} changed.")
        self.attributes(old, new, path, skip=("kind",))

    def path_group(self, old: PathGroup, new: PathGroup, path: str) -> None:
        self.attributes(old, new, path, skip=("paths",))
        self.keyed(old.paths, new.paths, f"{path}.paths", "path", removed_breaking=True)

    def step(self, old: Step, new: Step, path: str) -> None:
        self.attributes(old, new, path, skip=("deliverables",))
        self.keyed(old.deliverables, new.deliverables, f"{path}.deliverables", "deliverable")

    def phases(self, old: MethodDefinition, new: MethodDefinition) -> None:
        old_keys = [phase.key for phase in old.phases]
        new_keys = [phase.key for phase in new.phases]
        for key in old_keys:
            if key not in new_keys:
                self.add("phase_removed", f"phases.{key}", True, f"The phase '{key}' was removed.")
        kept_old = [key for key in old_keys if key in new_keys]
        kept_new = [key for key in new_keys if key in old_keys]
        if kept_old != kept_new:
            self.add("phases_reordered", "phases", True, "The order of the phases changed.")
        last_kept = max((new_keys.index(key) for key in kept_new), default=-1)
        for index, key in enumerate(new_keys):
            if key in old_keys:
                continue
            if index > last_kept:
                self.add("phase_added", f"phases.{key}", False, f"The phase '{key}' was added.")
            else:
                self.add(
                    "phase_inserted",
                    f"phases.{key}",
                    True,
                    f"The phase '{key}' was inserted before an existing phase.",
                )
        old_map = {phase.key: phase for phase in old.phases}
        for phase in new.phases:
            before = old_map.get(phase.key)
            if before is None:
                continue
            path = f"phases.{phase.key}"
            self.attributes(before, phase, path, skip=("steps", "checkpoints", "raci"))
            if before.raci != phase.raci:
                self.add("raci_changed", f"{path}.raci", False, f"The RACI of {path} changed.")
            self.keyed(before.steps, phase.steps, f"{path}.steps", "step", inner=self.step)

    def checkpoints(self, old: MethodDefinition, new: MethodDefinition) -> None:
        old_map = {cp.key: (phase.key, cp) for phase in old.phases for cp in phase.checkpoints}
        new_map = {cp.key: (phase.key, cp) for phase in new.phases for cp in phase.checkpoints}
        for key, (phase_key, _) in old_map.items():
            if key not in new_map:
                self.add(
                    "checkpoint_removed",
                    f"phases.{phase_key}.checkpoints.{key}",
                    True,
                    f"The checkpoint '{key}' was removed.",
                )
        for key, (phase_key, checkpoint) in new_map.items():
            path = f"phases.{phase_key}.checkpoints.{key}"
            if key not in old_map:
                self.add("checkpoint_added", path, False, f"The checkpoint '{key}' was added.")
                continue
            old_phase_key, before = old_map[key]
            if old_phase_key != phase_key or _dump(before.position) != _dump(checkpoint.position):
                self.add(
                    "checkpoint_position_changed",
                    f"{path}.position",
                    True,
                    f"The position of the checkpoint '{key}' changed.",
                )
            if before.rule != checkpoint.rule:
                self.add(
                    "checkpoint_rule_changed",
                    f"{path}.rule",
                    True,
                    f"The rule of the checkpoint '{key}' changed.",
                )
            if before.paths != checkpoint.paths:
                self.add(
                    "checkpoint_paths_changed",
                    f"{path}.paths",
                    True,
                    f"The path filter of the checkpoint '{key}' changed.",
                )
            self.attributes(
                before, checkpoint, path, skip=("position", "rule", "outcomes", "paths")
            )
            self.keyed(
                before.outcomes,
                checkpoint.outcomes,
                f"{path}.outcomes",
                "outcome",
                removed_breaking=True,
                inner=self.outcome,
            )

    def outcome(self, old: Outcome, new: Outcome, path: str) -> None:
        routing = ("effect", "target_phase", "end_state")
        if any(getattr(old, name) != getattr(new, name) for name in routing):
            self.add("outcome_changed", path, True, f"Where the outcome {path} leads changed.")
        if old.sets_path != new.sets_path:
            if old.sets_path is None:
                self.add(
                    "outcome_path_added",
                    f"{path}.sets_path",
                    False,
                    f"The outcome {path} now sets a path.",
                )
            else:
                self.add(
                    "outcome_path_changed",
                    f"{path}.sets_path",
                    True,
                    f"The path the outcome {path} sets changed.",
                )
        self.attributes(old, new, path, skip=(*routing, "sets_path"))


def compare_definitions(old: MethodDefinition, new: MethodDefinition) -> DefinitionComparison:
    """Compare two method versions and sort every change into compatible or breaking.

    Breaking: a phase removed, re-keyed, inserted before an existing phase or
    reordered; a checkpoint or outcome removed; a checkpoint's rule, position or
    path filter changed; where an outcome leads, or the path it sets, changed
    (setting a path where none was set is compatible); a track, path group, path
    or end state removed; an end state's kind or a field's type changed.
    Everything else is compatible.

    Parameters
    ----------
    old
        The version projects run on now.
    new
        The candidate version.

    Returns
    -------
    DefinitionComparison
        ``compatible`` is True when no change is breaking.
    """
    comparer = _Comparer()
    comparer.attributes(old.meta, new.meta, "meta")
    comparer.attributes(old.settings, new.settings, "settings")
    comparer.keyed(old.tracks, new.tracks, "tracks", "track", removed_breaking=True)
    comparer.keyed(
        old.path_groups,
        new.path_groups,
        "path_groups",
        "path_group",
        removed_breaking=True,
        inner=comparer.path_group,
    )
    comparer.keyed(old.roles, new.roles, "roles", "role")
    comparer.keyed(old.authorities, new.authorities, "authorities", "authority")
    comparer.keyed(old.fields, new.fields, "fields", "field", inner=comparer.field)
    comparer.keyed(
        old.questionnaires,
        new.questionnaires,
        "questionnaires",
        "questionnaire",
        inner=comparer.questionnaire,
    )
    comparer.phases(old, new)
    comparer.checkpoints(old, new)
    comparer.keyed(
        old.end_states,
        new.end_states,
        "end_states",
        "end_state",
        removed_breaking=True,
        inner=comparer.end_state,
    )
    if _dump(old.intake) != _dump(new.intake):
        comparer.add("intake_changed", "intake", False, "The intake changed.")
    changes = comparer.changes
    return DefinitionComparison(
        compatible=not any(change.breaking for change in changes), changes=changes
    )
