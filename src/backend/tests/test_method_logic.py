"""Tests for the pure method functions: questionnaires, intake, flow helpers, dates, comparison."""

import copy
import json
from datetime import date, datetime
from pathlib import Path

import pytest

from app.schemas.method import Intake, MethodDefinition, NumberRange, Questionnaire
from app.services.method_logic import (
    add_working_days,
    applies_to_track,
    checkpoints_for,
    compare_definitions,
    evaluate_intake,
    evaluate_questionnaire,
    is_flagged,
    next_phase,
    pass_outcome,
    phase_end_checkpoint,
    reviewing_authorities,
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

    def test_changes_carry_messages(self):
        result = compare(lambda d: d["phases"].pop())
        assert all(change.message for change in result.changes)
