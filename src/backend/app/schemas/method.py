"""Method definition: the document that describes how projects flow through a funnel.

A method version is stored, imported and exported as one JSON document that
parses into :class:`MethodDefinition`. The schema enforces shape and size only;
cross-references and flow rules are checked by
:func:`app.services.method_validation.validate_definition`, so a draft with
semantic errors can still be saved and shown in the editor.
"""

import copy
import json
from collections.abc import Mapping
from datetime import datetime
from typing import Annotated, Any, Literal, Self
from urllib.parse import urlsplit

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StrictBool,
    StringConstraints,
    model_validator,
)

METHOD_FORMAT: Literal["nodus.method"] = "nodus.method"
SCHEMA_VERSION = 1
MAX_DOCUMENT_BYTES = 512 * 1024
EDITOR_NOTE_FIELD = "editor_note"

KEY_PATTERN = r"^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$"
MAX_KEY_LENGTH = 64
MAX_LABEL_LENGTH = 200
MAX_TEXT_LENGTH = 4000
MAX_URL_LENGTH = 2000
MAX_HELP_LENGTH = 8000
MAX_OVERVIEW_LENGTH = 40000
MAX_EDITOR_NOTE_LENGTH = 4000
MAX_EXAMPLE_LENGTH = 200

MAX_TRACKS = 20
MAX_ROLES = 30
MAX_AUTHORITIES = 30
MAX_FIELDS = 100
MAX_OPTIONS = 50
MAX_QUESTIONNAIRES = 30
MAX_SECTIONS = 20
MAX_QUESTIONS = 100
MAX_PHASES = 30
MAX_STEPS = 30
MAX_DELIVERABLES = 20
MAX_STEP_FIELDS = 30
MAX_CHECKPOINTS = 20
MAX_CRITERIA = 30
MAX_OUTCOMES = 10
MAX_END_STATES = 20
MAX_INTAKE_QUESTIONS = 20
MAX_INTAKE_RULES = 50
MAX_INTAKE_RESULTS = 20
MAX_AUTHORS = 20
MAX_PATH_GROUPS = 10
MAX_PATHS = 12
MAX_PATH_FILTER = MAX_PATH_GROUPS * MAX_PATHS


def _check_url(value: str) -> str:
    """Accept only absolute http and https URLs."""
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ValueError("only absolute http and https URLs are allowed")
    return value


def _blank_as_none(value: str | None) -> str | None:
    """Store an empty optional text as absent, so dumps leave the key out."""
    return value or None


Key = Annotated[str, StringConstraints(pattern=KEY_PATTERN, max_length=MAX_KEY_LENGTH)]
Label = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_LABEL_LENGTH)
]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_TEXT_LENGTH)]
Url = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_URL_LENGTH),
    AfterValidator(_check_url),
]
IdentifierPrefix = Annotated[str, StringConstraints(pattern=r"^[A-Z][A-Z0-9]{0,9}$")]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)]
HelpText = Annotated[
    Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_HELP_LENGTH)] | None,
    AfterValidator(_blank_as_none),
]
OverviewText = Annotated[
    Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_OVERVIEW_LENGTH)] | None,
    AfterValidator(_blank_as_none),
]
EditorNote = Annotated[
    Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_EDITOR_NOTE_LENGTH)]
    | None,
    AfterValidator(_blank_as_none),
]
ExampleText = Annotated[
    Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_EXAMPLE_LENGTH)] | None,
    AfterValidator(_blank_as_none),
]
OptionalUrl = Annotated[Url | None, BeforeValidator(_blank_as_none)]

AuthorityKind = Literal["team", "role"]
FieldType = Literal[
    "text", "long_text", "number", "date", "select", "multi_select", "url", "boolean"
]
QuestionType = Literal["yes_no", "choice", "number", "text"]
OnSafe = Literal["pass", "notify_wait"]
OnFlagged = Literal["decide", "objection_window"]
RaciLetter = Literal["R", "A", "C", "I"]
DeliverableKind = Literal["link", "text"]
CheckpointRule = Literal["auto_if_safe", "team_records", "authority_decides", "objection_window"]
OutcomeEffect = Literal["advance", "hold", "return", "stop", "complete", "stay"]
EndStateKind = Literal["stopped", "completed"]
IntakeResultKind = Literal["track", "method", "paired", "stop", "proceed"]
IntakeMode = Literal["validated", "direct"]
IntakeStarter = Literal["reader", "writer"]
WaitDays = Annotated[int, Field(ge=0, le=365)]


class MethodModel(BaseModel):
    """Base for every part of a method: unknown keys are refused."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class KeyedModel(MethodModel):
    """Base for every element with a stable key."""

    key: Key


class Option(KeyedModel):
    """A choice in a select field or a choice question."""

    label: Label


class MethodMeta(MethodModel):
    """Identity of the method: slug, name and authorship."""

    key: Key
    name: Label
    description: Text = ""
    version_label: ShortText = ""
    authors: list[Label] = Field(default_factory=list, max_length=MAX_AUTHORS)
    notes: Text = ""
    url: Url | None = None
    overview: OverviewText = None
    editor_note: EditorNote = None


class MethodSettings(MethodModel):
    """Method-wide settings."""

    item_word: Label = "project"
    identifier_prefix: IdentifierPrefix = "INN"
    review_period_days: int = Field(default=90, ge=1, le=3650)
    allow_editor_approval: bool = False


class Track(KeyedModel):
    """A variant of the method with the same phases but its own role filling."""

    label: Label
    description: Text = ""
    help: HelpText = None


class DecisionPath(KeyedModel):
    """A direction a project can take at a decision; its key is unique in the method."""

    label: Label
    description: Text = ""
    help: HelpText = None


class PathGroup(KeyedModel):
    """One decision with several directions; a project follows at most one path per group."""

    label: Label
    description: Text = ""
    paths: list[DecisionPath] = Field(default_factory=list, max_length=MAX_PATHS)


class Role(KeyedModel):
    """A responsibility on a project, with a RACI letter per phase."""

    label: Label
    description: Text = ""
    filled_by: dict[Key, Label] | None = Field(default=None, max_length=MAX_TRACKS)


class Authority(KeyedModel):
    """A body that decides or reviews: a team bound per deployment, or a project role."""

    label: Label
    description: Text = ""
    help: HelpText = None
    kind: AuthorityKind
    role_key: Key | None = None


class MethodField(KeyedModel):
    """A typed input on a project, stored by key in the project's field values."""

    label: Label
    type: FieldType
    options: list[Option] = Field(default_factory=list, max_length=MAX_OPTIONS)
    required_from_phase: Key | None = None
    help: Text = ""
    example: ExampleText = None


class NumberRange(MethodModel):
    """Inclusive numeric range; an absent bound is open."""

    min: int | float | None = None
    max: int | float | None = None


SafeAnswer = StrictBool | Annotated[list[Key], Field(max_length=MAX_OPTIONS)] | NumberRange


class QuestionnaireSection(KeyedModel):
    """A heading that groups questions."""

    label: Label
    description: Text = ""


class Question(KeyedModel):
    """One self-assessment question.

    ``safe`` is the safe answer for ``yes_no``, the list of safe option keys for
    ``choice``, and a range for ``number``. A question without ``safe``, and every
    ``text`` question, is never flagged.
    """

    text: Text = Field(min_length=1)
    type: QuestionType
    options: list[Option] = Field(default_factory=list, max_length=MAX_OPTIONS)
    safe: SafeAnswer | None = None
    required: bool = True
    section: Key | None = None
    guidance: Text = ""
    guidance_url: Url | None = None
    authority: Key | None = None


class Questionnaire(KeyedModel):
    """A self-assessment in the method's library, reusable at several checkpoints."""

    label: Label
    intro: Text = ""
    help: HelpText = None
    editor_note: EditorNote = None
    sections: list[QuestionnaireSection] = Field(default_factory=list, max_length=MAX_SECTIONS)
    questions: list[Question] = Field(default_factory=list, max_length=MAX_QUESTIONS)
    authority: Key | None = None
    on_safe: OnSafe = "pass"
    on_flagged: OnFlagged = "decide"
    wait_days: WaitDays | None = None
    always_review: list[Key] = Field(default_factory=list, max_length=MAX_AUTHORITIES)


class Deliverable(KeyedModel):
    """A slot for a document or a short text a step is expected to produce."""

    label: Label
    kind: DeliverableKind = "link"
    description: Text = ""
    template_url: OptionalUrl = None


class Step(KeyedModel):
    """An activity inside a phase."""

    label: Label
    description: Text = ""
    help: HelpText = None
    editor_note: EditorNote = None
    deliverables: list[Deliverable] = Field(default_factory=list, max_length=MAX_DELIVERABLES)
    fields: list[Key] = Field(default_factory=list, max_length=MAX_STEP_FIELDS)
    tracks: list[Key] | None = Field(default=None, max_length=MAX_TRACKS)
    paths: list[Key] | None = Field(default=None, max_length=MAX_PATH_FILTER)


class AfterStep(MethodModel):
    """Checkpoint position directly after a step of the same phase."""

    after_step: Key


CheckpointPosition = Literal["phase_end"] | AfterStep


class Criterion(KeyedModel):
    """A check listed on a checkpoint."""

    label: Label
    description: Text = ""


class CheckpointForm(MethodModel):
    """What a team fills in or attaches when it submits a checkpoint."""

    questionnaires: list[Key] = Field(default_factory=list, max_length=MAX_QUESTIONNAIRES)
    fields: list[Key] = Field(default_factory=list, max_length=MAX_FIELDS)
    deliverables: list[Key] = Field(default_factory=list, max_length=MAX_FIELDS)
    criteria: list[Criterion] = Field(default_factory=list, max_length=MAX_CRITERIA)


class Outcome(KeyedModel):
    """A possible result of a checkpoint and its effect on the project."""

    label: Label
    description: Text = ""
    effect: OutcomeEffect
    target_phase: Key | None = None
    end_state: Key | None = None
    requires_rationale: bool = False
    allows_conditions: bool = False
    sets_path: Key | None = None


class Checkpoint(KeyedModel):
    """A decision point after a step or at the end of a phase."""

    label: Label
    description: Text = ""
    help: HelpText = None
    editor_note: EditorNote = None
    position: CheckpointPosition = "phase_end"
    form: CheckpointForm = Field(default_factory=CheckpointForm)
    rule: CheckpointRule
    authorities: list[Key] = Field(default_factory=list, max_length=MAX_AUTHORITIES)
    wait_days: WaitDays | None = None
    outcomes: list[Outcome] = Field(default_factory=list, max_length=MAX_OUTCOMES)
    tracks: list[Key] | None = Field(default=None, max_length=MAX_TRACKS)
    paths: list[Key] | None = Field(default=None, max_length=MAX_PATH_FILTER)
    required: bool = True


class Phase(KeyedModel):
    """A stage a project is in; the phases list is the order of the funnel."""

    label: Label
    description: Text = ""
    help: HelpText = None
    editor_note: EditorNote = None
    group: Label | None = None
    raci: dict[Key, RaciLetter] = Field(default_factory=dict, max_length=MAX_ROLES)
    steps: list[Step] = Field(default_factory=list, max_length=MAX_STEPS)
    checkpoints: list[Checkpoint] = Field(default_factory=list, max_length=MAX_CHECKPOINTS)


class EndState(KeyedModel):
    """Where a project rests when it leaves the flow."""

    label: Label
    description: Text = ""
    kind: EndStateKind


class IntakeQuestion(KeyedModel):
    """A yes/no triage question."""

    text: Text = Field(min_length=1)
    help: Text = ""


class IntakeCondition(MethodModel):
    """Holds when the question was answered with ``answer``."""

    question: Key
    answer: StrictBool


class MinYes(MethodModel):
    """Holds when at least ``count`` of ``questions`` (all when absent) were answered yes."""

    count: int = Field(ge=1, le=MAX_INTAKE_QUESTIONS)
    questions: list[Key] | None = Field(default=None, max_length=MAX_INTAKE_QUESTIONS)


class IntakeRule(KeyedModel):
    """A row of the triage table; a rule without conditions always matches."""

    label: Label
    conditions: list[IntakeCondition] = Field(default_factory=list, max_length=MAX_INTAKE_QUESTIONS)
    min_yes: MinYes | None = None
    result: Key


class IntakeResult(KeyedModel):
    """Where triage sends an item.

    ``proceed`` enters this method without a track, ``track`` enters it on a
    track, ``paired`` creates two related projects on two tracks, ``method``
    sends it to another method, and ``stop`` declines it with advice.
    """

    label: Label
    kind: IntakeResultKind
    track: Key | None = None
    tracks: list[Key] = Field(default_factory=list, max_length=2)
    method: Key | None = None
    advice: Text = ""


class Intake(MethodModel):
    """Triage at the top of a method: questions, ordered rules, results.

    ``mode`` says whether a proposal waits for a writer to validate it
    (``validated``) or starts its project(s) on submission (``direct``);
    ``who_may_start`` says whether readers may propose or start, or only
    writers and admins.
    """

    mode: IntakeMode = "validated"
    who_may_start: IntakeStarter = "reader"
    questions: list[IntakeQuestion] = Field(default_factory=list, max_length=MAX_INTAKE_QUESTIONS)
    rules: list[IntakeRule] = Field(default_factory=list, max_length=MAX_INTAKE_RULES)
    results: list[IntakeResult] = Field(default_factory=list, max_length=MAX_INTAKE_RESULTS)


class MethodDefinition(MethodModel):
    """A complete method version: the stored, imported and exported document."""

    format: Literal["nodus.method"] = METHOD_FORMAT
    schema_version: Literal[1]
    exported_at: datetime | None = None
    nodus_version: ShortText | None = None
    meta: MethodMeta
    settings: MethodSettings = Field(default_factory=MethodSettings)
    tracks: list[Track] = Field(default_factory=list, max_length=MAX_TRACKS)
    path_groups: list[PathGroup] = Field(default_factory=list, max_length=MAX_PATH_GROUPS)
    roles: list[Role] = Field(default_factory=list, max_length=MAX_ROLES)
    authorities: list[Authority] = Field(default_factory=list, max_length=MAX_AUTHORITIES)
    fields: list[MethodField] = Field(default_factory=list, max_length=MAX_FIELDS)
    questionnaires: list[Questionnaire] = Field(default_factory=list, max_length=MAX_QUESTIONNAIRES)
    phases: list[Phase] = Field(default_factory=list, max_length=MAX_PHASES)
    end_states: list[EndState] = Field(default_factory=list, max_length=MAX_END_STATES)
    intake: Intake | None = None

    @model_validator(mode="after")
    def _limit_size(self) -> Self:
        """Refuse a document whose serialised form exceeds the size cap."""
        if len(self.model_dump_json(exclude_none=True)) > MAX_DOCUMENT_BYTES:
            raise ValueError(f"method document exceeds {MAX_DOCUMENT_BYTES} bytes")
        return self


class MethodDocumentTooLarge(ValueError):
    """Raised when a raw method document exceeds :data:`MAX_DOCUMENT_BYTES`."""


def parse_definition(raw: str | bytes | Mapping[str, Any]) -> MethodDefinition:
    """Parse a method document from JSON text, bytes or an already-decoded mapping.

    Parameters
    ----------
    raw
        The document. Text and bytes are size-checked before they are decoded.

    Returns
    -------
    MethodDefinition
        The parsed definition.

    Raises
    ------
    MethodDocumentTooLarge
        When the document exceeds :data:`MAX_DOCUMENT_BYTES`.
    pydantic.ValidationError
        When the document does not match the schema.
    """
    if isinstance(raw, Mapping):
        size = len(json.dumps(raw, ensure_ascii=False).encode())
        if size > MAX_DOCUMENT_BYTES:
            raise MethodDocumentTooLarge(f"method document exceeds {MAX_DOCUMENT_BYTES} bytes")
        return MethodDefinition.model_validate(raw)
    data = raw.encode() if isinstance(raw, str) else raw
    if len(data) > MAX_DOCUMENT_BYTES:
        raise MethodDocumentTooLarge(f"method document exceeds {MAX_DOCUMENT_BYTES} bytes")
    return MethodDefinition.model_validate_json(data)


def dump_definition(definition: MethodDefinition, *, indent: int | None = 2) -> str:
    """Serialise a definition to JSON, leaving out unset optional values."""
    return definition.model_dump_json(exclude_none=True, indent=indent)


def strip_editor_notes(data: Mapping[str, Any]) -> dict[str, Any]:
    """Return a copy of a definition mapping without any note for editors.

    Notes for editors sit on ``meta``, on questionnaires, and on phases with
    their steps and checkpoints; they are for admins only.
    """
    clean: dict[str, Any] = copy.deepcopy(dict(data))
    holders: list[Any] = [clean.get("meta"), *(clean.get("questionnaires") or [])]
    for phase in clean.get("phases") or []:
        holders.append(phase)
        if isinstance(phase, dict):
            holders.extend(phase.get("steps") or [])
            holders.extend(phase.get("checkpoints") or [])
    for holder in holders:
        if isinstance(holder, dict):
            holder.pop(EDITOR_NOTE_FIELD, None)
    return clean
