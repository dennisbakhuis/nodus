"""Self-assessments at checkpoints, specialist reviews and the objection window.

Editors fill in a checkpoint's questionnaires on a draft attempt; the questions
are copied onto the draft when it is created, so a later method change does not
alter it. Submitting evaluates the answers: everything safe passes at once or
opens an objection window, and flagged answers open a review for the
authorities of the flagged questions only. Reviewers approve (with conditions),
reject or ask for more information, which pauses the window until the editors
reply. A window that runs out without objection passes as a system decision the
first time anyone reads the attempt after its due date.

The attempt's ``answers`` column holds a JSON document with the answers and
notes per questionnaire and question, the review mode, the waiting days, the
replies and the "continuing at own risk" record; ``questions_snapshot`` holds
the questionnaires as asked. The current time is read from
:func:`app.time_utils.now_utc` at call time, so tests can move the clock.
"""

import math
import uuid
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, select

from app import time_utils
from app.models.decision import CheckpointReview, ReviewStatus
from app.models.method import AuthorityBinding
from app.models.project import (
    AttemptKind,
    AttemptStatus,
    CheckpointAttempt,
    Project,
)
from app.models.team import Team
from app.models.user import User
from app.schemas.method import (
    AfterStep,
    Checkpoint,
    MethodDefinition,
    NumberRange,
    Outcome,
    Phase,
    Question,
    Questionnaire,
)
from app.services import project_decisions as decisions
from app.services.grants import actor_snapshot
from app.services.method_logic import (
    PASS_EFFECTS,
    QuestionnaireEvaluation,
    add_working_days,
    evaluate_questionnaire,
    is_flagged,
    pass_outcome,
    question_authority,
)
from app.services.project_checkpoints import (
    AUTHORITY_RULE,
    TEAM_RULE,
    DecisionInput,
    add_decision_actions,
    applicable_checkpoints,
    authority_label,
    current_blockers,
    decided_attempts,
    find_checkpoint,
    next_attempt_no,
    passed_since_entry,
    require_not_blocked,
    validate_outcome,
)
from app.services.projects import (
    END_STATUSES,
    ActionInput,
    Definitions,
    ProjectConflictError,
    ProjectForbiddenError,
    ProjectInputError,
    ProjectNotFoundError,
    add_event,
    aware,
    aware_or_none,
    can_edit,
    check_url,
    dumps,
    is_admin,
    loads,
    new_action,
    require_editor,
)

WINDOW_RULE = decisions.WINDOW_RULE
AUTO_RULE = "auto_if_safe"
MODE_PASS = "pass"
MODE_WINDOW = "window"
MODE_DECIDE = "decide"
MODE_RANK = {MODE_PASS: 0, MODE_WINDOW: 1, MODE_DECIDE: 2}
SYSTEM_SAFE = "Automatic: all answers safe"
RESULT_APPROVE = "approve"
RESULT_CONDITIONS = "approve_with_conditions"
RESULT_REJECT = "reject"
RESULT_MORE_INFO = "more_info"
RESULTS = (RESULT_APPROVE, RESULT_CONDITIONS, RESULT_REJECT, RESULT_MORE_INFO)
MAX_TEXT_ANSWER = 4000
MAX_NOTE = 2000
OPEN_REVIEW = (ReviewStatus.Pending.value, ReviewStatus.MoreInfo.value)

Answers = dict[str, dict[str, Any]]


class AssessmentIncompleteError(ProjectInputError):
    """Submitting is blocked because required answers are missing."""

    def __init__(self, missing: list[dict[str, str]]) -> None:
        super().__init__("Answer every required question before submitting")
        self.missing = missing


@dataclass(frozen=True, slots=True)
class ReviewInput:
    """A reviewer's result on an attempt."""

    result: str
    authority_key: str | None = None
    outcome_key: str | None = None
    rationale: str | None = None
    conditions: tuple[ActionInput, ...] = ()
    stop_reason: str | None = None
    lesson_learned: str | None = None
    on_behalf: str | None = None


@dataclass
class Plan:
    """What submitting the answers now would do."""

    mode: str
    authorities: list[str]
    wait_days: int | None
    flagged: list[tuple[str, str]] = field(default_factory=list)
    missing: list[tuple[str, str]] = field(default_factory=list)
    evaluations: dict[str, QuestionnaireEvaluation] = field(default_factory=dict)


def now() -> datetime:
    """Return the current time from the replaceable clock."""
    return time_utils.now_utc()


def working_days_between(start: date, end: date) -> int:
    """Count the working days after ``start`` up to and including ``end``."""
    if end <= start:
        return 0
    count = 0
    current = start
    while current < end:
        current += timedelta(days=1)
        if current.weekday() < 5:
            count += 1
    return count


def _blank(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str):
        return not value.strip()
    return isinstance(value, list | tuple) and not value


def _unique(values: Iterable[str | None]) -> list[str]:
    return list(dict.fromkeys(v for v in values if v))


def doc_of(attempt: CheckpointAttempt) -> dict[str, Any]:
    """Return the attempt's self-assessment document (answers, notes, mode, replies)."""
    return loads(attempt.answers)


def _answers(doc: Mapping[str, Any]) -> Answers:
    raw = doc.get("answers")
    if not isinstance(raw, dict):
        return {}
    return {k: dict(v) for k, v in raw.items() if isinstance(v, dict)}


def _notes(doc: Mapping[str, Any]) -> dict[str, dict[str, str]]:
    raw = doc.get("notes")
    if not isinstance(raw, dict):
        return {}
    return {k: {q: str(n) for q, n in v.items()} for k, v in raw.items() if isinstance(v, dict)}


def snapshot_of(attempt: CheckpointAttempt) -> list[Questionnaire]:
    """Return the questionnaires as they were asked on this attempt."""
    raw = loads(attempt.questions_snapshot).get("questionnaires")
    result: list[Questionnaire] = []
    for item in raw if isinstance(raw, list) else []:
        try:
            result.append(Questionnaire.model_validate(item))
        except ValueError:
            continue
    return result


def checkpoint_questionnaires(
    definition: MethodDefinition, checkpoint: Checkpoint
) -> list[Questionnaire]:
    """Return the method's questionnaires the checkpoint's form names, in form order."""
    by_key = {q.key: q for q in definition.questionnaires}
    return [by_key[key] for key in checkpoint.form.questionnaires if key in by_key]


def has_assessment(checkpoint: Checkpoint) -> bool:
    """Whether the checkpoint's form has a self-assessment."""
    return bool(checkpoint.form.questionnaires)


def _flaggable(question: Question) -> bool:
    return question.safe is not None and question.type != "text"


def plan_submission(
    checkpoint: Checkpoint, questionnaires: Sequence[Questionnaire], answers: Answers
) -> Plan:
    """Evaluate the answers and say what submitting them would do.

    Parameters
    ----------
    checkpoint
        The checkpoint, for its rule, authorities and waiting days.
    questionnaires
        The questionnaires as asked (the attempt's snapshot).
    answers
        Answers per questionnaire key, then per question key.

    Returns
    -------
    Plan
        The review mode (``pass``, ``window`` or ``decide``), the authorities
        that review, the waiting days, and the flagged and missing questions.
    """
    evaluations = {
        q.key: evaluate_questionnaire(q, answers.get(q.key) or {}) for q in questionnaires
    }
    flagged = [(q.key, k) for q in questionnaires for k in evaluations[q.key].flagged_question_keys]
    missing = [(q.key, k) for q in questionnaires for k in evaluations[q.key].missing]
    modes: list[str] = []
    waits: list[int] = []
    named: list[str] = []
    flagged_named: list[str] = []
    for questionnaire in questionnaires:
        evaluation = evaluations[questionnaire.key]
        named += evaluation.authorities_to_review
        if evaluation.flagged_question_keys:
            flagged_named += evaluation.authorities_to_review
            if questionnaire.on_flagged == "decide":
                modes.append(MODE_DECIDE)
            else:
                modes.append(MODE_WINDOW)
                waits.append(questionnaire.wait_days or 0)
        elif evaluation.authorities_to_review:
            if questionnaire.on_safe == "notify_wait":
                modes.append(MODE_WINDOW)
                waits.append(questionnaire.wait_days or 0)
            else:
                modes.append(MODE_DECIDE)
    fallback = checkpoint.wait_days or decisions.DEFAULT_WAIT_DAYS
    if checkpoint.rule == WINDOW_RULE:
        authorities = _unique([*checkpoint.authorities, *named])
        return Plan(MODE_WINDOW, authorities, fallback, flagged, missing, evaluations)
    if checkpoint.rule == AUTHORITY_RULE:
        authorities = _unique([*checkpoint.authorities, *flagged_named])
        return Plan(MODE_DECIDE, authorities, None, flagged, missing, evaluations)
    authorities = _unique(named)
    mode = max(modes, key=lambda m: MODE_RANK[m], default=MODE_PASS)
    if not authorities:
        mode = MODE_PASS
    wait = (max((w for w in waits if w), default=0) or fallback) if mode == MODE_WINDOW else None
    return Plan(mode, authorities, wait, flagged, missing, evaluations)


def _check_answer(question: Question, value: Any) -> Any:
    """Return the answer to store, or raise ProjectInputError when it does not fit the question."""
    if value is None:
        return None
    if question.type == "yes_no":
        if not isinstance(value, bool):
            raise ProjectInputError(f"'{question.key}' takes yes or no (true or false)")
        return value
    if question.type == "choice":
        keys = {o.key for o in question.options}
        chosen = value if isinstance(value, list) else [value]
        if (
            not chosen
            or len(chosen) > len(keys)
            or not all(isinstance(c, str) and c in keys for c in chosen)
        ):
            raise ProjectInputError(f"'{question.key}' takes one of its option keys")
        distinct = list(dict.fromkeys(chosen))
        if len(distinct) > 1:
            raise ProjectInputError(f"'{question.key}' takes a single option key")
        return distinct[0]
    if question.type == "number":
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise ProjectInputError(f"'{question.key}' takes a number")
        if not math.isfinite(value):
            raise ProjectInputError(f"'{question.key}' takes a finite number")
        return value
    if not isinstance(value, str):
        raise ProjectInputError(f"'{question.key}' takes a text")
    if len(value) > MAX_TEXT_ANSWER:
        raise ProjectInputError(f"'{question.key}' takes at most {MAX_TEXT_ANSWER} characters")
    return value


def merge_answers(
    questionnaires: Sequence[Questionnaire],
    doc: dict[str, Any],
    answers: Mapping[str, Mapping[str, Any]] | None,
    notes: Mapping[str, Mapping[str, str | None]] | None,
) -> list[tuple[str, str]]:
    """Merge new answers and notes into the document; returns the questions whose answer changed.

    Raises
    ------
    ProjectInputError
        An unknown questionnaire or question, or an answer of the wrong type.
    """
    by_key = {q.key: q for q in questionnaires}
    current = _answers(doc)
    current_notes = _notes(doc)
    changed: list[tuple[str, str]] = []
    for qnr_key, values in (answers or {}).items():
        questionnaire = by_key.get(qnr_key)
        if questionnaire is None:
            raise ProjectInputError(f"This checkpoint has no self-assessment '{qnr_key}'")
        questions = {q.key: q for q in questionnaire.questions}
        target = current.setdefault(qnr_key, {})
        for q_key, value in values.items():
            question = questions.get(q_key)
            if question is None:
                raise ProjectInputError(f"Self-assessment '{qnr_key}' has no question '{q_key}'")
            clean = _check_answer(question, value)
            if _blank(clean):
                if q_key in target:
                    changed.append((qnr_key, q_key))
                target.pop(q_key, None)
            elif target.get(q_key) != clean:
                target[q_key] = clean
                changed.append((qnr_key, q_key))
    for qnr_key, values in (notes or {}).items():
        questionnaire = by_key.get(qnr_key)
        if questionnaire is None:
            raise ProjectInputError(f"This checkpoint has no self-assessment '{qnr_key}'")
        keys = {q.key for q in questionnaire.questions}
        target_notes = current_notes.setdefault(qnr_key, {})
        for q_key, note in values.items():
            if q_key not in keys:
                raise ProjectInputError(f"Self-assessment '{qnr_key}' has no question '{q_key}'")
            text = (note or "").strip()
            if len(text) > MAX_NOTE:
                raise ProjectInputError(f"A note takes at most {MAX_NOTE} characters")
            if text:
                target_notes[q_key] = text
            else:
                target_notes.pop(q_key, None)
    doc["answers"] = {k: v for k, v in current.items() if v}
    doc["notes"] = {k: v for k, v in current_notes.items() if v}
    return list(dict.fromkeys(changed))


def _team_names(
    session: Session, method_id: uuid.UUID, definition: MethodDefinition
) -> dict[str, tuple[str, str | None]]:
    """Return authority key -> (label, bound team name) for every authority of the method."""
    rows = session.exec(
        select(AuthorityBinding).where(AuthorityBinding.method_id == method_id)
    ).all()
    teams: dict[str, str | None] = {}
    for row in rows:
        team = session.get(Team, row.team_id)
        teams[row.authority_key] = team.name if team is not None else None
    return {a.key: (a.label, teams.get(a.key)) for a in definition.authorities}


def _reviewer(
    key: str | None, names: Mapping[str, tuple[str, str | None]]
) -> dict[str, Any] | None:
    if key is None:
        return None
    label, team = names.get(key, (key, None))
    return {"authority_key": key, "label": label, "team_name": team}


def _safe_text(question: Question) -> str | None:
    safe = question.safe
    if safe is None or question.type == "text":
        return None
    if isinstance(safe, bool):
        return "Yes" if safe else "No"
    if isinstance(safe, NumberRange):
        if safe.min is not None and safe.max is not None:
            return f"{safe.min:g} to {safe.max:g}"
        if safe.min is not None:
            return f"At least {safe.min:g}"
        if safe.max is not None:
            return f"At most {safe.max:g}"
        return None
    labels = {o.key: o.label for o in question.options}
    return " or ".join(labels.get(k, k) for k in safe)


def _evaluation(question: Question, value: Any) -> str:
    if _blank(value):
        return "missing" if question.required else "unanswered"
    return "flagged" if is_flagged(question, value) else "safe"


def question_dict(
    questionnaire: Questionnaire,
    question: Question,
    answers: Answers,
    notes: Mapping[str, Mapping[str, str]],
    previous: Answers | None,
    names: Mapping[str, tuple[str, str | None]],
) -> dict[str, Any]:
    """Return one question with its answer, note, live evaluation and reviewer."""
    value = (answers.get(questionnaire.key) or {}).get(question.key)
    before = (previous or {}).get(questionnaire.key, {}).get(question.key)
    safe: Any = question.safe
    if isinstance(safe, NumberRange):
        safe = {"min": safe.min, "max": safe.max}
    return {
        "key": question.key,
        "text": question.text,
        "type": question.type,
        "options": [{"key": o.key, "label": o.label} for o in question.options],
        "safe": safe,
        "safe_text": _safe_text(question),
        "required": question.required,
        "section": question.section,
        "guidance": question.guidance,
        "guidance_url": question.guidance_url,
        "answer": value,
        "note": (notes.get(questionnaire.key) or {}).get(question.key),
        "evaluation": _evaluation(question, value),
        "reviewer": (
            _reviewer(question_authority(questionnaire, question), names)
            if _flaggable(question)
            else None
        ),
        "previous_answer": before,
        "changed": previous is not None and before != value,
    }


def _questionnaire_dict(
    questionnaire: Questionnaire,
    answers: Answers,
    notes: Mapping[str, Mapping[str, str]],
    previous: Answers | None,
    names: Mapping[str, tuple[str, str | None]],
) -> dict[str, Any]:
    questions = [
        question_dict(questionnaire, q, answers, notes, previous, names)
        for q in questionnaire.questions
    ]
    return {
        "key": questionnaire.key,
        "label": questionnaire.label,
        "intro": questionnaire.intro,
        "help": questionnaire.help,
        "sections": [
            {"key": s.key, "label": s.label, "description": s.description}
            for s in questionnaire.sections
        ],
        "on_safe": questionnaire.on_safe,
        "on_flagged": questionnaire.on_flagged,
        "wait_days": questionnaire.wait_days,
        "questions": questions,
        "answered": sum(1 for q in questions if q["required"] and not _blank(q["answer"])),
        "total": sum(1 for q in questions if q["required"]),
        "flagged": sum(1 for q in questions if q["evaluation"] == "flagged"),
        "missing": sum(1 for q in questions if q["evaluation"] == "missing"),
    }


def progress_of(questionnaires: Sequence[Questionnaire], doc: Mapping[str, Any]) -> dict[str, int]:
    """Return answered, total, flagged and missing counts over all questionnaires.

    Only required questions count towards ``answered`` and ``total``.
    """
    answers = _answers(doc)
    counts = {"answered": 0, "total": 0, "flagged": 0, "missing": 0}
    for questionnaire in questionnaires:
        given = answers.get(questionnaire.key) or {}
        for question in questionnaire.questions:
            state = _evaluation(question, given.get(question.key))
            if question.required:
                counts["total"] += 1
                counts["answered"] += 0 if _blank(given.get(question.key)) else 1
            counts["flagged"] += 1 if state == "flagged" else 0
            counts["missing"] += 1 if state == "missing" else 0
    return counts


def _diff(
    questionnaires: Sequence[Questionnaire], answers: Answers, previous: Answers | None
) -> list[dict[str, Any]]:
    if previous is None:
        return []
    result = []
    for questionnaire in questionnaires:
        for question in questionnaire.questions:
            before = (previous.get(questionnaire.key) or {}).get(question.key)
            after = (answers.get(questionnaire.key) or {}).get(question.key)
            if before != after:
                result.append(
                    {
                        "questionnaire_key": questionnaire.key,
                        "question_key": question.key,
                        "text": question.text,
                        "before": before,
                        "after": after,
                    }
                )
    return result


def _attempts_at(
    session: Session, project: Project, checkpoint_key: str
) -> list[CheckpointAttempt]:
    rows = session.exec(
        select(CheckpointAttempt)
        .where(CheckpointAttempt.project_id == project.id)
        .where(CheckpointAttempt.checkpoint_key == checkpoint_key)
    ).all()
    return sorted(rows, key=lambda a: (a.attempt_no, aware(a.created_at)))


def previous_attempt(session: Session, attempt: CheckpointAttempt) -> CheckpointAttempt | None:
    """Return the attempt this one follows: its prefill source, else the latest earlier one."""
    stored = doc_of(attempt).get("previous_attempt_id")
    if stored:
        try:
            row = session.get(CheckpointAttempt, uuid.UUID(str(stored)))
        except ValueError:
            row = None
        if row is not None:
            return row
    project = session.get(Project, attempt.project_id)
    if project is None or attempt.checkpoint_key is None:
        return None
    earlier = [
        a
        for a in _attempts_at(session, project, attempt.checkpoint_key)
        if a.id != attempt.id
        and a.attempt_no < attempt.attempt_no
        and a.status != AttemptStatus.Draft.value
        and _answers(doc_of(a))
    ]
    return earlier[-1] if earlier else None


def _latest_with_answers(
    session: Session, project: Project, checkpoint_key: str
) -> CheckpointAttempt | None:
    rows = [
        a
        for a in _attempts_at(session, project, checkpoint_key)
        if a.status != AttemptStatus.Draft.value and _answers(doc_of(a))
    ]
    return rows[-1] if rows else None


def _prefill_source(
    session: Session,
    project: Project,
    checkpoint_key: str,
    questionnaires: Sequence[Questionnaire],
) -> CheckpointAttempt | None:
    """Return the attempt whose answers prefill a new assessment, or None.

    The latest submitted attempt at the same checkpoint wins. Without one, the
    latest submitted attempt of the project at another checkpoint that asked
    one of the same questionnaires is used.
    """
    same = _latest_with_answers(session, project, checkpoint_key)
    if same is not None:
        return same
    wanted = {q.key for q in questionnaires}
    rows = session.exec(
        select(CheckpointAttempt)
        .where(CheckpointAttempt.project_id == project.id)
        .where(CheckpointAttempt.status != AttemptStatus.Draft.value)
        .where(col(CheckpointAttempt.checkpoint_key).is_not(None))
    ).all()
    candidates = [
        a
        for a in rows
        if a.checkpoint_key != checkpoint_key
        and a.questions_snapshot is not None
        and _answers(doc_of(a))
        and wanted & {q.key for q in snapshot_of(a)}
    ]
    return max(candidates, key=lambda a: aware(a.created_at), default=None)


def find_draft(session: Session, project: Project, checkpoint_key: str) -> CheckpointAttempt | None:
    """Return the draft attempt at a checkpoint, or None."""
    rows = [
        a
        for a in _attempts_at(session, project, checkpoint_key)
        if a.status == AttemptStatus.Draft.value
    ]
    return rows[0] if rows else None


def _passed_now(session: Session, project: Project, checkpoint_key: str) -> bool:
    return checkpoint_key in passed_since_entry(project, decided_attempts(session, project))


def _checkpoint(
    definitions: Definitions, project: Project, checkpoint_key: str
) -> tuple[MethodDefinition, Phase, Checkpoint]:
    definition = definitions.of(project)
    found = find_checkpoint(definition, checkpoint_key)
    if found is None:
        raise ProjectNotFoundError(f"The method has no checkpoint '{checkpoint_key}'")
    return definition, found[0], found[1]


def _edit_block(
    session: Session, project: Project, definition: MethodDefinition, checkpoint: Checkpoint
) -> str | None:
    """Return why the self-assessment cannot be filled in now, or None."""
    if not has_assessment(checkpoint):
        return f"Checkpoint '{checkpoint.label}' has no self-assessment"
    if checkpoint.rule == TEAM_RULE:
        return f"Checkpoint '{checkpoint.label}' is recorded by the team; record it directly"
    if project.archived_at is not None:
        return "Project is archived"
    if project.status in END_STATUSES:
        return f"The project is {project.status}; reopen it first"
    if checkpoint.key not in {cp.key for cp in applicable_checkpoints(definition, project)}:
        return f"Checkpoint '{checkpoint.label}' does not apply to the project's current phase"
    if decisions.open_attempt(session, project, checkpoint.key) is not None:
        return (
            f"'{checkpoint.label}' has been submitted and waits for review; "
            "answer a question from a reviewer with a reply"
        )
    if _passed_now(session, project, checkpoint.key):
        return f"'{checkpoint.label}' has already passed"
    return None


def _new_doc(
    previous: CheckpointAttempt | None, questionnaires: Sequence[Questionnaire]
) -> dict[str, Any]:
    doc: dict[str, Any] = {"answers": {}, "notes": {}, "previous_attempt_id": None}
    if previous is None:
        return doc
    source = doc_of(previous)
    old_answers = _answers(source)
    old_notes = _notes(source)
    for questionnaire in questionnaires:
        keys = {q.key for q in questionnaire.questions}
        kept = {k: v for k, v in (old_answers.get(questionnaire.key) or {}).items() if k in keys}
        kept_notes = {
            k: v for k, v in (old_notes.get(questionnaire.key) or {}).items() if k in keys
        }
        if kept:
            doc["answers"][questionnaire.key] = kept
        if kept_notes:
            doc["notes"][questionnaire.key] = kept_notes
    doc["previous_attempt_id"] = str(previous.id)
    return doc


def _attempt_label(attempt: CheckpointAttempt | None, definition: MethodDefinition) -> str | None:
    """Return the label of the checkpoint an attempt was made at, or None."""
    if attempt is None:
        return None
    found = find_checkpoint(definition, attempt.checkpoint_key) if attempt.checkpoint_key else None
    return found[1].label if found else attempt.checkpoint_label


def _snapshot(questionnaires: Sequence[Questionnaire]) -> str:
    return dumps(
        {
            "taken_at": now().isoformat(),
            "questionnaires": [q.model_dump(mode="json") for q in questionnaires],
        }
    )


def ensure_draft(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    checkpoint_key: str,
) -> CheckpointAttempt:
    """Return the checkpoint's draft, creating it (snapshot and prefill) when there is none.

    Raises
    ------
    ProjectForbiddenError
        The caller is not an editor.
    ProjectConflictError
        The checkpoint has no self-assessment, does not apply now, is submitted
        or passed, or the project is ended or archived.
    """
    require_editor(session, project, actor)
    definition, _, checkpoint = _checkpoint(definitions, project, checkpoint_key)
    blocked = _edit_block(session, project, definition, checkpoint)
    if blocked is not None:
        raise ProjectConflictError(blocked)
    draft = find_draft(session, project, checkpoint.key)
    if draft is not None:
        return draft
    questionnaires = checkpoint_questionnaires(definition, checkpoint)
    previous = _prefill_source(session, project, checkpoint.key, questionnaires)
    actor_id, actor_name = actor_snapshot(actor)
    draft = CheckpointAttempt(
        project_id=project.id,
        kind=AttemptKind.Checkpoint.value,
        checkpoint_key=checkpoint.key,
        method_version_id=project.method_version_id,
        attempt_no=next_attempt_no(session, project, checkpoint.key),
        status=AttemptStatus.Draft.value,
        checkpoint_label=checkpoint.label,
        questions_snapshot=_snapshot(questionnaires),
        answers=dumps(_new_doc(previous, questionnaires)),
        submitted_by_id=actor_id,
        submitted_by_name=actor_name,
        created_at=now(),
    )
    session.add(draft)
    session.commit()
    session.refresh(draft)
    return draft


def save_answers(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    checkpoint_key: str,
    answers: Mapping[str, Mapping[str, Any]] | None,
    notes: Mapping[str, Mapping[str, str | None]] | None,
) -> CheckpointAttempt:
    """Autosave answers and notes on the draft (created when missing); partial answers allowed."""
    draft = ensure_draft(session, project, actor, definitions, checkpoint_key)
    doc = doc_of(draft)
    merge_answers(snapshot_of(draft), doc, answers, notes)
    doc["updated_at"] = now().isoformat()
    draft.answers = dumps(doc)
    session.add(draft)
    session.commit()
    session.refresh(draft)
    return draft


def discard_draft(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    checkpoint_key: str,
) -> None:
    """Delete the draft of a checkpoint (editors); nothing happens when there is none."""
    require_editor(session, project, actor)
    _checkpoint(definitions, project, checkpoint_key)
    draft = find_draft(session, project, checkpoint_key)
    if draft is not None:
        session.delete(draft)
        session.commit()


def _missing_list(
    questionnaires: Sequence[Questionnaire], missing: Sequence[tuple[str, str]]
) -> list[dict[str, str]]:
    texts = {(qn.key, q.key): q.text for qn in questionnaires for q in qn.questions}
    return [
        {"questionnaire_key": qn, "question_key": q, "text": texts.get((qn, q), q)}
        for qn, q in missing
    ]


def _evidence_links(evidence: Sequence[decisions.EvidenceLink]) -> list[dict[str, str]]:
    if len(evidence) > decisions.MAX_EVIDENCE:
        raise ProjectInputError(f"At most {decisions.MAX_EVIDENCE} evidence links")
    links = []
    for link in evidence:
        label = link.label.strip()
        if not label:
            raise ProjectInputError("An evidence link needs a label")
        links.append({"label": label[:200], "url": check_url(link.url)})
    return links


def _system_closing(outcome: Outcome, name: str, decision_date: date) -> decisions.Closing:
    return decisions.Closing(
        outcome=outcome,
        effect_data=DecisionInput(outcome_key=outcome.key),
        authority_key=None,
        rationale=None,
        on_behalf=None,
        admin_override=False,
        decided_by_id=None,
        decided_by_name=name,
        decision_date=decision_date,
        note=name,
        keep_hold=True,
    )


def _label_list(names: Mapping[str, tuple[str, str | None]], keys: Iterable[str]) -> str:
    return ", ".join(team or label for label, team in (names.get(k, (k, None)) for k in keys))


def submit_assessment(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    checkpoint_key: str,
    *,
    recommendation: str | None = None,
    evidence: Sequence[decisions.EvidenceLink] = (),
) -> CheckpointAttempt:
    """Submit the draft self-assessment: pass at once, open a window, or open reviews.

    Raises
    ------
    AssessmentIncompleteError
        Required answers are missing (``missing`` lists them).
    ProjectConflictError
        No draft, the checkpoint is recorded by the team, does not apply now,
        is already submitted or passed, ends the phase while a required earlier
        checkpoint has not passed, or the project is ended or archived.
    """
    require_editor(session, project, actor)
    definition, phase, checkpoint = _checkpoint(definitions, project, checkpoint_key)
    blocked = _edit_block(session, project, definition, checkpoint)
    if blocked is not None:
        raise ProjectConflictError(blocked)
    require_not_blocked(session, project, definition, checkpoint)
    draft = find_draft(session, project, checkpoint.key)
    if draft is None:
        source = _prefill_source(
            session, project, checkpoint.key, checkpoint_questionnaires(definition, checkpoint)
        )
        if source is None:
            raise ProjectConflictError("Fill in the self-assessment first")
        draft = ensure_draft(session, project, actor, definitions, checkpoint.key)
    questionnaires = snapshot_of(draft)
    doc = doc_of(draft)
    plan = plan_submission(checkpoint, questionnaires, _answers(doc))
    if plan.missing:
        raise AssessmentIncompleteError(_missing_list(questionnaires, plan.missing))
    links = _evidence_links(evidence)
    actor_id, actor_name = actor_snapshot(actor)
    moment = now()
    outcome = pass_outcome(checkpoint)
    mode = plan.mode if outcome is not None or plan.mode != MODE_PASS else MODE_DECIDE
    doc.update(
        {
            "mode": mode,
            "wait_days": plan.wait_days if mode == MODE_WINDOW else None,
            "evaluation": {
                "flagged": [list(f) for f in plan.flagged],
                "authorities": plan.authorities,
            },
            "replies": [],
            "continuing_at_risk": None,
        }
    )
    draft.answers = dumps(doc)
    draft.status = AttemptStatus.Open.value
    draft.checkpoint_label = checkpoint.label
    draft.recommendation = (recommendation or "").strip()[:4000] or None
    draft.evidence = dumps(
        {
            "links": links,
            "snapshot": decisions.evidence_snapshot(session, project, definition, checkpoint),
        }
    )
    draft.submitted_at = moment
    draft.submitted_by_id = actor_id
    draft.submitted_by_name = actor_name
    if mode == MODE_WINDOW and plan.wait_days:
        draft.due_at = add_working_days(moment, plan.wait_days)
    session.add(draft)
    try:
        session.flush()
    except IntegrityError:
        session.rollback()
        raise ProjectConflictError(
            f"'{checkpoint.label}' was already submitted and waits for review"
        ) from None
    names = _team_names(session, project.method_id, definition)
    if mode == MODE_PASS and outcome is not None:
        add_event(
            session,
            project,
            actor,
            "assessment_submitted",
            f"Submitted {checkpoint.label}: all answers safe",
            {"attempt_id": str(draft.id), "checkpoint": checkpoint.key, "mode": mode},
        )
        closing = _system_closing(outcome, SYSTEM_SAFE, moment.date())
        if not decisions.close_attempt(
            session, project, None, definition, phase, checkpoint, draft, closing, []
        ):
            session.rollback()
            raise ProjectConflictError(f"'{checkpoint.label}' was already decided")
        session.commit()
        session.refresh(draft)
        return draft
    keys = plan.authorities or list(checkpoint.authorities)
    for key in keys:
        session.add(
            CheckpointReview(
                attempt_id=draft.id,
                project_id=project.id,
                authority_key=key,
                authority_label=authority_label(definition, key),
                created_at=moment,
            )
        )
    awaiting = _label_list(names, keys)
    summary = f"Submitted {checkpoint.label}"
    if plan.flagged:
        summary += f": {len(plan.flagged)} answer(s) flagged, awaiting {awaiting}"
    elif mode == MODE_WINDOW:
        summary += f": all answers safe, {awaiting} notified"
    else:
        summary += f": awaiting {awaiting}"
    add_event(
        session,
        project,
        actor,
        "assessment_submitted",
        summary,
        {
            "attempt_id": str(draft.id),
            "checkpoint": checkpoint.key,
            "mode": mode,
            "authorities": keys,
            "flagged": len(plan.flagged),
            "due_at": aware(draft.due_at).isoformat() if draft.due_at else None,
        },
    )
    session.commit()
    session.refresh(draft)
    return draft


def _open_assessment(
    session: Session, project: Project, checkpoint: Checkpoint
) -> CheckpointAttempt:
    attempt = decisions.open_attempt(session, project, checkpoint.key)
    if attempt is None:
        raise ProjectConflictError(f"'{checkpoint.label}' has no open submission")
    return attempt


def _reviews_of_changed_answers(
    checkpoint: Checkpoint,
    questionnaires: Sequence[Questionnaire],
    changed: Sequence[tuple[str, str]],
    reviews: Sequence[CheckpointReview],
) -> list[CheckpointReview]:
    """Return the decided reviews of the authorities an answer change puts in doubt.

    These are the authorities that own a changed answer, the ``always_review``
    authorities of a changed questionnaire and, on any change, the checkpoint's
    own authorities.
    """
    if not changed:
        return []
    by_key = {q.key: q for q in questionnaires}
    owners: set[str] = set(checkpoint.authorities)
    for qnr_key, q_key in changed:
        questionnaire = by_key.get(qnr_key)
        if questionnaire is None:
            continue
        owners.update(questionnaire.always_review)
        for question in questionnaire.questions:
            authority = question_authority(questionnaire, question)
            if question.key == q_key and authority:
                owners.add(authority)
    decided = (ReviewStatus.Passed.value, ReviewStatus.NotPassed.value)
    return [r for r in reviews if r.authority_key in owners and r.status in decided]


def reply(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    checkpoint_key: str,
    text: str,
    answers: Mapping[str, Mapping[str, Any]] | None = None,
    notes: Mapping[str, Mapping[str, str | None]] | None = None,
) -> CheckpointAttempt:
    """Answer a reviewer's question: optionally change answers, then resume the clock.

    Changed answers are evaluated again; an authority that is newly needed gets
    a pending review. Reviews that asked for more information become pending.
    """
    require_editor(session, project, actor)
    definition, _, checkpoint = _checkpoint(definitions, project, checkpoint_key)
    if project.status in END_STATUSES:
        raise ProjectConflictError(f"The project is {project.status}; reopen it first")
    attempt = _open_assessment(session, project, checkpoint)
    reviews = decisions.fresh_reviews(session, attempt.id, checkpoint)
    asking = [r for r in reviews if r.status == ReviewStatus.MoreInfo.value]
    if not asking:
        raise ProjectConflictError("No reviewer is waiting for more information")
    message = text.strip()
    if not message:
        raise ProjectInputError("A reply is required")
    doc = doc_of(attempt)
    questionnaires = snapshot_of(attempt)
    changed: list[tuple[str, str]] = []
    if answers or notes:
        if not questionnaires:
            raise ProjectInputError("This submission has no self-assessment to change")
        changed = merge_answers(questionnaires, doc, answers, notes)
    moment = now()
    added: list[str] = []
    if questionnaires:
        plan = plan_submission(checkpoint, questionnaires, _answers(doc))
        if plan.missing:
            raise AssessmentIncompleteError(_missing_list(questionnaires, plan.missing))
        present = {r.authority_key for r in reviews}
        added = [k for k in plan.authorities if k not in present]
        for key in added:
            session.add(
                CheckpointReview(
                    attempt_id=attempt.id,
                    project_id=project.id,
                    authority_key=key,
                    authority_label=authority_label(definition, key),
                    created_at=moment,
                )
            )
        old_mode = str(doc.get("mode") or MODE_DECIDE)
        if MODE_RANK.get(plan.mode, 0) > MODE_RANK.get(old_mode, 0):
            doc["mode"] = plan.mode
        doc["evaluation"] = {
            "flagged": [list(f) for f in plan.flagged],
            "authorities": _unique([*(r.authority_key for r in reviews), *added]),
        }
    reopened = _reviews_of_changed_answers(checkpoint, questionnaires, changed, reviews)
    for review in [*asking, *reopened]:
        review.status = ReviewStatus.Pending.value
        review.decided_at = None
        review.decided_by_id = None
        review.decided_by_name = None
        review.decision_date = None
        review.rationale = None
        review.on_behalf = None
        review.admin_override = False
        session.add(review)
    if doc.get("mode") == MODE_DECIDE:
        attempt.due_at = None
    elif attempt.paused_at is not None and attempt.due_at is not None:
        remaining = max(1, int(doc.get("remaining_days") or 1))
        attempt.due_at = add_working_days(moment, remaining)
    attempt.paused_at = None
    doc.pop("remaining_days", None)
    _, actor_name = actor_snapshot(actor)
    replies = list(doc.get("replies") or [])
    replies.append(
        {
            "text": message[:4000],
            "by_name": actor_name,
            "at": moment.isoformat(),
            "changed": [{"questionnaire_key": a, "question_key": b} for a, b in changed],
        }
    )
    doc["replies"] = replies
    attempt.answers = dumps(doc)
    session.add(attempt)
    summary = f"{checkpoint.label}: answered the question of " + ", ".join(
        r.authority_label or r.authority_key for r in asking
    )
    if changed:
        summary += f", {len(changed)} answer(s) changed"
    add_event(
        session,
        project,
        actor,
        "more_info_answered",
        summary,
        {
            "attempt_id": str(attempt.id),
            "checkpoint": checkpoint.key,
            "changed": [list(c) for c in changed],
            "added_authorities": added,
        },
    )
    session.commit()
    session.refresh(attempt)
    return attempt


def continue_at_risk(
    session: Session,
    project: Project,
    actor: User,
    definitions: Definitions,
    checkpoint_key: str,
    reason: str,
) -> CheckpointAttempt:
    """Record that the team continues at its own risk while an after-step review is open."""
    require_editor(session, project, actor)
    _, _, checkpoint = _checkpoint(definitions, project, checkpoint_key)
    if not isinstance(checkpoint.position, AfterStep):
        raise ProjectConflictError(
            f"'{checkpoint.label}' ends the phase; it has to pass before the project moves on"
        )
    attempt = _open_assessment(session, project, checkpoint)
    text = reason.strip()
    if not text:
        raise ProjectInputError("A reason is required")
    doc = doc_of(attempt)
    if doc.get("continuing_at_risk"):
        raise ProjectConflictError("Continuing at own risk is already recorded")
    _, actor_name = actor_snapshot(actor)
    doc["continuing_at_risk"] = {
        "reason": text[:2000],
        "by_name": actor_name,
        "at": now().isoformat(),
    }
    attempt.answers = dumps(doc)
    session.add(attempt)
    add_event(
        session,
        project,
        actor,
        "continuing_at_risk",
        f"Continuing at own risk while {checkpoint.label} is under review: {text}",
        {"attempt_id": str(attempt.id), "checkpoint": checkpoint.key, "reason": text},
    )
    session.commit()
    session.refresh(attempt)
    return attempt


def _outcome_for(checkpoint: Checkpoint, data: ReviewInput) -> Outcome:
    if data.result in (RESULT_APPROVE, RESULT_CONDITIONS):
        if data.outcome_key:
            outcome = next((o for o in checkpoint.outcomes if o.key == data.outcome_key), None)
            if outcome is None or outcome.effect not in PASS_EFFECTS:
                raise ProjectInputError("Approving takes an outcome that passes")
        else:
            found = pass_outcome(checkpoint)
            if found is None:
                raise ProjectInputError(f"Checkpoint '{checkpoint.label}' has no passing outcome")
            outcome = found
        if data.result == RESULT_CONDITIONS:
            if not data.conditions:
                raise ProjectInputError("Approving with conditions needs at least one condition")
            if not outcome.allows_conditions:
                raise ProjectInputError(f"Outcome '{outcome.label}' does not take conditions")
        elif data.conditions:
            raise ProjectInputError("Conditions need the result 'approve_with_conditions'")
        return outcome
    if data.conditions:
        raise ProjectInputError("Conditions need the result 'approve_with_conditions'")
    if data.outcome_key:
        outcome = next((o for o in checkpoint.outcomes if o.key == data.outcome_key), None)
        if outcome is None or outcome.effect in PASS_EFFECTS:
            raise ProjectInputError("Rejecting takes an outcome that does not pass")
        return outcome
    found = next((o for o in checkpoint.outcomes if o.effect not in PASS_EFFECTS), None)
    if found is None:
        raise ProjectInputError(f"Checkpoint '{checkpoint.label}' has no outcome that rejects")
    return found


def _late_objection(
    session: Session,
    project: Project,
    actor: User,
    definition: MethodDefinition,
    checkpoint: Checkpoint,
    attempt: CheckpointAttempt,
    reviews: Sequence[CheckpointReview],
    data: ReviewInput,
) -> CheckpointAttempt:
    keys = decisions.attempt_authority_keys(checkpoint, reviews)
    infos = decisions.authority_infos(session, project, definition, checkpoint, keys)
    options, excluded = decisions.decide_options(session, project, definition, infos, actor)
    if data.authority_key is not None:
        options = [o for o in options if o.authority_key == data.authority_key]
    if not options:
        if excluded is not None:
            raise ProjectForbiddenError(excluded)
        raise ProjectForbiddenError("You cannot object for an authority of this checkpoint")
    option = options[0]
    on_behalf = (data.on_behalf or "").strip()[:200] or None
    if option.mode in (decisions.MODE_ON_BEHALF, decisions.MODE_ADMIN) and on_behalf is None:
        raise ProjectInputError("Say for whom the objection is entered in 'on_behalf'")
    if project.archived_at is not None:
        raise ProjectConflictError("Project is archived")
    rationale = (data.rationale or "").strip()
    if not rationale:
        raise ProjectInputError("An objection needs a rationale")
    names = _team_names(session, project.method_id, definition)
    label, team = names.get(option.authority_key, (option.authority_key, None))
    new_action(
        session,
        project,
        actor,
        ActionInput(
            text=f"Late objection by {team or label} to {checkpoint.label}: {rationale}",
            kind="barrier",
            owner_name=(team or label)[:200],
        ),
        source_attempt_id=attempt.id,
    )
    add_event(
        session,
        project,
        actor,
        "late_objection",
        f"{team or label} objected to {checkpoint.label} after it passed: {rationale}",
        {
            "attempt_id": str(attempt.id),
            "checkpoint": checkpoint.key,
            "authority": option.authority_key,
            "on_behalf": on_behalf,
        },
    )
    session.commit()
    session.refresh(attempt)
    return attempt


def record_review(
    session: Session,
    attempt: CheckpointAttempt,
    actor: User,
    definitions: Definitions,
    data: ReviewInput,
) -> CheckpointAttempt:
    """Record one authority's review result on an attempt.

    Raises
    ------
    ProjectForbiddenError
        The caller may not review for the authority.
    ProjectConflictError
        The attempt is not open (or, for a late objection, did not pass), the
        authority already recorded, or the project is ended or archived.
    ProjectInputError
        An unknown result, a missing rationale or ``on_behalf``, or an outcome
        or conditions that do not fit the result.
    """
    if data.result not in RESULTS:
        raise ProjectInputError(f"Unknown review result '{data.result}'")
    project = session.get(Project, attempt.project_id)
    if project is None:
        raise ProjectNotFoundError("Project not found")
    definition = definitions.definition(attempt.method_version_id)
    found = find_checkpoint(definition, attempt.checkpoint_key or "")
    if found is None:
        raise ProjectNotFoundError(f"The method has no checkpoint '{attempt.checkpoint_key}'")
    _, checkpoint = found
    reviews = decisions.fresh_reviews(session, attempt.id, checkpoint)
    if attempt.status == AttemptStatus.Decided.value:
        if data.result == RESULT_REJECT and attempt.effect in PASS_EFFECTS and reviews:
            return _late_objection(
                session, project, actor, definition, checkpoint, attempt, reviews, data
            )
        when = attempt.decision_date.isoformat() if attempt.decision_date else "an earlier date"
        raise ProjectConflictError(
            f"Already decided by {attempt.decided_by_name or 'someone'} on {when}"
        )
    if attempt.status != AttemptStatus.Open.value or not reviews:
        raise ProjectConflictError("This submission is not open for review")
    keys = decisions.attempt_authority_keys(checkpoint, reviews)
    infos = decisions.authority_infos(session, project, definition, checkpoint, keys)
    by_key = {info.key: info for info in infos}
    open_keys = [r.authority_key for r in reviews if r.status in OPEN_REVIEW]
    options, excluded = decisions.decide_options(
        session, project, definition, infos, actor, open_keys
    )
    mode_of = {o.authority_key: o.mode for o in options}
    if data.authority_key is not None:
        review = next((r for r in reviews if r.authority_key == data.authority_key), None)
        if review is None:
            raise ProjectInputError(f"'{data.authority_key}' does not review this submission")
        key = review.authority_key
    elif options:
        key = options[0].authority_key
        review = next(r for r in reviews if r.authority_key == key)
    else:
        key = open_keys[0] if open_keys else reviews[0].authority_key
        review = next(r for r in reviews if r.authority_key == key)
    mode = mode_of.get(key)
    if mode is None:
        info = by_key.get(key)
        if review.status not in OPEN_REVIEW:
            raise ProjectConflictError(
                f"Already decided by {review.decided_by_name or 'someone'} on "
                f"{review.decision_date.isoformat() if review.decision_date else 'an earlier date'}"
            )
        if info is not None and info.note and not info.bound:
            raise ProjectConflictError(info.note)
        if excluded is not None:
            raise ProjectForbiddenError(excluded)
        raise ProjectForbiddenError(
            f"You cannot review for '{info.label if info is not None else key}'"
        )
    if review.status not in OPEN_REVIEW:
        raise ProjectConflictError(
            f"Already decided by {review.decided_by_name or 'someone'} on "
            f"{review.decision_date.isoformat() if review.decision_date else 'an earlier date'}"
        )
    if project.archived_at is not None:
        raise ProjectConflictError("Project is archived")
    if project.status in END_STATUSES:
        raise ProjectConflictError(f"The project is {project.status}; reopen it first")
    on_behalf = (data.on_behalf or "").strip()[:200] or None
    if mode in (decisions.MODE_ON_BEHALF, decisions.MODE_ADMIN) and on_behalf is None:
        raise ProjectInputError(
            "Say for whom the review is entered in 'on_behalf'"
            if mode == decisions.MODE_ON_BEHALF
            else "An administrative record needs 'on_behalf': for whom the review is entered"
        )
    rationale = (data.rationale or "").strip()[:4000] or None
    moment = now()
    actor_id, actor_name = actor_snapshot(actor)
    label = review.authority_label or key
    if data.result == RESULT_MORE_INFO:
        if data.conditions or data.outcome_key:
            raise ProjectInputError("Asking for more information takes only a question")
        if rationale is None:
            raise ProjectInputError("Say what information is needed in 'rationale'")
        values: dict[str, Any] = {
            "status": ReviewStatus.MoreInfo.value,
            "outcome_key": None,
            "outcome_label": None,
            "effect": None,
        }
        event_kind = "more_info_requested"
        summary = f"{checkpoint.label}: {label} asks for more information: {rationale}"
        outcome = None
    else:
        outcome = _outcome_for(checkpoint, data)
        if data.result == RESULT_REJECT and rationale is None:
            raise ProjectInputError("Rejecting needs a rationale")
        validate_outcome(
            checkpoint,
            DecisionInput(
                outcome_key=outcome.key,
                rationale=rationale,
                conditions=data.conditions,
                stop_reason=data.stop_reason,
                lesson_learned=data.lesson_learned,
            ),
        )
        require_not_blocked(session, project, definition, checkpoint, outcome)
        passing = outcome.effect in PASS_EFFECTS
        values = {
            "status": (ReviewStatus.Passed if passing else ReviewStatus.NotPassed).value,
            "outcome_key": outcome.key,
            "outcome_label": outcome.label,
            "effect": outcome.effect,
            "stop_reason": (data.stop_reason or "").strip() or None,
            "lesson_learned": (data.lesson_learned or "").strip() or None,
        }
        event_kind = "review_recorded"
        word = {
            RESULT_APPROVE: "approved",
            RESULT_CONDITIONS: "approved with conditions",
            RESULT_REJECT: "objected" if doc_of(attempt).get("mode") == MODE_WINDOW else "rejected",
        }[data.result]
        summary = f"{checkpoint.label}: {label} {word} ({outcome.label})"
    values.update(
        {
            "decision_date": moment.date(),
            "decided_at": moment,
            "decided_by_id": actor_id,
            "decided_by_name": actor_name,
            "rationale": rationale,
            "on_behalf": on_behalf,
            "admin_override": mode == decisions.MODE_ADMIN,
        }
    )
    changed = session.exec(
        update(CheckpointReview)
        .where(col(CheckpointReview.id) == review.id)
        .where(col(CheckpointReview.status).in_(OPEN_REVIEW))
        .values(**values)
    )
    if changed.rowcount == 0:
        session.rollback()
        fresh = session.get(CheckpointReview, review.id, populate_existing=True)
        who = (fresh.decided_by_name if fresh else None) or "someone"
        raise ProjectConflictError(f"Already decided by {who}")
    if data.result == RESULT_MORE_INFO:
        doc = doc_of(attempt)
        asked = list(doc.get("questions_asked") or [])
        asked.append(
            {
                "authority_key": key,
                "label": label,
                "text": rationale,
                "by_name": actor_name,
                "at": moment.isoformat(),
            }
        )
        doc["questions_asked"] = asked
        if attempt.paused_at is None:
            if attempt.due_at is not None:
                doc["remaining_days"] = working_days_between(
                    moment.date(), aware(attempt.due_at).date()
                )
            attempt.paused_at = moment
        attempt.answers = dumps(doc)
        session.add(attempt)
    elif data.conditions:
        add_decision_actions(
            session,
            project,
            actor,
            DecisionInput(outcome_key=outcome.key if outcome else "", conditions=data.conditions),
            attempt.id,
        )
    add_event(
        session,
        project,
        actor,
        event_kind,
        summary,
        {
            "attempt_id": str(attempt.id),
            "authority": key,
            "result": data.result,
            "outcome": outcome.key if outcome else None,
            "on_behalf": on_behalf,
        },
    )
    session.commit()
    decisions.settle_attempt(session, project, definitions, attempt.id, actor)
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
    """Record a checkpoint outcome; on an open review attempt it becomes a review.

    A passing outcome approves (with conditions when given); any other outcome
    rejects with that outcome. Everything else goes to
    :func:`app.services.project_decisions.record`.
    """
    definition = definitions.of(project)
    found = find_checkpoint(definition, checkpoint_key)
    if found is not None and data.supersedes_id is None and found[1].rule != AUTHORITY_RULE:
        attempt: CheckpointAttempt | None
        if data.attempt_id is not None:
            attempt = session.get(CheckpointAttempt, data.attempt_id)
            if attempt is None or attempt.project_id != project.id:
                raise ProjectNotFoundError("Submission not found")
        else:
            attempt = decisions.open_attempt(session, project, checkpoint_key)
        if attempt is not None and attempt.status == AttemptStatus.Open.value:
            outcome = next((o for o in found[1].outcomes if o.key == data.outcome_key), None)
            passing = outcome is not None and outcome.effect in PASS_EFFECTS
            result = (
                (RESULT_CONDITIONS if data.conditions else RESULT_APPROVE)
                if passing
                else RESULT_REJECT
            )
            return record_review(
                session,
                attempt,
                actor,
                definitions,
                ReviewInput(
                    result=result,
                    authority_key=data.authority_key,
                    outcome_key=data.outcome_key,
                    rationale=data.rationale,
                    conditions=data.conditions,
                    stop_reason=data.stop_reason,
                    lesson_learned=data.lesson_learned,
                    on_behalf=data.on_behalf,
                ),
            )
    return decisions.record(session, project, actor, definitions, checkpoint_key, data)


def _expire(
    session: Session,
    project: Project,
    definitions: Definitions,
    attempt: CheckpointAttempt,
) -> bool:
    definition = definitions.definition(attempt.method_version_id)
    found = find_checkpoint(definition, attempt.checkpoint_key or "")
    if found is None:
        return False
    phase, checkpoint = found
    outcome = pass_outcome(checkpoint)
    if outcome is None or attempt.due_at is None:
        return False
    if review_mode(attempt, checkpoint) != MODE_WINDOW:
        return False
    days = doc_of(attempt).get("wait_days") or checkpoint.wait_days or decisions.DEFAULT_WAIT_DAYS
    name = f"Passed: no objection within {days} working days"
    due = aware(attempt.due_at)
    reviews = decisions.fresh_reviews(session, attempt.id, checkpoint)
    if any(
        r.status in (ReviewStatus.MoreInfo.value, ReviewStatus.NotPassed.value) for r in reviews
    ):
        return False
    if current_blockers(session, project, definition, checkpoint):
        return False
    closing = _system_closing(outcome, name, due.date())
    try:
        closed = decisions.close_attempt(
            session,
            project,
            None,
            definition,
            phase,
            checkpoint,
            attempt,
            closing,
            reviews,
            unpaused=True,
        )
    except ProjectConflictError:
        session.rollback()
        return False
    if not closed:
        session.rollback()
        return False
    moment = now()
    session.exec(
        update(CheckpointReview)
        .where(col(CheckpointReview.attempt_id) == attempt.id)
        .where(col(CheckpointReview.status) == ReviewStatus.Pending.value)
        .values(
            status=ReviewStatus.Passed.value,
            outcome_key=outcome.key,
            outcome_label=outcome.label,
            effect=outcome.effect,
            decision_date=due.date(),
            decided_at=moment,
            decided_by_name=name,
        )
    )
    session.commit()
    return True


def sweep(session: Session, definitions: Definitions | None = None) -> int:
    """Close open attempts whose objection window ran out or whose reviews are complete.

    Called whenever attempts or projects are read. Idempotent and safe when
    several requests do it at once; skipped when the session holds unsaved
    changes.

    Returns
    -------
    int
        How many attempts this call closed.
    """
    if session.new or session.dirty or session.deleted:
        return 0
    definitions = definitions or Definitions(session)
    rows = session.exec(
        select(CheckpointAttempt, Project)
        .join(Project, col(Project.id) == col(CheckpointAttempt.project_id))
        .where(CheckpointAttempt.status == AttemptStatus.Open.value)
        .where(col(Project.archived_at).is_(None))
        .where(col(Project.status).not_in(list(END_STATUSES)))
    ).all()
    if not rows:
        return 0
    reviews = decisions.reviews_by_attempt(session, [a.id for a, _ in rows])
    moment = now()
    closed = 0
    for attempt, project in rows:
        own = reviews.get(attempt.id, [])
        if not own:
            continue
        statuses = {r.status for r in own}
        complete = ReviewStatus.NotPassed.value in statuses or not (statuses & set(OPEN_REVIEW))
        if complete:
            closed += (
                1 if decisions.settle_attempt(session, project, definitions, attempt.id) else 0
            )
            continue
        if (
            attempt.due_at is not None
            and attempt.paused_at is None
            and aware(attempt.due_at) <= moment
            and ReviewStatus.MoreInfo.value not in statuses
            and _expire(session, project, definitions, attempt)
        ):
            closed += 1
    return closed


def review_mode(attempt: CheckpointAttempt, checkpoint: Checkpoint | None) -> str | None:
    """Return how the attempt is reviewed: ``pass``, ``window``, ``decide``, or None."""
    stored = doc_of(attempt).get("mode")
    if isinstance(stored, str):
        return stored
    if checkpoint is not None and checkpoint.rule == WINDOW_RULE:
        return MODE_WINDOW
    return None


def awaiting_names(
    reviews: Sequence[CheckpointReview], names: Mapping[str, tuple[str, str | None]]
) -> list[str]:
    """Return the team names (else authority labels) of reviews still waiting."""
    result = []
    for review in reviews:
        if review.status in OPEN_REVIEW:
            label, team = names.get(
                review.authority_key, (review.authority_label or review.authority_key, None)
            )
            result.append(team or label)
    return result


def awaiting_by_attempt(
    session: Session,
    pairs: Sequence[tuple[CheckpointAttempt, Project]],
    definitions: Definitions,
) -> dict[uuid.UUID, list[str]]:
    """Return per attempt the names of the teams it still waits for."""
    reviews = decisions.reviews_by_attempt(session, [a.id for a, _ in pairs])
    cache: dict[uuid.UUID, dict[str, tuple[str, str | None]]] = {}
    result: dict[uuid.UUID, list[str]] = {}
    for attempt, project in pairs:
        if attempt.method_version_id not in cache:
            cache[attempt.method_version_id] = _team_names(
                session, project.method_id, definitions.definition(attempt.method_version_id)
            )
        result[attempt.id] = awaiting_names(
            reviews.get(attempt.id, []), cache[attempt.method_version_id]
        )
    return result


def _remaining(attempt: CheckpointAttempt, doc: Mapping[str, Any]) -> int | None:
    if attempt.due_at is None:
        return None
    if attempt.paused_at is not None:
        return int(doc.get("remaining_days") or 0)
    return working_days_between(now().date(), aware(attempt.due_at).date())


def remaining_working_days(attempt: CheckpointAttempt) -> int | None:
    """Return the working days left in an attempt's objection window, None without a due date."""
    return _remaining(attempt, doc_of(attempt))


def attempt_extras(
    session: Session,
    project: Project,
    definition: MethodDefinition,
    checkpoint: Checkpoint | None,
    attempt: CheckpointAttempt,
    reviews: Sequence[CheckpointReview],
) -> dict[str, Any]:
    """Return the review fields of an attempt view: mode, clock, waiting teams, answers, diff."""
    doc = doc_of(attempt)
    names = _team_names(session, project.method_id, definition)
    questionnaires = snapshot_of(attempt)
    assessment: dict[str, Any] | None = None
    flagged_count = 0
    if questionnaires:
        answers = _answers(doc)
        notes = _notes(doc)
        previous = previous_attempt(session, attempt)
        previous_answers = _answers(doc_of(previous)) if previous is not None else None
        flagged: list[dict[str, Any]] = []
        others: list[dict[str, Any]] = []
        for questionnaire in questionnaires:
            for question in questionnaire.questions:
                row = question_dict(
                    questionnaire, question, answers, notes, previous_answers, names
                )
                row["questionnaire_key"] = questionnaire.key
                row["questionnaire_label"] = questionnaire.label
                (flagged if row["evaluation"] == "flagged" else others).append(row)
        flagged_count = len(flagged)
        assessment = {
            "flagged": flagged,
            "others": others,
            "diff": _diff(questionnaires, answers, previous_answers),
            "previous_attempt_id": previous.id if previous is not None else None,
        }
    risk = doc.get("continuing_at_risk")
    replies = doc.get("replies")
    return {
        "review_mode": review_mode(attempt, checkpoint),
        "due_at": aware_or_none(attempt.due_at),
        "paused": attempt.paused_at is not None,
        "paused_at": aware_or_none(attempt.paused_at),
        "remaining_days": _remaining(attempt, doc),
        "flagged_count": flagged_count,
        "awaiting": awaiting_names(reviews, names)
        if attempt.status == AttemptStatus.Open.value
        else [],
        "continuing_at_risk": risk if isinstance(risk, dict) else None,
        "replies": replies if isinstance(replies, list) else [],
        "assessment": assessment,
    }


def editor_rights(
    session: Session,
    project: Project,
    user: User | None,
    checkpoint: Checkpoint | None,
    attempt: CheckpointAttempt,
    reviews: Sequence[CheckpointReview],
) -> dict[str, bool]:
    """Return whether the caller may reply or record continuing at own risk."""
    usable = (
        attempt.status == AttemptStatus.Open.value
        and project.archived_at is None
        and project.status not in END_STATUSES
        and can_edit(session, project, user)
    )
    review_attempt = checkpoint is not None and checkpoint.rule != AUTHORITY_RULE
    return {
        "can_reply": usable and any(r.status == ReviewStatus.MoreInfo.value for r in reviews),
        "can_continue_at_risk": usable
        and review_attempt
        and checkpoint is not None
        and isinstance(checkpoint.position, AfterStep)
        and not doc_of(attempt).get("continuing_at_risk"),
    }


def can_object_late(
    session: Session,
    project: Project,
    definition: MethodDefinition,
    checkpoint: Checkpoint | None,
    attempt: CheckpointAttempt,
    reviews: Sequence[CheckpointReview],
    user: User | None,
) -> bool:
    """Whether the caller may object to an attempt that already passed."""
    if (
        checkpoint is None
        or attempt.status != AttemptStatus.Decided.value
        or attempt.effect not in PASS_EFFECTS
        or not reviews
        or project.archived_at is not None
    ):
        return False
    keys = decisions.attempt_authority_keys(checkpoint, reviews)
    infos = decisions.authority_infos(session, project, definition, checkpoint, keys)
    options, _ = decisions.decide_options(session, project, definition, infos, user)
    return any(o.mode != decisions.MODE_ADMIN for o in options) or (
        is_admin(user) and bool(options)
    )


def assessment_view(
    session: Session,
    project: Project,
    user: User | None,
    definitions: Definitions,
    checkpoint_key: str,
) -> dict[str, Any]:
    """Return the checkpoint's self-assessment with answers and the live evaluation.

    Shows the draft, else the open attempt, else the latest attempt, else a new
    form prefilled from the previous attempt (nothing is stored).
    """
    definition, _, checkpoint = _checkpoint(definitions, project, checkpoint_key)
    if not has_assessment(checkpoint):
        raise ProjectNotFoundError(f"Checkpoint '{checkpoint.label}' has no self-assessment")
    attempts = [
        a
        for a in _attempts_at(session, project, checkpoint.key)
        if a.questions_snapshot is not None
    ]
    attempt = (
        next((a for a in attempts if a.status == AttemptStatus.Draft.value), None)
        or next((a for a in attempts if a.status == AttemptStatus.Open.value), None)
        or (attempts[-1] if attempts else None)
    )
    blocked = _edit_block(session, project, definition, checkpoint)
    if attempt is not None and attempt.status != AttemptStatus.Draft.value and blocked is None:
        attempt = None
    if attempt is not None:
        questionnaires = snapshot_of(attempt)
        doc = doc_of(attempt)
        previous = previous_attempt(session, attempt)
        status = attempt.status
        taken = loads(attempt.questions_snapshot).get("taken_at")
    else:
        questionnaires = checkpoint_questionnaires(definition, checkpoint)
        previous = _prefill_source(session, project, checkpoint.key, questionnaires)
        doc = _new_doc(previous, questionnaires)
        status = "new"
        taken = None
    answers = _answers(doc)
    notes = _notes(doc)
    previous_answers = _answers(doc_of(previous)) if previous is not None else None
    names = _team_names(session, project.method_id, definition)
    items = [
        _questionnaire_dict(q, answers, notes, previous_answers, names) for q in questionnaires
    ]
    plan = plan_submission(checkpoint, questionnaires, answers)
    blockers = current_blockers(session, project, definition, checkpoint)
    editable = (
        status in ("new", AttemptStatus.Draft.value)
        and blocked is None
        and can_edit(session, project, user)
    )
    return {
        "checkpoint_key": checkpoint.key,
        "checkpoint_label": checkpoint.label,
        "attempt_id": attempt.id if attempt is not None else None,
        "status": status,
        "attempt_no": attempt.attempt_no if attempt is not None else None,
        "questionnaires": items,
        "answered": sum(i["answered"] for i in items),
        "total": sum(i["total"] for i in items),
        "flagged": sum(i["flagged"] for i in items),
        "missing": sum(i["missing"] for i in items),
        "missing_questions": _missing_list(questionnaires, plan.missing),
        "would_send_to": [r for r in (_reviewer(k, names) for k in plan.authorities) if r],
        "outcome_preview": plan.mode,
        "wait_days": plan.wait_days,
        "previous_attempt_id": previous.id if previous is not None else None,
        "previous_checkpoint_key": previous.checkpoint_key if previous is not None else None,
        "previous_checkpoint_label": _attempt_label(previous, definition),
        "prefilled": status in ("new", AttemptStatus.Draft.value) and previous is not None,
        "changed_questions": [
            {"questionnaire_key": d["questionnaire_key"], "question_key": d["question_key"]}
            for d in _diff(questionnaires, answers, previous_answers)
        ],
        "snapshot_taken_at": taken,
        "updated_at": doc.get("updated_at"),
        "can_edit": editable,
        "can_submit": editable and not plan.missing and not blockers,
        "blocked_by": [{"key": b.key, "label": b.label} for b in blockers],
    }


def checkpoint_summary(
    session: Session,
    project: Project,
    user: User | None,
    definition: MethodDefinition,
    checkpoint: Checkpoint,
    open_attempt: CheckpointAttempt | None,
) -> dict[str, Any] | None:
    """Return the self-assessment progress of a checkpoint view, or None without questionnaire."""
    if not has_assessment(checkpoint):
        return None
    attempt = open_attempt or find_draft(session, project, checkpoint.key)
    if attempt is not None:
        counts = progress_of(snapshot_of(attempt), doc_of(attempt))
    else:
        questionnaires = checkpoint_questionnaires(definition, checkpoint)
        previous = _prefill_source(session, project, checkpoint.key, questionnaires)
        counts = progress_of(questionnaires, _new_doc(previous, questionnaires))
    blocked = _edit_block(session, project, definition, checkpoint)
    return {
        "attempt_id": attempt.id if attempt is not None else None,
        "status": attempt.status if attempt is not None else None,
        **counts,
        "can_edit": blocked is None and can_edit(session, project, user),
    }
