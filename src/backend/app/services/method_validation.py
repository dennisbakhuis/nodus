"""Semantic validation of a method definition.

The schema in :mod:`app.schemas.method` checks shape and size; this module checks
that references resolve and that the flow is sound. Errors block publishing,
warnings do not. Each issue carries a dotted ``path`` into the definition whose
numeric segments are list indexes, so an editor can jump to the element.
"""

from collections import deque
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from typing import Literal

from app.schemas.method import (
    Checkpoint,
    Intake,
    KeyedModel,
    MethodDefinition,
    NumberRange,
    Option,
    Question,
    Questionnaire,
)
from app.services.method_logic import (
    PASS_EFFECTS,
    applies_to_track,
    is_default_rule,
    question_authority,
    reviewing_authorities,
)

Severity = Literal["error", "warning"]

ERROR_CODES = (
    "duplicate_key",
    "unknown_reference",
    "no_phases",
    "no_end_states",
    "phase_unreachable",
    "no_path_to_end",
    "outcome_target_missing",
    "return_not_earlier",
    "advance_without_next_phase",
    "end_state_kind_mismatch",
    "multiple_phase_end_checkpoints",
    "checkpoint_no_outcomes",
    "checkpoint_no_authority",
    "checkpoint_no_questionnaire",
    "checkpoint_no_pass_outcome",
    "wait_days_missing",
    "questionnaire_empty",
    "questionnaire_no_reviewer",
    "options_missing",
    "safe_type_mismatch",
    "invalid_range",
    "authority_role_mismatch",
    "excludes_all_tracks",
    "intake_no_default",
    "intake_invalid_rule",
    "intake_result_mismatch",
)
WARNING_CODES = (
    "phase_without_steps",
    "phase_without_checkpoint",
    "role_without_raci",
    "unused_field",
    "unused_questionnaire",
    "unused_authority",
    "single_outcome",
    "options_ignored",
    "outcome_target_ignored",
    "intake_rule_unreachable",
)
CHOICE_FIELD_TYPES = ("select", "multi_select")
END_STATE_KIND_FOR_EFFECT = {"stop": "stopped", "complete": "completed"}


@dataclass(frozen=True, slots=True)
class Issue:
    """A problem found in a method definition.

    Attributes
    ----------
    severity
        ``error`` blocks publishing; ``warning`` does not.
    code
        Stable machine code, one of :data:`ERROR_CODES` or :data:`WARNING_CODES`.
    message
        Explanation for the person editing the method.
    path
        Dotted path into the definition; numeric segments are list indexes.
    """

    severity: Severity
    code: str
    message: str
    path: str


def has_errors(issues: Iterable[Issue]) -> bool:
    """Tell whether any issue blocks publishing."""
    return any(issue.severity == "error" for issue in issues)


class _Validator:
    """Walk a definition once and collect issues."""

    def __init__(self, definition: MethodDefinition, known_methods: Collection[str] | None) -> None:
        self.d = definition
        self.known_methods = known_methods
        self.issues: list[Issue] = []
        self.track_keys = {track.key for track in definition.tracks}
        self.role_keys = {role.key for role in definition.roles}
        self.authority_keys = {authority.key for authority in definition.authorities}
        self.field_keys = {field.key for field in definition.fields}
        self.questionnaire_keys = {q.key for q in definition.questionnaires}
        self.phase_index: dict[str, int] = {}
        for index, phase in enumerate(definition.phases):
            self.phase_index.setdefault(phase.key, index)
        self.end_state_kinds: dict[str, str] = {}
        for end_state in definition.end_states:
            self.end_state_kinds.setdefault(end_state.key, end_state.kind)
        self.deliverable_keys = {
            deliverable.key
            for phase in definition.phases
            for step in phase.steps
            for deliverable in step.deliverables
        }
        self.used_fields: set[str] = set()
        self.used_questionnaires: set[str] = set()
        self.used_authorities: set[str] = set()

    def error(self, code: str, path: str, message: str) -> None:
        self.issues.append(Issue("error", code, message, path))

    def warn(self, code: str, path: str, message: str) -> None:
        self.issues.append(Issue("warning", code, message, path))

    def unique(self, entries: Iterable[tuple[str, str]], noun: str) -> None:
        """Report every repeated key among (path, key) pairs."""
        seen: set[str] = set()
        for path, key in entries:
            if key in seen:
                self.error("duplicate_key", path, f"The {noun} key '{key}' is used more than once.")
            seen.add(key)

    def unique_in(self, items: Sequence[KeyedModel], path: str, noun: str) -> None:
        """Report repeated keys within one list."""
        self.unique(((f"{path}.{i}.key", item.key) for i, item in enumerate(items)), noun)

    def ref(self, key: str | None, known: Collection[str], path: str, noun: str) -> bool:
        """Report a key that does not name an existing element; True when it resolves."""
        if key is None or key in known:
            return True
        self.error("unknown_reference", path, f"No {noun} with key '{key}' exists.")
        return False

    def use_authority(self, key: str | None, path: str) -> None:
        """Check an authority reference and remember it as used."""
        if key is not None and self.ref(key, self.authority_keys, path, "authority"):
            self.used_authorities.add(key)

    def tracks_filter(self, tracks: list[str] | None, path: str) -> None:
        if tracks is None:
            return
        if not tracks:
            self.error(
                "excludes_all_tracks", path, "An empty track list excludes every track; omit it."
            )
        for j, track in enumerate(tracks):
            self.ref(track, self.track_keys, f"{path}.{j}", "track")

    def run(self) -> list[Issue]:
        d = self.d
        self.unique_in(d.tracks, "tracks", "track")
        self.unique_in(d.roles, "roles", "role")
        self.unique_in(d.end_states, "end_states", "end state")
        self.check_authorities()
        self.check_fields()
        for i, questionnaire in enumerate(d.questionnaires):
            self.check_questionnaire(questionnaire, f"questionnaires.{i}")
        self.unique_in(d.questionnaires, "questionnaires", "questionnaire")
        self.check_phases()
        if not d.end_states:
            self.error("no_end_states", "end_states", "The method needs at least one end state.")
        if d.phases:
            self.check_flow()
        self.check_usage()
        if d.intake is not None:
            self.check_intake(d.intake)
        return self.issues

    def check_authorities(self) -> None:
        self.unique_in(self.d.authorities, "authorities", "authority")
        for i, authority in enumerate(self.d.authorities):
            path = f"authorities.{i}"
            if authority.kind == "role" and authority.role_key is None:
                self.error(
                    "authority_role_mismatch",
                    f"{path}.role_key",
                    f"The authority '{authority.key}' is a role and must name one.",
                )
            elif authority.kind == "team" and authority.role_key is not None:
                self.error(
                    "authority_role_mismatch",
                    f"{path}.role_key",
                    f"The authority '{authority.key}' is a team and cannot name a role.",
                )
            self.ref(authority.role_key, self.role_keys, f"{path}.role_key", "role")

    def check_options(
        self, options: Sequence[Option], needs_options: bool, path: str, owner: str
    ) -> None:
        self.unique_in(options, f"{path}.options", "option")
        if needs_options and not options:
            self.error(
                "options_missing", f"{path}.options", f"'{owner}' needs at least one option."
            )
        elif not needs_options and options:
            self.warn("options_ignored", f"{path}.options", f"Options on '{owner}' are not used.")

    def check_fields(self) -> None:
        self.unique_in(self.d.fields, "fields", "field")
        for i, field in enumerate(self.d.fields):
            path = f"fields.{i}"
            self.check_options(field.options, field.type in CHOICE_FIELD_TYPES, path, field.key)
            self.ref(
                field.required_from_phase,
                self.phase_index,
                f"{path}.required_from_phase",
                "phase",
            )

    def check_questionnaire(self, questionnaire: Questionnaire, path: str) -> None:
        self.unique_in(questionnaire.sections, f"{path}.sections", "section")
        self.unique_in(questionnaire.questions, f"{path}.questions", "question")
        if not questionnaire.questions:
            self.error(
                "questionnaire_empty",
                f"{path}.questions",
                f"The self-assessment '{questionnaire.key}' has no questions.",
            )
        self.use_authority(questionnaire.authority, f"{path}.authority")
        for j, key in enumerate(questionnaire.always_review):
            self.use_authority(key, f"{path}.always_review.{j}")
        uses_wait = (
            questionnaire.on_safe == "notify_wait" or questionnaire.on_flagged == "objection_window"
        )
        if uses_wait and not questionnaire.wait_days:
            self.error(
                "wait_days_missing",
                f"{path}.wait_days",
                f"The self-assessment '{questionnaire.key}' waits for objections "
                "and needs a number of days above zero.",
            )
        if questionnaire.on_safe == "notify_wait" and not reviewing_authorities(questionnaire):
            self.error(
                "questionnaire_no_reviewer",
                f"{path}.authority",
                f"The self-assessment '{questionnaire.key}' notifies reviewers but names none.",
            )
        section_keys = {section.key for section in questionnaire.sections}
        for j, question in enumerate(questionnaire.questions):
            self.check_question(questionnaire, question, f"{path}.questions.{j}", section_keys)

    def check_question(
        self,
        questionnaire: Questionnaire,
        question: Question,
        path: str,
        section_keys: Collection[str],
    ) -> None:
        self.ref(question.section, section_keys, f"{path}.section", "section")
        self.use_authority(question.authority, f"{path}.authority")
        self.check_options(question.options, question.type == "choice", path, question.key)
        safe = question.safe
        if safe is None:
            return
        expected = {
            "yes_no": isinstance(safe, bool),
            "choice": isinstance(safe, list),
            "number": isinstance(safe, NumberRange),
            "text": False,
        }[question.type]
        if not expected:
            self.error(
                "safe_type_mismatch",
                f"{path}.safe",
                f"The safe answer of '{question.key}' does not fit a {question.type} question.",
            )
            return
        if isinstance(safe, list):
            option_keys = {option.key for option in question.options}
            for k, key in enumerate(safe):
                self.ref(key, option_keys, f"{path}.safe.{k}", "option")
        if (
            isinstance(safe, NumberRange)
            and safe.min is not None
            and safe.max is not None
            and safe.min > safe.max
        ):
            self.error(
                "invalid_range", f"{path}.safe", f"The safe range of '{question.key}' is empty."
            )
        if question_authority(questionnaire, question) is None:
            self.error(
                "questionnaire_no_reviewer",
                f"{path}.authority",
                f"The question '{question.key}' can be flagged but has no reviewing authority.",
            )

    def check_phases(self) -> None:
        d = self.d
        if not d.phases:
            self.error("no_phases", "phases", "The method needs at least one phase.")
            return
        self.unique_in(d.phases, "phases", "phase")
        self.unique(
            (
                (f"phases.{i}.steps.{j}.key", step.key)
                for i, phase in enumerate(d.phases)
                for j, step in enumerate(phase.steps)
            ),
            "step",
        )
        self.unique(
            (
                (f"phases.{i}.steps.{j}.deliverables.{k}.key", deliverable.key)
                for i, phase in enumerate(d.phases)
                for j, step in enumerate(phase.steps)
                for k, deliverable in enumerate(step.deliverables)
            ),
            "deliverable",
        )
        self.unique(
            (
                (f"phases.{i}.checkpoints.{j}.key", checkpoint.key)
                for i, phase in enumerate(d.phases)
                for j, checkpoint in enumerate(phase.checkpoints)
            ),
            "checkpoint",
        )
        contexts: list[str | None] = [track.key for track in d.tracks] or [None]
        for i, phase in enumerate(d.phases):
            path = f"phases.{i}"
            for role_key in phase.raci:
                self.ref(role_key, self.role_keys, f"{path}.raci.{role_key}", "role")
            if not phase.steps:
                self.warn(
                    "phase_without_steps",
                    f"{path}.steps",
                    f"The phase '{phase.key}' has no steps.",
                )
            for j, step in enumerate(phase.steps):
                step_path = f"{path}.steps.{j}"
                for k, field_key in enumerate(step.fields):
                    if self.ref(field_key, self.field_keys, f"{step_path}.fields.{k}", "field"):
                        self.used_fields.add(field_key)
                self.tracks_filter(step.tracks, f"{step_path}.tracks")
            step_keys = {step.key for step in phase.steps}
            for j, checkpoint in enumerate(phase.checkpoints):
                self.check_checkpoint(i, checkpoint, f"{path}.checkpoints.{j}", step_keys)
            without = []
            for context in contexts:
                ends = [
                    j
                    for j, cp in enumerate(phase.checkpoints)
                    if cp.position == "phase_end" and applies_to_track(cp.tracks, context)
                ]
                if len(ends) > 1:
                    where = f" on track '{context}'" if context else ""
                    self.error(
                        "multiple_phase_end_checkpoints",
                        f"{path}.checkpoints.{ends[1]}",
                        f"The phase '{phase.key}' has more than one phase-end checkpoint{where}.",
                    )
                if not ends:
                    without.append(context)
            if without:
                self.warn(
                    "phase_without_checkpoint",
                    f"{path}.checkpoints",
                    f"The phase '{phase.key}' has no phase-end checkpoint; editors advance it.",
                )

    def check_checkpoint(
        self, phase_index: int, checkpoint: Checkpoint, path: str, step_keys: Collection[str]
    ) -> None:
        if checkpoint.position != "phase_end":
            self.ref(
                checkpoint.position.after_step, step_keys, f"{path}.position.after_step", "step"
            )
        form = checkpoint.form
        for k, key in enumerate(form.questionnaires):
            if self.ref(
                key, self.questionnaire_keys, f"{path}.form.questionnaires.{k}", "questionnaire"
            ):
                self.used_questionnaires.add(key)
        for k, key in enumerate(form.fields):
            if self.ref(key, self.field_keys, f"{path}.form.fields.{k}", "field"):
                self.used_fields.add(key)
        for k, key in enumerate(form.deliverables):
            self.ref(key, self.deliverable_keys, f"{path}.form.deliverables.{k}", "deliverable")
        self.unique_in(form.criteria, f"{path}.form.criteria", "criterion")
        for k, key in enumerate(checkpoint.authorities):
            self.use_authority(key, f"{path}.authorities.{k}")
        self.tracks_filter(checkpoint.tracks, f"{path}.tracks")
        rule = checkpoint.rule
        if rule in ("authority_decides", "objection_window") and not checkpoint.authorities:
            self.error(
                "checkpoint_no_authority",
                f"{path}.authorities",
                f"The checkpoint '{checkpoint.key}' needs at least one authority.",
            )
        if rule == "objection_window" and not checkpoint.wait_days:
            self.error(
                "wait_days_missing",
                f"{path}.wait_days",
                f"The checkpoint '{checkpoint.key}' needs a number of days above zero.",
            )
        if rule == "auto_if_safe" and not form.questionnaires:
            self.error(
                "checkpoint_no_questionnaire",
                f"{path}.form.questionnaires",
                f"The checkpoint '{checkpoint.key}' passes when safe and needs a self-assessment.",
            )
        self.check_outcomes(phase_index, checkpoint, path)

    def check_outcomes(self, phase_index: int, checkpoint: Checkpoint, path: str) -> None:
        outcomes = checkpoint.outcomes
        if not outcomes:
            self.error(
                "checkpoint_no_outcomes",
                f"{path}.outcomes",
                f"The checkpoint '{checkpoint.key}' has no outcomes.",
            )
            return
        if len(outcomes) == 1:
            self.warn(
                "single_outcome",
                f"{path}.outcomes",
                f"The checkpoint '{checkpoint.key}' has only one outcome.",
            )
        self.unique_in(outcomes, f"{path}.outcomes", "outcome")
        passes_by_itself = checkpoint.rule in ("auto_if_safe", "objection_window")
        if passes_by_itself and not any(o.effect in PASS_EFFECTS for o in outcomes):
            self.error(
                "checkpoint_no_pass_outcome",
                f"{path}.outcomes",
                f"The checkpoint '{checkpoint.key}' can pass by itself and needs an advance "
                "or complete outcome.",
            )
        is_final = phase_index == len(self.d.phases) - 1
        for k, outcome in enumerate(outcomes):
            out_path = f"{path}.outcomes.{k}"
            effect = outcome.effect
            if effect == "return":
                target = outcome.target_phase
                if target is None:
                    self.error(
                        "outcome_target_missing",
                        f"{out_path}.target_phase",
                        f"The outcome '{outcome.key}' returns but names no phase.",
                    )
                elif (
                    self.ref(target, self.phase_index, f"{out_path}.target_phase", "phase")
                    and self.phase_index[target] >= phase_index
                ):
                    self.error(
                        "return_not_earlier",
                        f"{out_path}.target_phase",
                        f"The outcome '{outcome.key}' must return to an earlier phase.",
                    )
            elif outcome.target_phase is not None:
                self.warn(
                    "outcome_target_ignored",
                    f"{out_path}.target_phase",
                    f"The outcome '{outcome.key}' does not return; its target phase is unused.",
                )
            if effect in END_STATE_KIND_FOR_EFFECT:
                self.check_end_state(outcome.key, outcome.end_state, effect, out_path)
            elif outcome.end_state is not None:
                self.warn(
                    "outcome_target_ignored",
                    f"{out_path}.end_state",
                    f"The outcome '{outcome.key}' does not end the flow; its end state is unused.",
                )
            if effect == "advance" and checkpoint.position == "phase_end" and is_final:
                self.error(
                    "advance_without_next_phase",
                    f"{out_path}.effect",
                    f"The outcome '{outcome.key}' advances from the final phase; use complete.",
                )

    def check_end_state(
        self, outcome_key: str, end_state: str | None, effect: str, path: str
    ) -> None:
        if end_state is None:
            self.error(
                "outcome_target_missing",
                f"{path}.end_state",
                f"The outcome '{outcome_key}' ends the flow but names no end state.",
            )
            return
        if not self.ref(end_state, self.end_state_kinds, f"{path}.end_state", "end state"):
            return
        expected = END_STATE_KIND_FOR_EFFECT[effect]
        if self.end_state_kinds[end_state] != expected:
            self.error(
                "end_state_kind_mismatch",
                f"{path}.end_state",
                f"The outcome '{outcome_key}' needs an end state of kind '{expected}'.",
            )

    def check_flow(self) -> None:
        """Check reachability and a way out for every phase, per track."""
        phases = self.d.phases
        count = len(phases)
        end = count
        contexts: list[str | None] = [track.key for track in self.d.tracks] or [None]
        unreachable: dict[int, list[str | None]] = {}
        stuck: dict[int, list[str | None]] = {}
        for context in contexts:
            edges: dict[int, set[int]] = {i: set() for i in range(count + 1)}
            for i, phase in enumerate(phases):
                applicable = [
                    cp for cp in phase.checkpoints if applies_to_track(cp.tracks, context)
                ]
                if i + 1 < count and not any(cp.position == "phase_end" for cp in applicable):
                    edges[i].add(i + 1)
                for checkpoint in applicable:
                    for outcome in checkpoint.outcomes:
                        if outcome.effect == "advance" and checkpoint.position == "phase_end":
                            if i + 1 < count:
                                edges[i].add(i + 1)
                        elif (
                            outcome.effect == "return" and outcome.target_phase in self.phase_index
                        ):
                            edges[i].add(self.phase_index[outcome.target_phase])
                        elif outcome.effect in END_STATE_KIND_FOR_EFFECT:
                            edges[i].add(end)
            reachable = _reach(edges, [0])
            reverse: dict[int, set[int]] = {i: set() for i in range(count + 1)}
            for source, targets in edges.items():
                for target in targets:
                    reverse[target].add(source)
            finishing = _reach(reverse, [end, count - 1])
            for i in range(count):
                if i not in reachable:
                    unreachable.setdefault(i, []).append(context)
                elif i not in finishing:
                    stuck.setdefault(i, []).append(context)
        for i, failing in unreachable.items():
            self.error(
                "phase_unreachable",
                f"phases.{i}",
                f"The phase '{phases[i].key}' cannot be reached{_on_tracks(failing)}.",
            )
        for i, failing in stuck.items():
            self.error(
                "no_path_to_end",
                f"phases.{i}",
                f"From the phase '{phases[i].key}' no path leads to an end state "
                f"or the final phase{_on_tracks(failing)}.",
            )

    def check_usage(self) -> None:
        d = self.d
        raci_roles = {role for phase in d.phases for role in phase.raci}
        for i, role in enumerate(d.roles):
            if role.key not in raci_roles:
                self.warn(
                    "role_without_raci", f"roles.{i}", f"The role '{role.key}' has no RACI entry."
                )
        for i, field in enumerate(d.fields):
            if field.key not in self.used_fields and field.required_from_phase is None:
                self.warn(
                    "unused_field", f"fields.{i}", f"The field '{field.key}' is not asked anywhere."
                )
        for i, questionnaire in enumerate(d.questionnaires):
            if questionnaire.key not in self.used_questionnaires:
                self.warn(
                    "unused_questionnaire",
                    f"questionnaires.{i}",
                    f"The self-assessment '{questionnaire.key}' is not used by any checkpoint.",
                )
        for i, authority in enumerate(d.authorities):
            if authority.key not in self.used_authorities:
                self.warn(
                    "unused_authority",
                    f"authorities.{i}",
                    f"The authority '{authority.key}' does not decide or review anything.",
                )

    def check_intake(self, intake: Intake) -> None:
        self.unique_in(intake.questions, "intake.questions", "intake question")
        self.unique_in(intake.rules, "intake.rules", "intake rule")
        self.unique_in(intake.results, "intake.results", "intake result")
        question_keys = {question.key for question in intake.questions}
        result_keys = {result.key for result in intake.results}
        default_seen = False
        for i, rule in enumerate(intake.rules):
            path = f"intake.rules.{i}"
            if default_seen:
                self.warn(
                    "intake_rule_unreachable",
                    path,
                    f"The intake rule '{rule.key}' follows a rule that always matches.",
                )
            for j, condition in enumerate(rule.conditions):
                self.ref(
                    condition.question,
                    question_keys,
                    f"{path}.conditions.{j}.question",
                    "intake question",
                )
            if rule.min_yes is not None:
                keys = rule.min_yes.questions
                for j, key in enumerate(keys or []):
                    self.ref(key, question_keys, f"{path}.min_yes.questions.{j}", "intake question")
                considered = len(set(keys)) if keys is not None else len(question_keys)
                if rule.min_yes.count > considered:
                    self.error(
                        "intake_invalid_rule",
                        f"{path}.min_yes.count",
                        f"The intake rule '{rule.key}' asks for more yes answers than it counts.",
                    )
            self.ref(rule.result, result_keys, f"{path}.result", "intake result")
            default_seen = default_seen or is_default_rule(rule)
        if not intake.rules or not is_default_rule(intake.rules[-1]):
            self.error(
                "intake_no_default",
                "intake.rules",
                "The last intake rule must have no conditions so that every answer has a result.",
            )
        for i, result in enumerate(intake.results):
            self.check_intake_result(i, result.kind, result.track, result.tracks, result.method)

    def check_intake_result(
        self, index: int, kind: str, track: str | None, tracks: list[str], method: str | None
    ) -> None:
        path = f"intake.results.{index}"
        if kind == "track":
            if track is None:
                self.error(
                    "intake_result_mismatch", f"{path}.track", "A track result names a track."
                )
            self.ref(track, self.track_keys, f"{path}.track", "track")
        elif kind == "paired":
            if len(tracks) != 2 or tracks[0] == tracks[1]:
                self.error(
                    "intake_result_mismatch",
                    f"{path}.tracks",
                    "A paired result names two different tracks.",
                )
            for j, key in enumerate(tracks):
                self.ref(key, self.track_keys, f"{path}.tracks.{j}", "track")
        elif kind == "method":
            if method is None:
                self.error(
                    "intake_result_mismatch", f"{path}.method", "A method result names a method."
                )
            elif self.known_methods is not None:
                self.ref(method, self.known_methods, f"{path}.method", "published method")
        elif kind == "proceed" and self.track_keys:
            self.error(
                "intake_result_mismatch",
                f"{path}.kind",
                "This method has tracks; a result that enters it must name a track.",
            )


def _reach(edges: dict[int, set[int]], starts: Iterable[int]) -> set[int]:
    """Return every node reachable from ``starts``."""
    seen = set(starts)
    queue = deque(seen)
    while queue:
        for target in edges[queue.popleft()]:
            if target not in seen:
                seen.add(target)
                queue.append(target)
    return seen


def _on_tracks(contexts: list[str | None]) -> str:
    """Describe the tracks an issue applies to, or nothing for a method without tracks."""
    names = [context for context in contexts if context]
    return f" on track {', '.join(repr(name) for name in names)}" if names else ""


def validate_definition(
    definition: MethodDefinition, known_methods: Collection[str] | None = None
) -> list[Issue]:
    """Check a parsed method definition for errors and warnings.

    Parameters
    ----------
    definition
        The definition to check.
    known_methods
        Keys of published methods an intake ``method`` result may point to. When
        None, those references are not checked.

    Returns
    -------
    list[Issue]
        Every issue found, errors and warnings, in document order per check.
    """
    return _Validator(definition, known_methods).run()
