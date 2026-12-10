"""Tests for the pure method functions: questionnaires, intake, flow helpers, dates, comparison."""

import copy
import json
from datetime import date, datetime
from pathlib import Path

import pytest

from app.schemas.method import Intake, MethodDefinition, NumberRange, Questionnaire
from app.services.method_logic import (
    add_working_days,
    applies_to_paths,
    applies_to_track,
    apply_outcome_path,
    checkpoints_for,
    compare_definitions,
    evaluate_intake,
    evaluate_questionnaire,
    is_flagged,
    next_phase,
    pass_outcome,
    path_filter_applies,
    path_group_map,
    path_group_of,
    phase_end_checkpoint,
    possible_paths,
    reviewing_authorities,
    steps_for,
)

BUNDLED = (
    Path(__file__).resolve().parents[1]
    / "app"
    / "seed"
    / "methods"
    / "five-phase-funnel.nodus-method.json"
)
RAW = json.loads(BUNDLED.read_text())
DEFINITION = MethodDefinition.model_validate(RAW)
QUESTIONNAIRE = DEFINITION.questionnaires[0]
SAFE_ANSWERS = {
    "new-technology": False,
    "integrations": 1,
    "hosting": "isolated-sandbox",
    "sensitive-data": False,
    "live-systems": False,
}


def raw() -> dict:
    return copy.deepcopy(RAW)


def questionnaire(**changes) -> Questionnaire:
    return QUESTIONNAIRE.model_copy(update=changes)


class TestEvaluateQuestionnaire:
    def test_all_safe_with_notify_wait_notifies_every_reviewer(self):
        result = evaluate_questionnaire(QUESTIONNAIRE, SAFE_ANSWERS)
        assert result.is_safe
        assert result.flagged_question_keys == []
        assert result.missing == []
        assert result.authorities_to_review == ["architecture-team", "security-team"]

    def test_all_safe_with_pass_reviews_nobody(self):
        result = evaluate_questionnaire(questionnaire(on_safe="pass"), SAFE_ANSWERS)
        assert result.is_safe
        assert result.authorities_to_review == []

    def test_always_review_applies_when_safe(self):
        q = questionnaire(on_safe="pass", always_review=["decision-board"])
        assert evaluate_questionnaire(q, SAFE_ANSWERS).authorities_to_review == ["decision-board"]

    def test_flagged_question_goes_to_its_authority_only(self):
        answers = dict(SAFE_ANSWERS, hosting="supplier-hosted")
        result = evaluate_questionnaire(QUESTIONNAIRE, answers)
        assert not result.is_safe
        assert result.flagged_question_keys == ["hosting"]
        assert result.authorities_to_review == ["security-team"]

    def test_several_flags_keep_question_order_and_add_always_review(self):
        answers = dict(SAFE_ANSWERS, **{"sensitive-data": True, "new-technology": True})
        q = questionnaire(always_review=["decision-board", "security-team"])
        result = evaluate_questionnaire(q, answers)
        assert result.flagged_question_keys == ["new-technology", "sensitive-data"]
        assert result.authorities_to_review == [
            "architecture-team",
            "security-team",
            "decision-board",
        ]

    def test_questionnaire_authority_is_the_default(self):
        questions = [qq.model_copy(update={"authority": None}) for qq in QUESTIONNAIRE.questions]
        q = questionnaire(questions=questions, authority="decision-board")
        result = evaluate_questionnaire(q, dict(SAFE_ANSWERS, integrations=4))
        assert result.authorities_to_review == ["decision-board"]

    def test_missing_answers_are_not_safe_and_not_flagged(self):
        answers = {k: v for k, v in SAFE_ANSWERS.items() if k != "hosting"}
        answers["sensitive-data"] = "  "
        result = evaluate_questionnaire(QUESTIONNAIRE, answers)
        assert result.missing == ["hosting", "sensitive-data"]
        assert result.flagged_question_keys == []
        assert not result.is_safe
        assert result.authorities_to_review == []

    def test_optional_text_question_is_never_missing_or_flagged(self):
        result = evaluate_questionnaire(
            QUESTIONNAIRE, dict(SAFE_ANSWERS, **{"architecture-notes": "anything"})
        )
        assert result.is_safe

    def test_empty_answers(self):
        result = evaluate_questionnaire(QUESTIONNAIRE, {})
        assert result.missing == [
            "new-technology",
            "integrations",
            "hosting",
            "sensitive-data",
            "live-systems",
        ]
        assert not result.is_safe


def _question(key: str):
    return next(q for q in QUESTIONNAIRE.questions if q.key == key)


@pytest.mark.parametrize(
    ("key", "answer", "flagged"),
    [
        ("new-technology", False, False),
        ("new-technology", True, True),
        ("new-technology", "no", True),
        ("new-technology", None, False),
        ("integrations", 0, False),
        ("integrations", 1, False),
        ("integrations", 1.5, True),
        ("integrations", -1, True),
        ("integrations", "1", False),
        ("integrations", "many", True),
        ("integrations", True, True),
        ("integrations", float("nan"), True),
        ("hosting", "approved-cloud", False),
        ("hosting", "internal-network", True),
        ("hosting", "unknown-option", True),
        ("hosting", ["isolated-sandbox", "approved-cloud"], False),
        ("hosting", ["isolated-sandbox", "supplier-hosted"], True),
        ("hosting", 3, True),
        ("hosting", [], False),
        ("architecture-notes", "connects to everything", False),
    ],
)
def test_is_flagged(key, answer, flagged):
    assert is_flagged(_question(key), answer) is flagged


def test_open_ended_range():
    q = _question("integrations").model_copy(update={"safe": NumberRange(max=3)})
    assert not is_flagged(q, -100)
    assert is_flagged(q, 4)


def test_question_without_safe_is_never_flagged():
    q = _question("new-technology").model_copy(update={"safe": None})
    assert not is_flagged(q, True)


def test_reviewing_authorities():
    q = questionnaire(
        authority="decision-board", always_review=["security-team", "portfolio-board"]
    )
    assert reviewing_authorities(q) == [
        "decision-board",
        "architecture-team",
        "security-team",
        "portfolio-board",
    ]


class TestEvaluateIntake:
    intake = DEFINITION.intake

    @pytest.mark.parametrize(
        ("answers", "expected"),
        [
            (
                {"new-to-organisation": True, "uncertain-outcome": True, "needs-exploration": True},
                "innovation-project",
            ),
            (
                {
                    "new-to-organisation": True,
                    "uncertain-outcome": False,
                    "needs-exploration": True,
                },
                "innovation-project",
            ),
            (
                {
                    "new-to-organisation": True,
                    "uncertain-outcome": False,
                    "needs-exploration": False,
                },
                "regular-improvement",
            ),
            ({"new-to-organisation": True, "uncertain-outcome": None}, "regular-improvement"),
            ({}, "regular-improvement"),
        ],
    )
    def test_bundled_intake(self, answers, expected):
        assert self.intake is not None
        result = evaluate_intake(self.intake, answers)
        assert result is not None
        assert result.key == expected

    def test_results_carry_kind_and_advice(self):
        assert self.intake is not None
        proceed = evaluate_intake(
            self.intake, {"new-to-organisation": True, "needs-exploration": True}
        )
        stop = evaluate_intake(self.intake, {})
        assert proceed is not None and proceed.kind == "proceed"
        assert stop is not None and stop.kind == "stop" and "regular improvement" in stop.advice

    def test_first_match_wins_and_conditions(self):
        intake = Intake.model_validate(
            {
                "questions": [{"key": "a", "text": "A?"}, {"key": "b", "text": "B?"}],
                "rules": [
                    {
                        "key": "a-not-b",
                        "label": "A but not B",
                        "conditions": [
                            {"question": "a", "answer": True},
                            {"question": "b", "answer": False},
                        ],
                        "result": "first",
                    },
                    {
                        "key": "b-only",
                        "label": "B among one",
                        "min_yes": {"count": 1, "questions": ["b"]},
                        "result": "second",
                    },
                    {
                        "key": "a-again",
                        "label": "A",
                        "conditions": [{"question": "a", "answer": True}],
                        "result": "third",
                    },
                    {"key": "default", "label": "Else", "result": "fallback"},
                ],
                "results": [
                    {"key": "first", "label": "1", "kind": "stop"},
                    {"key": "second", "label": "2", "kind": "proceed"},
                    {"key": "third", "label": "3", "kind": "proceed"},
                    {"key": "fallback", "label": "4", "kind": "stop"},
                ],
            }
        )

        def key(answers):
            result = evaluate_intake(intake, answers)
            return result.key if result else None

        assert key({"a": True, "b": False}) == "first"
        assert key({"a": True, "b": True}) == "second"
        assert key({"a": True}) == "third"
        assert key({"a": False, "b": False}) == "fallback"

    def test_no_rules_gives_none(self):
        assert evaluate_intake(Intake(), {"x": True}) is None


class TestFlowHelpers:
    def test_checkpoints_for_orders_by_position(self):
        keys = [cp.key for cp in checkpoints_for(DEFINITION, "exploration")]
        assert keys == ["poc-self-check", "architecture-security-check", "exploration-decision"]

    def test_checkpoint_order_ignores_list_order(self):
        data = raw()
        exploration = data["phases"][1]
        exploration["checkpoints"].reverse()
        keys = [
            cp.key for cp in checkpoints_for(MethodDefinition.model_validate(data), "exploration")
        ]
        assert keys == ["architecture-security-check", "poc-self-check", "exploration-decision"]

    def test_checkpoints_for_filters_tracks(self):
        data = raw()
        data["tracks"] = [{"key": "alpha", "label": "Alpha"}, {"key": "beta", "label": "Beta"}]
        data["phases"][1]["checkpoints"][0]["tracks"] = ["alpha"]
        definition = MethodDefinition.model_validate(data)
        assert "poc-self-check" in [
            cp.key for cp in checkpoints_for(definition, "exploration", "alpha")
        ]
        assert "poc-self-check" not in [
            cp.key for cp in checkpoints_for(definition, "exploration", "beta")
        ]
        assert "poc-self-check" not in [cp.key for cp in checkpoints_for(definition, "exploration")]

    def test_checkpoints_for_unknown_phase(self):
        with pytest.raises(KeyError):
            checkpoints_for(DEFINITION, "nowhere")

    def test_phase_end_checkpoint(self):
        checkpoint = phase_end_checkpoint(DEFINITION, "demonstration")
        assert checkpoint is not None and checkpoint.key == "demonstration-complete"
        data = raw()
        data["phases"][0]["checkpoints"] = []
        assert phase_end_checkpoint(MethodDefinition.model_validate(data), "ideation") is None

    def test_next_phase(self):
        following = next_phase(DEFINITION, "ideation")
        assert following is not None and following.key == "exploration"
        assert next_phase(DEFINITION, "implementation") is None
        with pytest.raises(KeyError):
            next_phase(DEFINITION, "nowhere")

    def test_pass_outcome(self):
        exploration = {cp.key: cp for cp in DEFINITION.phases[1].checkpoints}
        outcome = pass_outcome(exploration["architecture-security-check"])
        assert outcome is not None and outcome.key == "go"
        closure = DEFINITION.phases[4].checkpoints[1]
        outcome = pass_outcome(closure)
        assert outcome is not None and outcome.effect == "complete"
        no_pass = closure.model_copy(update={"outcomes": closure.outcomes[1:]})
        assert pass_outcome(no_pass) is None

    def test_applies_to_track(self):
        assert applies_to_track(None, None)
        assert applies_to_track(None, "alpha")
        assert applies_to_track(["alpha"], "alpha")
        assert not applies_to_track(["alpha"], "beta")
        assert not applies_to_track(["alpha"], None)
        assert not applies_to_track([], "alpha")


PATH_GROUPS = [
    {
        "key": "way_forward",
        "label": "Way forward",
        "paths": [
            {"key": "build", "label": "Build"},
            {"key": "buy", "label": "Buy"},
            {"key": "partner", "label": "Partner"},
        ],
    },
    {
        "key": "scope",
        "label": "Scope",
        "paths": [{"key": "narrow", "label": "Narrow"}, {"key": "wide", "label": "Wide"}],
    },
]


def _phase(data: dict, key: str) -> dict:
    return next(p for p in data["phases"] if p["key"] == key)


def _checkpoint(data: dict, key: str) -> dict:
    return next(cp for p in data["phases"] for cp in p["checkpoints"] if cp["key"] == key)


def _with_paths() -> dict:
    """Return the bundled method with two path groups, setters and path filters.

    Path-specific steps and outcomes of the bundled method are removed first.
    """
    data = raw()
    data["path_groups"] = copy.deepcopy(PATH_GROUPS)
    for p in data["phases"]:
        p["steps"] = [s for s in p["steps"] if "paths" not in s]
    decision = _checkpoint(data, "exploration-decision")
    decision["outcomes"] = [
        o for o in decision["outcomes"] if o["key"] in ("go", "hold", "return", "stop")
    ] + [
        {"key": f"go-{key}", "label": key, "effect": "advance", "sets_path": key}
        for key in ("build", "buy", "partner")
    ]
    decision["outcomes"][3]["sets_path"] = "partner"
    _checkpoint(data, "evaluation-decision")["outcomes"][1]["sets_path"] = "wide"
    demonstration = _phase(data, "demonstration")
    demonstration["steps"].insert(1, {"key": "select-supplier", "label": "S", "paths": ["buy"]})
    demonstration["steps"].insert(
        2, {"key": "local-build", "label": "L", "paths": ["build", "partner", "narrow"]}
    )
    _checkpoint(data, "pilot-plan-approval")["paths"] = ["build", "buy"]
    return data


PATHS = MethodDefinition.model_validate(_with_paths())


class TestPaths:
    def test_path_group_map_and_lookup(self):
        assert path_group_map(PATHS) == {
            "build": "way_forward",
            "buy": "way_forward",
            "partner": "way_forward",
            "narrow": "scope",
            "wide": "scope",
        }
        group = path_group_of(PATHS, "wide")
        assert group is not None and group.key == "scope"
        assert path_group_of(PATHS, "rent") is None

    @pytest.mark.parametrize(
        ("path_filter", "paths", "expected"),
        [
            (None, None, True),
            (None, {"way_forward": "buy"}, True),
            (["buy"], {"way_forward": "buy"}, True),
            (["buy"], {"way_forward": "build"}, False),
            (["buy"], None, False),
            (["buy"], {"scope": "wide"}, False),
            (["build", "buy"], {"way_forward": "build", "scope": "wide"}, True),
            (["build", "narrow"], {"way_forward": "build", "scope": "narrow"}, True),
            (["build", "narrow"], {"way_forward": "build", "scope": "wide"}, False),
            (["build", "narrow"], {"way_forward": "build"}, False),
            (["build", "rent"], {"way_forward": "build"}, True),
            (["rent"], {"way_forward": "build"}, False),
            ([], {"way_forward": "build"}, False),
        ],
    )
    def test_path_filter_applies(self, path_filter, paths, expected):
        assert path_filter_applies(path_filter, path_group_map(PATHS), paths) is expected

    def test_applies_to_paths(self):
        step = next(s for s in PATHS.phases[2].steps if s.key == "select-supplier")
        assert applies_to_paths(step, PATHS, {"way_forward": "buy"})
        assert not applies_to_paths(step, PATHS, {"way_forward": "build"})
        assert not applies_to_paths(step, PATHS, None)
        assert applies_to_paths(PATHS.phases[2].steps[0], PATHS, None)

    def test_steps_for(self):
        def keys(**kwargs):
            return [step.key for step in steps_for(PATHS, "demonstration", **kwargs)]

        base = ["test-plan", "prepare-pilot", "run-pilot", "measure-pilot"]
        assert keys() == base
        assert keys(paths={"way_forward": "buy"}) == [
            "test-plan",
            "select-supplier",
            "prepare-pilot",
            "run-pilot",
            "measure-pilot",
        ]
        assert keys(paths={"way_forward": "partner"}) == base
        assert keys(paths={"way_forward": "partner", "scope": "narrow"}) == [
            "test-plan",
            "local-build",
            "prepare-pilot",
            "run-pilot",
            "measure-pilot",
        ]
        assert [s.key for s in steps_for(DEFINITION, "ideation")] == [
            "define-problem",
            "strategic-relevance",
            "value-potential",
            "lean-business-case",
        ]
        with pytest.raises(KeyError):
            steps_for(PATHS, "nowhere")

    def test_steps_for_combines_tracks_and_paths(self):
        data = _with_paths()
        data["tracks"] = [{"key": "alpha", "label": "Alpha"}, {"key": "beta", "label": "Beta"}]
        _phase(data, "demonstration")["steps"][1]["tracks"] = ["alpha"]
        definition = MethodDefinition.model_validate(data)
        buy = {"way_forward": "buy"}
        assert "select-supplier" in [
            s.key for s in steps_for(definition, "demonstration", "alpha", buy)
        ]
        assert "select-supplier" not in [
            s.key for s in steps_for(definition, "demonstration", "beta", buy)
        ]
        assert "select-supplier" not in [
            s.key for s in steps_for(definition, "demonstration", "alpha")
        ]

    def test_checkpoints_for_filters_paths(self):
        def keys(*args, **kwargs):
            return [cp.key for cp in checkpoints_for(PATHS, "demonstration", *args, **kwargs)]

        assert keys() == ["demonstration-complete"]
        assert keys(paths={"way_forward": "build"}) == [
            "pilot-plan-approval",
            "demonstration-complete",
        ]
        assert keys(None, {"way_forward": "buy"}) == [
            "pilot-plan-approval",
            "demonstration-complete",
        ]
        assert keys(paths={"way_forward": "partner"}) == ["demonstration-complete"]

    def test_phase_end_checkpoint_with_paths(self):
        data = _with_paths()
        _checkpoint(data, "evaluation-decision")["paths"] = ["build"]
        definition = MethodDefinition.model_validate(data)
        assert phase_end_checkpoint(definition, "evaluation") is None
        assert phase_end_checkpoint(definition, "evaluation", paths={"way_forward": "buy"}) is None
        found = phase_end_checkpoint(definition, "evaluation", None, {"way_forward": "build"})
        assert found is not None and found.key == "evaluation-decision"

    def test_apply_outcome_path(self):
        outcomes = {o.key: o for o in PATHS.phases[1].checkpoints[2].outcomes}
        start = {"scope": "wide"}
        after = apply_outcome_path(PATHS, start, outcomes["go-build"])
        assert after == {"scope": "wide", "way_forward": "build"}
        assert start == {"scope": "wide"}
        assert apply_outcome_path(PATHS, after, outcomes["go-buy"]) == {
            "scope": "wide",
            "way_forward": "buy",
        }
        assert apply_outcome_path(PATHS, after, outcomes["hold"]) == after
        assert apply_outcome_path(PATHS, None, outcomes["go-partner"]) == {"way_forward": "partner"}

    def test_apply_outcome_path_ignores_end_and_unknown_paths(self):
        outcomes = {o.key: o for o in PATHS.phases[1].checkpoints[2].outcomes}
        assert outcomes["stop"].sets_path == "partner"
        assert apply_outcome_path(PATHS, {}, outcomes["stop"]) == {}
        unknown = outcomes["go-build"].model_copy(update={"sets_path": "rent"})
        assert apply_outcome_path(PATHS, {"scope": "narrow"}, unknown) == {"scope": "narrow"}

    def test_bundled_way_forward(self):
        assert possible_paths(DEFINITION) == {"way_forward": ["build", "buy", "partner"]}
        decision = DEFINITION.phases[1].checkpoints[2]
        assert [o.key for o in decision.outcomes][:4] == ["go", "hold", "return", "stop"]
        assert decision.outcomes[0].sets_path is None
        by_key = {o.key: o for o in decision.outcomes}
        paths = apply_outcome_path(DEFINITION, None, by_key["go-buy"])
        assert paths == {"way_forward": "buy"}
        assert [s.key for s in steps_for(DEFINITION, "demonstration", paths=paths)] == [
            "test-plan",
            "select-supplier",
            "prepare-pilot",
            "run-pilot",
            "measure-pilot",
        ]
        assert [s.key for s in steps_for(DEFINITION, "demonstration")] == [
            "test-plan",
            "prepare-pilot",
            "run-pilot",
            "measure-pilot",
        ]
        build = {"way_forward": "build"}
        assert "build-prototype" in [
            s.key for s in steps_for(DEFINITION, "demonstration", None, build)
        ]

    def test_possible_paths(self):
        assert possible_paths(PATHS) == {
            "way_forward": ["build", "buy", "partner"],
            "scope": ["wide"],
        }
        assert possible_paths(DEFINITION) == {
            group.key: [path.key for path in group.paths] for group in DEFINITION.path_groups
        }


class TestAddWorkingDays:
    @pytest.mark.parametrize(
        ("start", "days", "expected"),
        [
            (date(2026, 12, 7), 0, date(2026, 12, 7)),
            (date(2026, 12, 7), 1, date(2026, 12, 8)),
            (date(2026, 12, 7), 5, date(2026, 12, 14)),
            (date(2026, 12, 4), 1, date(2026, 12, 7)),
            (date(2026, 12, 4), 5, date(2026, 12, 11)),
            (date(2026, 12, 5), 0, date(2026, 12, 5)),
            (date(2026, 12, 5), 1, date(2026, 12, 7)),
            (date(2026, 12, 6), 1, date(2026, 12, 7)),
            (date(2026, 12, 3), 10, date(2026, 12, 17)),
            (date(2026, 12, 31), 2, date(2027, 1, 4)),
        ],
    )
    def test_dates(self, start, days, expected):
        assert add_working_days(start, days) == expected

    def test_datetime_keeps_time(self):
        result = add_working_days(datetime(2026, 12, 4, 15, 30), 1)
        assert result == datetime(2026, 12, 7, 15, 30)

    def test_negative_days(self):
        with pytest.raises(ValueError):
            add_working_days(date(2026, 12, 4), -1)


def compare(mutate, before=None):
    old_raw = before if before is not None else raw()
    new_raw = copy.deepcopy(old_raw)
    mutate(new_raw)
    return compare_definitions(
        MethodDefinition.model_validate(old_raw), MethodDefinition.model_validate(new_raw)
    )


def kinds(comparison) -> set[tuple[str, str, bool]]:
    return {(c.kind, c.path, c.breaking) for c in comparison.changes}


def _with_tracks() -> dict:
    data = raw()
    data["tracks"] = [{"key": "alpha", "label": "Alpha"}, {"key": "beta", "label": "Beta"}]
    return data


def _without_paths() -> dict:
    data = raw()
    data["path_groups"] = []
    for p in data["phases"]:
        p["steps"] = [s for s in p["steps"] if "paths" not in s]
        for cp in p["checkpoints"]:
            cp.pop("paths", None)
            cp["outcomes"] = [o for o in cp["outcomes"] if "sets_path" not in o]
    return data


def _drop_checkpoint_filters(data: dict) -> None:
    for p in data["phases"]:
        for cp in p["checkpoints"]:
            cp.pop("paths", None)
            for o in cp["outcomes"]:
                if o["effect"] in ("stop", "complete"):
                    o.pop("sets_path", None)


NEW_PHASE = {"key": "aftercare", "label": "Aftercare", "steps": [{"key": "care", "label": "Care"}]}


class TestCompareDefinitions:
    def test_identical(self):
        result = compare_definitions(DEFINITION, DEFINITION)
        assert result.compatible
        assert result.changes == []

    def test_envelope_is_ignored(self):
        result = compare(lambda d: d.update(exported_at="2026-12-03T10:00:00Z", nodus_version="1"))
        assert result.changes == []

    @pytest.mark.parametrize(
        ("mutate", "path", "message"),
        [
            (
                lambda d: d["meta"].update(overview="New overview"),
                "meta.overview",
                "The overview of the method changed.",
            ),
            (
                lambda d: d["meta"].update(editor_note="Ask the board first"),
                "meta.editor_note",
                "Note for editors on meta changed.",
            ),
            (
                lambda d: d["phases"][0].update(help="New help"),
                "phases.ideation.help",
                "Help text of phases.ideation changed.",
            ),
            (
                lambda d: d["phases"][0]["steps"][0].pop("help"),
                "phases.ideation.steps.define-problem.help",
                "Help text of phases.ideation.steps.define-problem changed.",
            ),
            (
                lambda d: d["phases"][0]["checkpoints"][0].update(editor_note="Draft"),
                "phases.ideation.checkpoints.ideation-decision.editor_note",
                "Note for editors on phases.ideation.checkpoints.ideation-decision changed.",
            ),
            (
                lambda d: d["questionnaires"][0].update(help="Other"),
                "questionnaires.architecture-security.help",
                "Help text of questionnaires.architecture-security changed.",
            ),
            (
                lambda d: d["authorities"][1].update(help="Other"),
                "authorities.decision-board.help",
                "Help text of authorities.decision-board changed.",
            ),
            (
                lambda d: d["path_groups"][0]["paths"][0].update(help="Other"),
                "path_groups.way_forward.paths.build.help",
                "Help text of path_groups.way_forward.paths.build changed.",
            ),
        ],
    )
    def test_help_and_notes_are_compatible_text_changes(self, mutate, path, message):
        result = compare(mutate)
        assert result.compatible
        assert [(c.kind, c.path, c.breaking, c.message) for c in result.changes] == [
            ("text_changed", path, False, message)
        ]

    def test_new_optional_attributes_are_compatible_text_changes(self):
        def with_deliverable(d):
            d["phases"][0]["steps"][0]["deliverables"] = [{"key": "doc", "label": "Doc"}]

        before = _with_tracks()
        with_deliverable(before)
        field_key = before["fields"][0]["key"]
        role_key = before["roles"][0]["key"]
        phase_key = before["phases"][0]["key"]
        step_key = before["phases"][0]["steps"][0]["key"]
        cases = [
            (
                lambda d: d["fields"][0].update(example="Division A"),
                f"fields.{field_key}.example",
                f"Example of fields.{field_key} changed.",
            ),
            (
                lambda d: d["roles"][0].update(filled_by={"alpha": "Lead"}),
                f"roles.{role_key}.filled_by",
                f"Who fills roles.{role_key} per track changed.",
            ),
            (
                lambda d: d["phases"][0]["steps"][0]["deliverables"][0].update(
                    template_url="https://example.org/template"
                ),
                f"phases.{phase_key}.steps.{step_key}.deliverables.doc.template_url",
                f"Template link of phases.{phase_key}.steps.{step_key}.deliverables.doc changed.",
            ),
        ]
        for mutate, path, message in cases:
            result = compare(mutate, before)
            assert result.compatible
            assert [(c.kind, c.path, c.breaking, c.message) for c in result.changes] == [
                ("text_changed", path, False, message)
            ]

    def test_track_help_is_a_text_change(self):
        result = compare(lambda d: d["tracks"][0].update(help="Alpha help"), _with_tracks())
        assert kinds(result) == {("text_changed", "tracks.alpha.help", False)}

    @pytest.mark.parametrize(
        ("mutate", "expected"),
        [
            (
                lambda d: d["phases"][0].update(label="Ideas"),
                ("text_changed", "phases.ideation.label", False),
            ),
            (
                lambda d: d["phases"][0].update(description="New"),
                ("text_changed", "phases.ideation.description", False),
            ),
            (
                lambda d: d["fields"][0].update(help="Other"),
                ("text_changed", "fields.division.help", False),
            ),
            (lambda d: d["meta"].update(name="Renamed"), ("text_changed", "meta.name", False)),
            (
                lambda d: d["questionnaires"][0]["questions"][0].update(text="Changed?"),
                (
                    "text_changed",
                    "questionnaires.architecture-security.questions.new-technology.text",
                    False,
                ),
            ),
            (
                lambda d: d["phases"][0]["checkpoints"][0]["outcomes"][0].update(label="Proceed"),
                (
                    "text_changed",
                    "phases.ideation.checkpoints.ideation-decision.outcomes.go.label",
                    False,
                ),
            ),
            (
                lambda d: d["phases"][0]["steps"].append({"key": "extra", "label": "Extra"}),
                ("step_added", "phases.ideation.steps.extra", False),
            ),
            (
                lambda d: d["phases"][0]["steps"].pop(0),
                ("step_removed", "phases.ideation.steps.define-problem", False),
            ),
            (
                lambda d: d["phases"][0]["steps"][0]["deliverables"].append(
                    {"key": "sketch", "label": "Sketch"}
                ),
                (
                    "deliverable_added",
                    "phases.ideation.steps.define-problem.deliverables.sketch",
                    False,
                ),
            ),
            (
                lambda d: d["fields"].append(
                    {"key": "budget", "label": "Budget", "type": "number"}
                ),
                ("field_added", "fields.budget", False),
            ),
            (lambda d: d["fields"].pop(), ("field_removed", "fields.receiving-team", False)),
            (lambda d: d["phases"].append(NEW_PHASE), ("phase_added", "phases.aftercare", False)),
            (
                lambda d: d["questionnaires"][0]["questions"].append(
                    {"key": "q-new", "text": "New?", "type": "text"}
                ),
                ("question_added", "questionnaires.architecture-security.questions.q-new", False),
            ),
            (
                lambda d: d["phases"][0]["checkpoints"][0]["outcomes"].append(
                    {"key": "later", "label": "Later", "effect": "stay"}
                ),
                (
                    "outcome_added",
                    "phases.ideation.checkpoints.ideation-decision.outcomes.later",
                    False,
                ),
            ),
            (
                lambda d: d["phases"][1]["checkpoints"].insert(
                    0,
                    {
                        "key": "early",
                        "label": "Early",
                        "position": {"after_step": "explore-landscape"},
                        "rule": "team_records",
                    },
                ),
                ("checkpoint_added", "phases.exploration.checkpoints.early", False),
            ),
            (
                lambda d: d["phases"][1]["checkpoints"][2].update(authorities=["portfolio-board"]),
                (
                    "setting_changed",
                    "phases.exploration.checkpoints.exploration-decision.authorities",
                    False,
                ),
            ),
            (
                lambda d: d["questionnaires"][0].update(wait_days=7),
                ("setting_changed", "questionnaires.architecture-security.wait_days", False),
            ),
            (
                lambda d: d["phases"][1]["checkpoints"][0]["form"]["criteria"].pop(),
                (
                    "setting_changed",
                    "phases.exploration.checkpoints.poc-self-check.form.criteria",
                    False,
                ),
            ),
            (
                lambda d: d["phases"][4]["raci"].update({"run-team": "R"}),
                ("raci_changed", "phases.implementation.raci", False),
            ),
            (
                lambda d: d["roles"].append({"key": "sponsor", "label": "Sponsor"}),
                ("role_added", "roles.sponsor", False),
            ),
            (
                lambda d: d["settings"].update(identifier_prefix="PRJ"),
                ("setting_changed", "settings.identifier_prefix", False),
            ),
            (
                lambda d: d["intake"]["questions"][0].update(text="New?"),
                ("intake_changed", "intake", False),
            ),
            (
                lambda d: d["end_states"].append(
                    {"key": "handed-over", "label": "Handed over", "kind": "completed"}
                ),
                ("end_state_added", "end_states.handed-over", False),
            ),
        ],
    )
    def test_compatible_changes(self, mutate, expected):
        result = compare(mutate)
        assert expected in kinds(result)
        assert result.compatible

    @pytest.mark.parametrize(
        ("mutate", "expected"),
        [
            (lambda d: d["phases"].pop(), ("phase_removed", "phases.implementation", True)),
            (
                lambda d: d["phases"][2].update(key="pilot"),
                ("phase_removed", "phases.demonstration", True),
            ),
            (
                lambda d: d["phases"].insert(1, NEW_PHASE),
                ("phase_inserted", "phases.aftercare", True),
            ),
            (
                lambda d: d["phases"].insert(3, d["phases"].pop(2)),
                ("phases_reordered", "phases", True),
            ),
            (
                lambda d: d["phases"][1]["checkpoints"].pop(0),
                ("checkpoint_removed", "phases.exploration.checkpoints.poc-self-check", True),
            ),
            (
                lambda d: d["phases"][0]["checkpoints"][0]["outcomes"].pop(1),
                (
                    "outcome_removed",
                    "phases.ideation.checkpoints.ideation-decision.outcomes.hold",
                    True,
                ),
            ),
            (
                lambda d: d["phases"][0]["checkpoints"][0].update(rule="team_records"),
                (
                    "checkpoint_rule_changed",
                    "phases.ideation.checkpoints.ideation-decision.rule",
                    True,
                ),
            ),
            (
                lambda d: d["phases"][1]["checkpoints"][0].update(
                    position={"after_step": "assess-solutions"}
                ),
                (
                    "checkpoint_position_changed",
                    "phases.exploration.checkpoints.poc-self-check.position",
                    True,
                ),
            ),
            (
                lambda d: d["phases"][1]["checkpoints"][0].update(position="phase_end"),
                (
                    "checkpoint_position_changed",
                    "phases.exploration.checkpoints.poc-self-check.position",
                    True,
                ),
            ),
            (
                lambda d: d["phases"][2]["checkpoints"].append(
                    d["phases"][1]["checkpoints"].pop(0)
                ),
                (
                    "checkpoint_position_changed",
                    "phases.demonstration.checkpoints.poc-self-check.position",
                    True,
                ),
            ),
            (
                lambda d: d["phases"][1]["checkpoints"][2]["outcomes"][2].update(
                    target_phase="exploration"
                ),
                (
                    "outcome_changed",
                    "phases.exploration.checkpoints.exploration-decision.outcomes.return",
                    True,
                ),
            ),
            (lambda d: d["end_states"].pop(), ("end_state_removed", "end_states.stopped", True)),
            (
                lambda d: d["end_states"][0].update(kind="stopped"),
                ("end_state_changed", "end_states.completed.kind", True),
            ),
            (
                lambda d: d["fields"][1].update(type="long_text"),
                ("field_type_changed", "fields.strategic-theme.type", True),
            ),
        ],
    )
    def test_breaking_changes(self, mutate, expected):
        result = compare(mutate)
        assert expected in kinds(result)
        assert not result.compatible

    def test_rekeyed_phase_is_removed_and_inserted(self):
        result = compare(lambda d: d["phases"][2].update(key="pilot"))
        assert {
            ("phase_removed", "phases.demonstration", True),
            ("phase_inserted", "phases.pilot", True),
        } <= kinds(result)

    def test_track_removed_is_breaking_and_added_is_not(self):
        added = compare(
            lambda d: d["tracks"].append({"key": "gamma", "label": "Gamma"}), before=_with_tracks()
        )
        assert added.compatible
        assert ("track_added", "tracks.gamma", False) in kinds(added)
        removed = compare(lambda d: d["tracks"].pop(), before=_with_tracks())
        assert not removed.compatible
        assert ("track_removed", "tracks.beta", True) in kinds(removed)

    def test_track_label_change_is_compatible(self):
        result = compare(lambda d: d["tracks"][0].update(label="First"), before=_with_tracks())
        assert result.compatible
        assert ("text_changed", "tracks.alpha.label", False) in kinds(result)

    def test_question_removed_is_compatible(self):
        result = compare(lambda d: d["questionnaires"][0]["questions"].pop())
        assert result.compatible

    def test_path_changes(self):
        def check(mutate, kind, path, breaking):
            result = compare(mutate, before=_with_paths())
            assert (kind, path, breaking) in kinds(result)
            assert result.compatible is not breaking

        decision = "phases.exploration.checkpoints.exploration-decision"
        check(
            lambda d: d["path_groups"].append({"key": "speed", "label": "Speed", "paths": []}),
            "path_group_added",
            "path_groups.speed",
            False,
        )
        check(
            lambda d: d["path_groups"][1]["paths"].append({"key": "global", "label": "Global"}),
            "path_added",
            "path_groups.scope.paths.global",
            False,
        )
        check(
            lambda d: d["path_groups"][0].update(label="Route"),
            "text_changed",
            "path_groups.way_forward.label",
            False,
        )
        check(
            lambda d: _checkpoint(d, "exploration-decision")["outcomes"][1].update(sets_path="buy"),
            "outcome_path_added",
            f"{decision}.outcomes.hold.sets_path",
            False,
        )
        check(
            lambda d: _phase(d, "evaluation")["steps"][0].update(paths=["buy"]),
            "setting_changed",
            "phases.evaluation.steps.evaluate-pilot.paths",
            False,
        )
        check(
            lambda d: _phase(d, "demonstration")["steps"][1].update(paths=["buy", "partner"]),
            "setting_changed",
            "phases.demonstration.steps.select-supplier.paths",
            False,
        )
        check(
            lambda d: d["path_groups"].pop(),
            "path_group_removed",
            "path_groups.scope",
            True,
        )
        check(
            lambda d: d["path_groups"][0]["paths"].pop(),
            "path_removed",
            "path_groups.way_forward.paths.partner",
            True,
        )
        check(
            lambda d: _checkpoint(d, "exploration-decision")["outcomes"][4].update(sets_path="buy"),
            "outcome_path_changed",
            f"{decision}.outcomes.go-build.sets_path",
            True,
        )
        check(
            lambda d: _checkpoint(d, "exploration-decision")["outcomes"][4].pop("sets_path"),
            "outcome_path_changed",
            f"{decision}.outcomes.go-build.sets_path",
            True,
        )
        check(
            lambda d: _checkpoint(d, "evaluation-decision").update(paths=["build"]),
            "checkpoint_paths_changed",
            "phases.evaluation.checkpoints.evaluation-decision.paths",
            True,
        )
        check(
            lambda d: _checkpoint(d, "pilot-plan-approval").update(paths=["build"]),
            "checkpoint_paths_changed",
            "phases.demonstration.checkpoints.pilot-plan-approval.paths",
            True,
        )
        check(
            lambda d: _checkpoint(d, "pilot-plan-approval").pop("paths"),
            "checkpoint_paths_changed",
            "phases.demonstration.checkpoints.pilot-plan-approval.paths",
            True,
        )

    def test_adding_paths_to_a_method_is_compatible(self):
        result = compare(
            lambda d: d.update(_with_paths()) or _drop_checkpoint_filters(d),
            before=_without_paths(),
        )
        assert result.compatible
        assert ("path_group_added", "path_groups.way_forward", False) in kinds(result)

    def test_changes_carry_messages(self):
        result = compare(lambda d: d["phases"].pop())
        assert all(change.message for change in result.changes)
