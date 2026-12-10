"""Tests for the method definition schema: shape, caps, parsing and serialisation."""

import copy
import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.schemas.method import (
    MAX_DOCUMENT_BYTES,
    MAX_EDITOR_NOTE_LENGTH,
    MAX_HELP_LENGTH,
    MAX_OVERVIEW_LENGTH,
    MAX_PATH_GROUPS,
    MAX_PATHS,
    MAX_PHASES,
    AfterStep,
    Checkpoint,
    MethodDefinition,
    MethodDocumentTooLarge,
    MethodMeta,
    MethodModel,
    NumberRange,
    Phase,
    Questionnaire,
    Step,
    dump_definition,
    parse_definition,
    strip_editor_notes,
)

BUNDLED = (
    Path(__file__).resolve().parents[1]
    / "app"
    / "seed"
    / "methods"
    / "five-phase-funnel.nodus-method.json"
)


@pytest.fixture
def raw() -> dict:
    return json.loads(BUNDLED.read_text())


def test_bundled_method_parses(raw):
    definition = parse_definition(BUNDLED.read_text())
    assert definition.meta.key == "five-phase-funnel"
    assert [p.key for p in definition.phases] == [
        "ideation",
        "exploration",
        "demonstration",
        "evaluation",
        "implementation",
    ]
    assert [p.group for p in definition.phases] == ["Innovation"] * 4 + ["Delivery"]
    assert definition.tracks == []
    assert definition.settings.item_word == "project"
    assert definition.settings.identifier_prefix == "INN"
    assert definition.settings.allow_editor_approval is False


def test_parse_accepts_mapping_bytes_and_text(raw):
    from_mapping = parse_definition(raw)
    assert parse_definition(json.dumps(raw)) == from_mapping
    assert parse_definition(json.dumps(raw).encode()) == from_mapping


def test_round_trip_is_stable(raw):
    definition = parse_definition(raw)
    dumped = dump_definition(definition)
    assert parse_definition(dumped) == definition
    assert dump_definition(parse_definition(dumped)) == dumped
    assert "null" not in dumped


def test_position_and_safe_unions(raw):
    definition = parse_definition(raw)
    exploration = definition.phases[1]
    positions = {cp.key: cp.position for cp in exploration.checkpoints}
    assert positions["exploration-decision"] == "phase_end"
    assert positions["poc-self-check"] == AfterStep(after_step="poc-proposal")
    questions = {q.key: q for q in definition.questionnaires[0].questions}
    assert questions["new-technology"].safe is False
    assert questions["hosting"].safe == ["isolated-sandbox", "approved-cloud"]
    assert questions["integrations"].safe == NumberRange(min=0, max=1)
    assert questions["architecture-notes"].safe is None


@pytest.mark.parametrize(
    "mutate",
    [
        pytest.param(lambda d: d.update(unexpected=1), id="top-level"),
        pytest.param(lambda d: d["meta"].update(colour="red"), id="meta"),
        pytest.param(lambda d: d["phases"][0].update(colour="red"), id="phase"),
        pytest.param(lambda d: d["phases"][0]["steps"][0].update(x=1), id="step"),
        pytest.param(
            lambda d: d["phases"][0]["checkpoints"][0]["outcomes"][0].update(x=1), id="outcome"
        ),
        pytest.param(lambda d: d["questionnaires"][0]["questions"][0].update(x=1), id="question"),
        pytest.param(
            lambda d: d.update(path_groups=[{"key": "g", "label": "G", "x": 1}]), id="path-group"
        ),
        pytest.param(
            lambda d: d.update(
                path_groups=[
                    {"key": "g", "label": "G", "paths": [{"key": "p", "label": "P", "x": 1}]}
                ]
            ),
            id="path",
        ),
    ],
)
def test_unknown_keys_are_refused(raw, mutate):
    mutate(raw)
    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        MethodDefinition.model_validate(raw)


@pytest.mark.parametrize(
    "key", ["Ideation", "1st", "has space", "trailing-", "double--dash", "a" * 65, ""]
)
def test_keys_must_be_slugs(raw, key):
    raw["phases"][0]["key"] = key
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)


@pytest.mark.parametrize("key", ["a", "ideation", "phase-2", "run_team", "a" * 64])
def test_valid_keys(raw, key):
    raw["phases"][0]["key"] = key
    MethodDefinition.model_validate(raw)


def test_label_caps(raw):
    raw["phases"][0]["label"] = "x" * 201
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)
    raw["phases"][0]["label"] = "   "
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)
    raw["phases"][0]["label"] = "  Ideation  "
    assert MethodDefinition.model_validate(raw).phases[0].label == "Ideation"


def test_text_cap(raw):
    raw["phases"][0]["description"] = "x" * 4001
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)


def test_list_count_cap(raw):
    phase = raw["phases"][0]
    raw["phases"] = [dict(copy.deepcopy(phase), key=f"p{i}") for i in range(MAX_PHASES + 1)]
    with pytest.raises(ValidationError, match="at most"):
        MethodDefinition.model_validate(raw)


@pytest.mark.parametrize(
    "url",
    ["javascript:alert(1)", "ftp://example.org/x", "file:///etc/passwd", "example.org", "https://"],
)
def test_urls_must_be_http(raw, url):
    raw["meta"]["url"] = url
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)


@pytest.mark.parametrize("url", ["http://example.org", "https://example.org/method?v=1"])
def test_http_urls_are_kept_verbatim(raw, url):
    raw["meta"]["url"] = url
    raw["questionnaires"][0]["questions"][0]["guidance_url"] = url
    definition = MethodDefinition.model_validate(raw)
    assert definition.meta.url == url
    assert definition.questionnaires[0].questions[0].guidance_url == url


def test_schema_version_and_format_are_checked(raw):
    raw["schema_version"] = 2
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)
    raw["schema_version"] = 1
    raw["format"] = "other"
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)
    del raw["format"]
    assert MethodDefinition.model_validate(raw).format == "nodus.method"
    del raw["schema_version"]
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)


def test_envelope_fields_are_accepted(raw):
    raw["exported_at"] = "2026-12-03T10:00:00Z"
    raw["nodus_version"] = "0.9.0"
    definition = MethodDefinition.model_validate(raw)
    assert definition.nodus_version == "0.9.0"


def test_enums_are_checked(raw):
    raw["phases"][0]["checkpoints"][0]["rule"] = "vote"
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)


def test_raci_letters_are_checked(raw):
    raw["phases"][0]["raci"]["business-owner"] = "X"
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)


def test_safe_answer_must_be_strict(raw):
    raw["questionnaires"][0]["questions"][0]["safe"] = "no"
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)


def test_identifier_prefix_pattern(raw):
    raw["settings"]["identifier_prefix"] = "inn"
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)


def test_raw_document_size_cap():
    oversized = " " * (MAX_DOCUMENT_BYTES + 1)
    with pytest.raises(MethodDocumentTooLarge):
        parse_definition(oversized)
    with pytest.raises(MethodDocumentTooLarge):
        parse_definition(oversized.encode())


def _bloated(raw: dict) -> dict:
    template = raw["phases"][0]
    step = {"key": "s", "label": "Step", "description": "x" * 4000}
    raw["phases"] = [
        dict(
            copy.deepcopy(template),
            key=f"p{i}",
            checkpoints=[],
            steps=[dict(step, key=f"s{i}-{j}") for j in range(30)],
        )
        for i in range(10)
    ]
    return raw


def test_mapping_size_cap(raw):
    with pytest.raises(MethodDocumentTooLarge):
        parse_definition(_bloated(raw))


def test_model_size_cap_applies_without_parse_helper(raw):
    with pytest.raises(ValidationError, match="exceeds"):
        MethodDefinition.model_validate(_bloated(raw))


def _group(key: str, count: int) -> dict:
    return {
        "key": key,
        "label": key.title(),
        "paths": [{"key": f"{key}-{i}", "label": f"Path {i}"} for i in range(count)],
    }


def test_path_groups_parse_and_round_trip(raw):
    raw["path_groups"] = [
        {
            "key": "way_forward",
            "label": "Way forward",
            "description": "How the project continues.",
            "paths": [{"key": "build", "label": "Build"}, {"key": "buy", "label": "Buy"}],
        }
    ]
    raw["phases"][1]["checkpoints"][2]["outcomes"][0]["sets_path"] = "build"
    raw["phases"][2]["steps"][0]["paths"] = ["buy"]
    raw["phases"][2]["checkpoints"][0]["paths"] = ["build", "buy"]
    definition = parse_definition(raw)
    group = definition.path_groups[0]
    assert [p.key for p in group.paths] == ["build", "buy"]
    assert group.description == "How the project continues."
    assert definition.phases[1].checkpoints[2].outcomes[0].sets_path == "build"
    assert definition.phases[2].steps[0].paths == ["buy"]
    assert definition.phases[2].checkpoints[0].paths == ["build", "buy"]
    dumped = dump_definition(definition)
    assert parse_definition(dumped) == definition


def test_paths_default_to_none_and_no_groups(raw):
    raw.pop("path_groups", None)
    definition = parse_definition(raw)
    assert definition.phases[0].steps[0].paths is None
    assert definition.phases[0].checkpoints[0].paths is None
    assert definition.phases[0].checkpoints[0].outcomes[0].sets_path is None
    assert definition.path_groups == []


def test_path_group_caps(raw):
    raw["path_groups"] = [_group(f"g{i}", 2) for i in range(MAX_PATH_GROUPS + 1)]
    with pytest.raises(ValidationError, match="at most"):
        MethodDefinition.model_validate(raw)
    raw["path_groups"] = [_group("g", MAX_PATHS + 1)]
    with pytest.raises(ValidationError, match="at most"):
        MethodDefinition.model_validate(raw)
    raw["path_groups"] = [_group(f"g{i}", MAX_PATHS) for i in range(MAX_PATH_GROUPS)]
    assert len(MethodDefinition.model_validate(raw).path_groups) == MAX_PATH_GROUPS


@pytest.mark.parametrize(
    "mutate",
    [
        pytest.param(
            lambda d: d["phases"][0]["checkpoints"][0]["outcomes"][0].update(sets_path="Build"),
            id="sets-path",
        ),
        pytest.param(lambda d: d["phases"][0]["steps"][0].update(paths=["has space"]), id="step"),
        pytest.param(lambda d: d["phases"][0]["checkpoints"][0].update(paths="build"), id="cp"),
        pytest.param(lambda d: d.update(path_groups=[{"key": "g", "label": " "}]), id="label"),
    ],
)
def test_path_keys_and_shapes_are_checked(raw, mutate):
    mutate(raw)
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)


FRONTEND_FIXTURE = (
    Path(__file__).resolve().parents[2]
    / "frontend"
    / "tests"
    / "fixtures"
    / "five-phase-funnel.nodus-method.json"
)


def test_frontend_fixture_is_a_copy_of_the_bundled_method():
    if not FRONTEND_FIXTURE.exists():
        pytest.skip("frontend sources are not present")
    assert FRONTEND_FIXTURE.read_bytes() == BUNDLED.read_bytes()


def _help_holders(raw: dict) -> list[dict]:
    holders = [*raw["authorities"], *raw["questionnaires"], *raw["tracks"]]
    holders.extend(path for group in raw["path_groups"] for path in group["paths"])
    for phase in raw["phases"]:
        holders.extend([phase, *phase["steps"], *phase["checkpoints"]])
    return holders


def test_bundled_method_has_overview_and_help(raw):
    definition = parse_definition(raw)
    assert definition.meta.overview
    texts = [definition.meta.overview]
    for phase in definition.phases:
        texts += [phase.help, *(s.help for s in phase.steps), *(c.help for c in phase.checkpoints)]
    texts += [q.help for q in definition.questionnaires]
    texts += [a.help for a in definition.authorities]
    assert all(texts)


def test_definition_without_help_dumps_without_new_keys(raw):
    raw["meta"].pop("overview")
    for holder in _help_holders(raw):
        holder.pop("help", None)

    dumped = json.loads(dump_definition(parse_definition(raw)))

    assert not {"overview", "editor_note"} & set(dumped["meta"])
    assert not any("help" in holder or "editor_note" in holder for holder in _help_holders(dumped))


def test_blank_help_and_notes_are_stored_as_absent(raw):
    raw["meta"]["overview"] = "   "
    raw["phases"][0]["help"] = ""
    raw["phases"][0]["editor_note"] = "  "

    definition = parse_definition(raw)

    assert (definition.meta.overview, definition.phases[0].help) == (None, None)
    dumped = json.loads(dump_definition(definition))
    assert "overview" not in dumped["meta"]
    assert not {"help", "editor_note"} & set(dumped["phases"][0])


@pytest.mark.parametrize(
    ("place", "field", "cap"),
    [
        (lambda d: d["meta"], "overview", MAX_OVERVIEW_LENGTH),
        (lambda d: d["meta"], "editor_note", MAX_EDITOR_NOTE_LENGTH),
        (lambda d: d["phases"][0], "help", MAX_HELP_LENGTH),
        (lambda d: d["phases"][0]["steps"][0], "editor_note", MAX_EDITOR_NOTE_LENGTH),
        (lambda d: d["phases"][1]["checkpoints"][0], "help", MAX_HELP_LENGTH),
        (lambda d: d["questionnaires"][0], "help", MAX_HELP_LENGTH),
        (lambda d: d["authorities"][0], "help", MAX_HELP_LENGTH),
        (lambda d: d["path_groups"][0]["paths"][0], "help", MAX_HELP_LENGTH),
    ],
)
def test_help_caps(raw, place, field, cap):
    place(raw)[field] = "x" * cap
    assert parse_definition(raw)
    place(raw)[field] = "x" * (cap + 1)
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)


@pytest.mark.parametrize(
    "mutate",
    [
        lambda d: d["phases"][0]["steps"][0]["deliverables"][0].update(help="x"),
        lambda d: d["authorities"][0].update(editor_note="x"),
        lambda d: d["roles"][0].update(help="x"),
        lambda d: d["end_states"][0].update(help="x"),
    ],
)
def test_help_and_notes_only_where_the_format_allows(raw, mutate):
    mutate(raw)
    with pytest.raises(ValidationError):
        MethodDefinition.model_validate(raw)


def _all_models(base: type) -> set[type]:
    found = set()
    for sub in base.__subclasses__():
        found |= {sub, *_all_models(sub)}
    return found


def test_strip_editor_notes_covers_every_model_with_a_note(raw):
    with_notes = {m for m in _all_models(MethodModel) if "editor_note" in m.model_fields}
    assert with_notes == {MethodMeta, Phase, Step, Checkpoint, Questionnaire}

    raw["meta"]["editor_note"] = "m"
    raw["questionnaires"][0]["editor_note"] = "q"
    for phase in raw["phases"]:
        phase["editor_note"] = "p"
        for item in phase["steps"] + phase["checkpoints"]:
            item["editor_note"] = "s"

    stripped = strip_editor_notes(raw)

    assert "editor_note" not in json.dumps(stripped)
    assert raw["meta"]["editor_note"] == "m"
    assert parse_definition(stripped).meta.overview == parse_definition(raw).meta.overview


def test_new_optional_fields_round_trip_and_stay_absent_when_unused(raw):
    plain = dump_definition(parse_definition(raw))
    assert '"example":' not in plain
    assert '"filled_by"' not in plain
    assert '"template_url"' not in plain
    used = json.loads(json.dumps(raw))
    used["fields"][0]["example"] = "Division A"
    used["roles"][0]["filled_by"] = {"track-a": "Lead"}
    used["phases"][0]["steps"][0].setdefault("deliverables", []).append(
        {"key": "doc", "label": "Doc", "template_url": "https://example.org/t"}
    )
    dumped = dump_definition(parse_definition(used))
    reparsed = json.loads(dumped)
    assert reparsed["fields"][0]["example"] == "Division A"
    assert reparsed["roles"][0]["filled_by"] == {"track-a": "Lead"}
    assert reparsed["phases"][0]["steps"][0]["deliverables"][-1]["template_url"] == (
        "https://example.org/t"
    )
    assert dump_definition(parse_definition(dumped)) == dumped
