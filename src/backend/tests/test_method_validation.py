"""Tests for method validation: one failing fixture per issue code, built from the bundled method."""

import copy
import json
from collections.abc import Callable
from pathlib import Path

import pytest

from app.schemas.method import MethodDefinition
from app.services import method_validation
from app.services.method_validation import (
    ERROR_CODES,
    WARNING_CODES,
    Issue,
    has_errors,
    validate_definition,
)

BUNDLED = (
    Path(__file__).resolve().parents[1]
    / "app"
    / "seed"
    / "methods"
    / "five-phase-funnel.nodus-method.json"
)
RAW = json.loads(BUNDLED.read_text())


def phase(d: dict, key: str) -> dict:
    return next(p for p in d["phases"] if p["key"] == key)


def checkpoint(d: dict, key: str) -> dict:
    return next(cp for p in d["phases"] for cp in p["checkpoints"] if cp["key"] == key)


def outcome(d: dict, cp_key: str, key: str) -> dict:
    return next(o for o in checkpoint(d, cp_key)["outcomes"] if o["key"] == key)


def question(d: dict, key: str) -> dict:
    return next(q for q in d["questionnaires"][0]["questions"] if q["key"] == key)


def drop_outcome(d: dict, cp_key: str, key: str) -> None:
    cp = checkpoint(d, cp_key)
    cp["outcomes"] = [o for o in cp["outcomes"] if o["key"] != key]


def issues_for(mutate: Callable[[dict], object], known_methods=None) -> list[Issue]:
    raw = copy.deepcopy(RAW)
    mutate(raw)
    return validate_definition(MethodDefinition.model_validate(raw), known_methods)


def codes(issues: list[Issue]) -> set[str]:
    return {issue.code for issue in issues}


def find(issues: list[Issue], code: str) -> Issue:
    return next(issue for issue in issues if issue.code == code)


def test_bundled_method_has_no_issues():
    assert validate_definition(MethodDefinition.model_validate(RAW)) == []


def _add_tracks(d: dict) -> None:
    d["tracks"] = [{"key": "alpha", "label": "Alpha"}, {"key": "beta", "label": "Beta"}]
    d["intake"]["results"][0] = {
        "key": "innovation-project",
        "label": "A",
        "kind": "track",
        "track": "alpha",
    }


def _stuck_exploration(d: dict) -> None:
    for cp in phase(d, "exploration")["checkpoints"]:
        cp["outcomes"] = [o for o in cp["outcomes"] if o["effect"] in ("hold", "stay")]
    checkpoint(d, "exploration-decision")["outcomes"].append(
        {"key": "redo", "label": "Redo", "effect": "stay"}
    )


def _objection_window_without_days(d: dict) -> None:
    checkpoint(d, "exploration-decision")["rule"] = "objection_window"


def _no_wait_days_on_questionnaire(d: dict) -> None:
    d["questionnaires"][0]["wait_days"] = 0


def _notify_without_reviewers(d: dict) -> None:
    for q in d["questionnaires"][0]["questions"]:
        q.pop("safe", None)
        q.pop("authority", None)


WAY_FORWARD = {
    "key": "way_forward",
    "label": "Way forward",
    "paths": [
        {"key": "build", "label": "Build"},
        {"key": "buy", "label": "Buy"},
        {"key": "partner", "label": "Partner"},
    ],
}
BASE_DECISION_OUTCOMES = ("go", "hold", "return", "stop")


def _paths(d: dict) -> None:
    """Put the way-forward group on the method, set by three outcomes of the exploration decision.

    Path-specific steps and outcomes already in the bundled method are removed first, so
    list indexes in the cases below do not depend on them.
    """
    d["path_groups"] = [copy.deepcopy(WAY_FORWARD)]
    for p in d["phases"]:
        p["steps"] = [s for s in p["steps"] if "paths" not in s]
    cp = checkpoint(d, "exploration-decision")
    cp["outcomes"] = [o for o in cp["outcomes"] if o["key"] in BASE_DECISION_OUTCOMES] + [
        {"key": f"go-{key}", "label": f"Go: {key}", "effect": "advance", "sets_path": key}
        for key in ("build", "buy", "partner")
    ]


def _with_paths(*mutations: Callable[[dict], object]) -> Callable[[dict], None]:
    def mutate(d: dict) -> None:
        _paths(d)
        for mutation in mutations:
            mutation(d)

    return mutate


def _evaluation_step(d: dict) -> dict:
    return phase(d, "evaluation")["steps"][0]


def _second_phase_end(d: dict, key: str, paths: list[str] | None) -> dict:
    extra = copy.deepcopy(checkpoint(d, "evaluation-decision"))
    extra["key"] = key
    if paths is None:
        extra.pop("paths", None)
    else:
        extra["paths"] = paths
    phase(d, "evaluation")["checkpoints"].append(extra)
    return extra


ERROR_CASES: list[tuple[str, str, Callable[[dict], object]]] = [
    ("duplicate_key", "roles.4.key", lambda d: d["roles"].append(dict(d["roles"][0]))),
    (
        "duplicate_key",
        "phases.4.checkpoints.0.key",
        lambda d: checkpoint(d, "portfolio-approval").update(key="ideation-decision"),
    ),
    (
        "duplicate_key",
        "phases.0.checkpoints.0.outcomes.1.key",
        lambda d: outcome(d, "ideation-decision", "hold").update(key="go"),
    ),
    (
        "duplicate_key",
        "phases.1.steps.1.deliverables.0.key",
        lambda d: phase(d, "exploration")["steps"][1]["deliverables"][0].update(
            key="problem-statement"
        ),
    ),
    (
        "unknown_reference",
        "phases.1.checkpoints.2.authorities.0",
        lambda d: checkpoint(d, "exploration-decision").update(authorities=["nobody"]),
    ),
    (
        "unknown_reference",
        "phases.0.steps.1.fields.0",
        lambda d: phase(d, "ideation")["steps"][1]["fields"].__setitem__(0, "missing-field"),
    ),
    (
        "unknown_reference",
        "phases.1.checkpoints.0.position.after_step",
        lambda d: checkpoint(d, "poc-self-check").update(position={"after_step": "test-plan"}),
    ),
    (
        "unknown_reference",
        "phases.0.raci.sponsor",
        lambda d: phase(d, "ideation")["raci"].update(sponsor="C"),
    ),
    (
        "unknown_reference",
        "questionnaires.0.questions.2.safe.0",
        lambda d: question(d, "hosting").update(safe=["on-the-moon"]),
    ),
    (
        "unknown_reference",
        "intake.rules.1.result",
        lambda d: d["intake"]["rules"][1].update(result="nowhere"),
    ),
    (
        "unknown_reference",
        "fields.4.required_from_phase",
        lambda d: d["fields"][4].update(required_from_phase="delivery"),
    ),
    ("no_phases", "phases", lambda d: d.update(phases=[])),
    ("no_end_states", "end_states", lambda d: d.update(end_states=[])),
    ("phase_unreachable", "phases.1", lambda d: drop_outcome(d, "ideation-decision", "go")),
    ("no_path_to_end", "phases.1", _stuck_exploration),
    (
        "outcome_target_missing",
        "phases.1.checkpoints.2.outcomes.2.target_phase",
        lambda d: outcome(d, "exploration-decision", "return").pop("target_phase"),
    ),
    (
        "outcome_target_missing",
        "phases.0.checkpoints.0.outcomes.2.end_state",
        lambda d: outcome(d, "ideation-decision", "stop").pop("end_state"),
    ),
    (
        "return_not_earlier",
        "phases.1.checkpoints.2.outcomes.2.target_phase",
        lambda d: outcome(d, "exploration-decision", "return").update(target_phase="evaluation"),
    ),
    (
        "return_not_earlier",
        "phases.1.checkpoints.2.outcomes.2.target_phase",
        lambda d: outcome(d, "exploration-decision", "return").update(target_phase="exploration"),
    ),
    (
        "advance_without_next_phase",
        "phases.4.checkpoints.1.outcomes.0.effect",
        lambda d: outcome(d, "project-closure", "complete").update(
            effect="advance", end_state=None
        ),
    ),
    (
        "end_state_kind_mismatch",
        "phases.0.checkpoints.0.outcomes.2.end_state",
        lambda d: outcome(d, "ideation-decision", "stop").update(end_state="completed"),
    ),
    (
        "multiple_phase_end_checkpoints",
        "phases.1.checkpoints.2",
        lambda d: checkpoint(d, "poc-self-check").update(position="phase_end"),
    ),
    (
        "checkpoint_no_outcomes",
        "phases.0.checkpoints.0.outcomes",
        lambda d: checkpoint(d, "ideation-decision").update(outcomes=[]),
    ),
    (
        "checkpoint_no_authority",
        "phases.1.checkpoints.2.authorities",
        lambda d: checkpoint(d, "exploration-decision").update(authorities=[]),
    ),
    (
        "checkpoint_no_questionnaire",
        "phases.1.checkpoints.1.form.questionnaires",
        lambda d: checkpoint(d, "architecture-security-check")["form"].update(questionnaires=[]),
    ),
    (
        "checkpoint_no_pass_outcome",
        "phases.1.checkpoints.1.outcomes",
        lambda d: drop_outcome(d, "architecture-security-check", "go"),
    ),
    ("wait_days_missing", "phases.1.checkpoints.2.wait_days", _objection_window_without_days),
    ("wait_days_missing", "questionnaires.0.wait_days", _no_wait_days_on_questionnaire),
    (
        "questionnaire_empty",
        "questionnaires.0.questions",
        lambda d: d["questionnaires"][0].update(questions=[]),
    ),
    (
        "questionnaire_no_reviewer",
        "questionnaires.0.questions.2.authority",
        lambda d: question(d, "hosting").pop("authority"),
    ),
    ("questionnaire_no_reviewer", "questionnaires.0.authority", _notify_without_reviewers),
    ("options_missing", "fields.0.options", lambda d: d["fields"][0].update(options=[])),
    (
        "options_missing",
        "questionnaires.0.questions.2.options",
        lambda d: question(d, "hosting").update(options=[], safe=[]),
    ),
    (
        "safe_type_mismatch",
        "questionnaires.0.questions.0.safe",
        lambda d: question(d, "new-technology").update(safe={"min": 1}),
    ),
    (
        "safe_type_mismatch",
        "questionnaires.0.questions.5.safe",
        lambda d: question(d, "architecture-notes").update(safe=True),
    ),
    (
        "invalid_range",
        "questionnaires.0.questions.1.safe",
        lambda d: question(d, "integrations").update(safe={"min": 5, "max": 1}),
    ),
    (
        "authority_role_mismatch",
        "authorities.0.role_key",
        lambda d: d["authorities"][0].pop("role_key"),
    ),
    (
        "authority_role_mismatch",
        "authorities.1.role_key",
        lambda d: d["authorities"][1].update(role_key="business-owner"),
    ),
    (
        "excludes_all_tracks",
        "phases.0.steps.0.tracks",
        lambda d: (_add_tracks(d), phase(d, "ideation")["steps"][0].update(tracks=[])),
    ),
    (
        "excludes_all_tracks",
        "phases.0.checkpoints.0.tracks",
        lambda d: checkpoint(d, "ideation-decision").update(tracks=[]),
    ),
    (
        "duplicate_key",
        "path_groups.1.key",
        _with_paths(lambda d: d["path_groups"].append(dict(WAY_FORWARD, paths=[]))),
    ),
    (
        "duplicate_key",
        "path_groups.0.paths.3.key",
        _with_paths(lambda d: d["path_groups"][0]["paths"].append({"key": "buy", "label": "B"})),
    ),
    (
        "unknown_reference",
        "phases.3.steps.0.paths.0",
        _with_paths(lambda d: _evaluation_step(d).update(paths=["rent"])),
    ),
    (
        "unknown_reference",
        "phases.1.checkpoints.2.outcomes.4.sets_path",
        _with_paths(lambda d: outcome(d, "exploration-decision", "go-build").update(sets_path="x")),
    ),
    (
        "excludes_all_paths",
        "phases.3.steps.0.paths",
        _with_paths(lambda d: _evaluation_step(d).update(paths=[])),
    ),
    (
        "excludes_all_paths",
        "phases.3.checkpoints.0.paths",
        _with_paths(lambda d: checkpoint(d, "evaluation-decision").update(paths=[])),
    ),
    (
        "path_never_set",
        "phases.3.steps.0.paths.1",
        _with_paths(
            lambda d: drop_outcome(d, "exploration-decision", "go-buy"),
            lambda d: _evaluation_step(d).update(paths=["build", "buy"]),
        ),
    ),
    (
        "multiple_phase_end_checkpoints",
        "phases.3.checkpoints.1",
        _with_paths(
            lambda d: checkpoint(d, "evaluation-decision").update(paths=["build", "buy"]),
            lambda d: _second_phase_end(d, "sourced-decision", ["buy", "partner"]),
        ),
    ),
    (
        "multiple_phase_end_checkpoints",
        "phases.3.checkpoints.1",
        _with_paths(lambda d: _second_phase_end(d, "built-decision", ["build"])),
    ),
    ("intake_no_default", "intake.rules", lambda d: d["intake"]["rules"].pop()),
    (
        "intake_invalid_rule",
        "intake.rules.0.min_yes.count",
        lambda d: d["intake"]["rules"][0]["min_yes"].update(count=4),
    ),
    (
        "intake_result_mismatch",
        "intake.results.0.kind",
        lambda d: d.update(tracks=[{"key": "alpha", "label": "Alpha"}]),
    ),
    (
        "intake_result_mismatch",
        "intake.results.0.track",
        lambda d: d["intake"]["results"][0].update(kind="track"),
    ),
    (
        "intake_result_mismatch",
        "intake.results.0.tracks",
        lambda d: (
            _add_tracks(d),
            d["intake"]["results"][0].update(kind="paired", tracks=["alpha", "alpha"]),
        ),
    ),
    (
        "intake_result_mismatch",
        "intake.results.0.method",
        lambda d: d["intake"]["results"][0].update(kind="method"),
    ),
]


@pytest.mark.parametrize(
    ("code", "path", "mutate"),
    ERROR_CASES,
    ids=[f"{code}-{i}" for i, (code, _, _) in enumerate(ERROR_CASES)],
)
def test_error_case(code, path, mutate):
    issues = issues_for(mutate)
    matching = [i for i in issues if i.code == code]
    assert matching, f"expected {code}, got {[(i.code, i.path) for i in issues]}"
    assert path in [i.path for i in matching]
    assert all(i.severity == "error" for i in matching)
    assert all(i.message for i in matching)
    assert has_errors(issues)


def test_every_error_code_has_a_case():
    assert {code for code, _, _ in ERROR_CASES} == set(ERROR_CODES)


WARNING_CASES: list[tuple[str, str, Callable[[dict], object]]] = [
    (
        "phase_without_steps",
        "phases.2.steps",
        lambda d: phase(d, "demonstration").update(
            steps=[], checkpoints=[dict(checkpoint(d, "demonstration-complete"), form={})]
        ),
    ),
    (
        "phase_without_checkpoint",
        "phases.2.checkpoints",
        lambda d: phase(d, "demonstration")["checkpoints"].pop(),
    ),
    ("role_without_raci", "roles.3", lambda d: [p["raci"].pop("run-team") for p in d["phases"]]),
    (
        "unused_field",
        "fields.1",
        lambda d: phase(d, "ideation")["steps"][1].update(fields=["division"]),
    ),
    (
        "unused_questionnaire",
        "questionnaires.0",
        lambda d: checkpoint(d, "architecture-security-check").update(rule="team_records", form={}),
    ),
    (
        "unused_authority",
        "authorities.2",
        lambda d: checkpoint(d, "portfolio-approval").update(authorities=["decision-board"]),
    ),
    (
        "single_outcome",
        "phases.2.checkpoints.1.outcomes",
        lambda d: checkpoint(d, "demonstration-complete").update(
            outcomes=[outcome(d, "demonstration-complete", "go")]
        ),
    ),
    (
        "options_ignored",
        "fields.1.options",
        lambda d: d["fields"][1].update(options=[{"key": "a", "label": "A"}]),
    ),
    (
        "outcome_target_ignored",
        "phases.0.checkpoints.0.outcomes.0.end_state",
        lambda d: outcome(d, "ideation-decision", "go").update(end_state="stopped"),
    ),
    (
        "outcome_target_ignored",
        "phases.0.checkpoints.0.outcomes.1.target_phase",
        lambda d: outcome(d, "ideation-decision", "hold").update(target_phase="ideation"),
    ),
    (
        "unused_path",
        "path_groups.0.paths.3",
        _with_paths(
            lambda d: d["path_groups"][0]["paths"].append({"key": "experiment", "label": "E"})
        ),
    ),
    (
        "path_set_ignored",
        "phases.1.checkpoints.2.outcomes.3.sets_path",
        _with_paths(lambda d: outcome(d, "exploration-decision", "stop").update(sets_path="buy")),
    ),
    (
        "path_filter_before_choice",
        "phases.1.steps.0.paths",
        _with_paths(lambda d: phase(d, "exploration")["steps"][0].update(paths=["build"])),
    ),
    (
        "path_filter_before_choice",
        "phases.1.checkpoints.0.paths",
        _with_paths(lambda d: checkpoint(d, "poc-self-check").update(paths=["buy"])),
    ),
    (
        "path_group_single",
        "path_groups.1.paths",
        _with_paths(
            lambda d: d["path_groups"].append(
                {"key": "scope", "label": "Scope", "paths": [{"key": "narrow", "label": "N"}]}
            ),
            lambda d: outcome(d, "evaluation-decision", "hold").update(sets_path="narrow"),
        ),
    ),
    (
        "intake_rule_unreachable",
        "intake.rules.2",
        lambda d: d["intake"]["rules"].append(
            {"key": "late", "label": "Late", "result": "regular-improvement"}
        ),
    ),
    (
        "help_unsupported_content",
        "phases.0.steps.1.help",
        lambda d: phase(d, "ideation")["steps"][1].update(help="See ![x](https://x.test/a.png)"),
    ),
    (
        "help_unsupported_content",
        "meta.overview",
        lambda d: d["meta"].update(overview="Read <b>this</b> first."),
    ),
    (
        "help_unsupported_content",
        "path_groups.0.paths.1.help",
        lambda d: d["path_groups"][0]["paths"][1].update(help="<!-- hidden -->"),
    ),
    ("text_long", "roles.0.description", lambda d: d["roles"][0].update(description="x" * 141)),
]


@pytest.mark.parametrize(
    ("code", "path", "mutate"),
    WARNING_CASES,
    ids=[f"{code}-{i}" for i, (code, _, _) in enumerate(WARNING_CASES)],
)
def test_warning_case(code, path, mutate):
    issues = issues_for(mutate)
    assert [(i.severity, i.code, i.path) for i in issues] == [("warning", code, path)]
    assert not has_errors(issues)


def test_every_warning_code_has_a_case():
    assert {code for code, _, _ in WARNING_CASES} == set(WARNING_CODES)


def test_codes_do_not_overlap():
    assert not set(ERROR_CODES) & set(WARNING_CODES)


@pytest.mark.parametrize(
    "text",
    [
        "Plain **markdown** with a [link](https://example.org) and <https://example.org>.",
        "![How a checkpoint decides](figure:checkpoint-rules)",
        "![Window](figure:objection-window?days=5)",
        "Use `<div>` in code, or a block:\n\n```\n<script>x</script>\n```",
        "When a < b and c > d, nothing is HTML.",
    ],
)
def test_supported_help_has_no_issue(text):
    issues = issues_for(lambda d: checkpoint(d, "ideation-decision").update(help=text))
    assert "help_unsupported_content" not in codes(issues)


@pytest.mark.parametrize(
    ("text", "count"),
    [
        ("![x](data:image/png;base64,AAAA)", 1),
        ("![x][remote]\n\n[remote]: https://x.test/a.png", 1),
        ('<img src="x" onerror="alert(1)">', 1),
        ("<script>alert(1)</script> and ![x](/api/media/a.png)", 2),
    ],
)
def test_unsupported_help_warns(text, count):
    issues = issues_for(lambda d: d["questionnaires"][0].update(help=text))
    found = [i for i in issues if i.code == "help_unsupported_content"]
    assert [i.path for i in found] == ["questionnaires.0.help"] * count
    assert all(i.severity == "warning" for i in found)


def test_track_filters_are_checked_per_track():
    def mutate(d):
        _add_tracks(d)
        beta_end = copy.deepcopy(checkpoint(d, "exploration-decision"))
        beta_end.update(key="beta-decision", tracks=["beta"])
        checkpoint(d, "exploration-decision")["tracks"] = ["alpha"]
        phase(d, "exploration")["checkpoints"].append(beta_end)

    assert issues_for(mutate) == []


def test_missing_phase_end_on_one_track_warns_once():
    def mutate(d):
        _add_tracks(d)
        checkpoint(d, "exploration-decision")["tracks"] = ["alpha"]

    issues = issues_for(mutate)
    assert [(i.code, i.path) for i in issues] == [
        ("phase_without_checkpoint", "phases.1.checkpoints")
    ]


def test_unknown_track_in_filter():
    issues = issues_for(lambda d: phase(d, "ideation")["steps"][0].update(tracks=["gamma"]))
    assert ("unknown_reference", "phases.0.steps.0.tracks.0") in {(i.code, i.path) for i in issues}


def test_unreachable_on_one_track_names_the_track():
    def mutate(d):
        _add_tracks(d)
        beta_end = copy.deepcopy(checkpoint(d, "ideation-decision"))
        beta_end.update(key="beta-ideation", tracks=["beta"])
        beta_end["outcomes"] = [o for o in beta_end["outcomes"] if o["key"] != "go"]
        checkpoint(d, "ideation-decision")["tracks"] = ["alpha"]
        phase(d, "ideation")["checkpoints"].append(beta_end)

    issue = find(issues_for(mutate), "phase_unreachable")
    assert issue.path == "phases.1"
    assert "'beta'" in issue.message
    assert "'alpha'" not in issue.message


def test_phase_without_checkpoint_is_reachable_by_editors():
    issues = issues_for(lambda d: phase(d, "ideation").update(checkpoints=[]))
    assert codes(issues) == {"phase_without_checkpoint"}


def test_return_to_a_finishing_phase_counts_as_a_way_out():
    def mutate(d):
        cp = checkpoint(d, "exploration-decision")
        cp["outcomes"] = [o for o in cp["outcomes"] if o["key"] in ("hold", "return")]
        for other in ("poc-self-check", "architecture-security-check"):
            drop_outcome(d, other, "stop")

    issues = issues_for(mutate)
    assert "no_path_to_end" not in codes(issues)
    assert "phase_unreachable" in codes(issues)


def test_complete_in_an_earlier_phase_is_allowed():
    def mutate(d):
        checkpoint(d, "ideation-decision")["outcomes"].append(
            {
                "key": "done",
                "label": "Already solved",
                "effect": "complete",
                "end_state": "completed",
            }
        )

    assert issues_for(mutate) == []


def test_intake_method_result_against_known_methods():
    def mutate(d):
        d["intake"]["results"][1].update(kind="method", method="idea-funnel")

    assert issues_for(mutate) == []
    assert issues_for(mutate, known_methods=["idea-funnel"]) == []
    issue = find(issues_for(mutate, known_methods=["other"]), "unknown_reference")
    assert issue.path == "intake.results.1.method"


def test_intake_paired_result_with_two_tracks_is_valid():
    def mutate(d):
        _add_tracks(d)
        d["intake"]["results"][0].update(kind="paired", track=None, tracks=["alpha", "beta"])

    assert issues_for(mutate) == []


def test_intake_conditions_reference_questions():
    def mutate(d):
        d["intake"]["rules"][0]["conditions"] = [{"question": "missing", "answer": True}]

    issue = find(issues_for(mutate), "unknown_reference")
    assert issue.path == "intake.rules.0.conditions.0.question"


def test_has_errors():
    warning = Issue("warning", "single_outcome", "m", "p")
    error = Issue("error", "no_phases", "m", "phases")
    assert not has_errors([])
    assert not has_errors([warning])
    assert has_errors([warning, error])


def test_path_fixture_is_valid():
    assert issues_for(_paths) == []


def test_path_filter_after_the_choice_is_valid():
    def mutate(d):
        _paths(d)
        _evaluation_step(d)["paths"] = ["build", "partner"]
        phase(d, "implementation")["steps"][0]["paths"] = ["buy"]

    assert issues_for(mutate) == []


def test_exclusive_phase_end_checkpoints_cover_every_path():
    def mutate(d):
        _paths(d)
        drop_outcome(d, "exploration-decision", "go")
        checkpoint(d, "evaluation-decision")["paths"] = ["build"]
        _second_phase_end(d, "sourced-decision", ["buy", "partner"])

    assert issues_for(mutate) == []


def test_phase_without_phase_end_for_one_choice_warns():
    def mutate(d):
        _paths(d)
        checkpoint(d, "evaluation-decision")["paths"] = ["build"]
        _second_phase_end(d, "sourced-decision", ["buy", "partner"])

    issues = issues_for(mutate)
    assert [(i.code, i.path) for i in issues] == [
        ("phase_without_checkpoint", "phases.3.checkpoints")
    ]


def test_exclusive_filters_in_different_groups_still_clash():
    def mutate(d):
        _paths(d)
        d["path_groups"].append(
            {
                "key": "scope",
                "label": "Scope",
                "paths": [{"key": "narrow", "label": "N"}, {"key": "wide", "label": "W"}],
            }
        )
        cp = checkpoint(d, "pilot-plan-approval")
        cp["outcomes"] += [
            {"key": "narrow", "label": "Narrow", "effect": "advance", "sets_path": "narrow"},
            {"key": "wide", "label": "Wide", "effect": "advance", "sets_path": "wide"},
        ]
        checkpoint(d, "evaluation-decision")["paths"] = ["build"]
        _second_phase_end(d, "wide-decision", ["wide"])

    issue = find(issues_for(mutate), "multiple_phase_end_checkpoints")
    assert issue.path == "phases.3.checkpoints.1"


def _stuck_on_build(d: dict) -> None:
    _paths(d)
    drop_outcome(d, "exploration-decision", "go")
    checkpoint(d, "evaluation-decision")["paths"] = ["buy", "partner"]
    built = _second_phase_end(d, "built-review", ["build"])
    built["outcomes"] = [
        {"key": "hold", "label": "Hold", "effect": "hold"},
        {"key": "again", "label": "Again", "effect": "stay"},
    ]


def test_flow_is_checked_per_path():
    issues = issues_for(_stuck_on_build)
    assert [(i.code, i.path) for i in issues] == [("no_path_to_end", "phases.3")]
    assert "'build'" in issues[0].message
    assert "'buy'" not in issues[0].message


def _stuck_on_build_with_scope(d: dict) -> None:
    _stuck_on_build(d)
    d["path_groups"].append(
        {
            "key": "scope",
            "label": "Scope",
            "paths": [{"key": "narrow", "label": "N"}, {"key": "wide", "label": "W"}],
        }
    )
    checkpoint(d, "pilot-plan-approval")["outcomes"] += [
        {"key": "narrow", "label": "Narrow", "effect": "advance", "sets_path": "narrow"},
        {"key": "wide", "label": "Wide", "effect": "advance", "sets_path": "wide"},
    ]
    checkpoint(d, "portfolio-approval")["paths"] = ["narrow", "wide"]


def test_flow_check_falls_back_to_one_group_at_a_time(monkeypatch):
    expected = [("no_path_to_end", "phases.3")]
    assert [(i.code, i.path) for i in issues_for(_stuck_on_build_with_scope)] == expected
    monkeypatch.setattr(method_validation, "FLOW_STATE_LIMIT", 0)
    raw = copy.deepcopy(RAW)
    _stuck_on_build_with_scope(raw)
    validator = method_validation._Validator(MethodDefinition.model_validate(raw), None)
    assert [a.tracked for a in validator.flow()[None]] == [
        frozenset({"scope"}),
        frozenset({"way_forward"}),
    ]
    assert [(i.code, i.path) for i in issues_for(_stuck_on_build_with_scope)] == expected
    assert issues_for(_paths) == []


def test_path_set_within_a_phase_opens_its_phase_end():
    def mutate(d):
        _paths(d)
        drop_outcome(d, "exploration-decision", "go")
        approval = checkpoint(d, "pilot-plan-approval")
        approval["outcomes"].append(
            {"key": "switch", "label": "Switch to buying", "effect": "stay", "sets_path": "buy"}
        )
        checkpoint(d, "demonstration-complete")["paths"] = ["buy"]
        stuck = copy.deepcopy(checkpoint(d, "demonstration-complete"))
        stuck.update(key="demonstration-review", paths=["build", "partner"])
        stuck["outcomes"] = [
            {"key": "hold", "label": "Hold", "effect": "hold"},
            {"key": "again", "label": "Again", "effect": "stay"},
        ]
        phase(d, "demonstration")["checkpoints"].append(stuck)

    assert issues_for(mutate) == []


def test_unreachable_phase_through_paths():
    def mutate(d):
        _paths(d)
        drop_outcome(d, "exploration-decision", "go")
        decision = checkpoint(d, "evaluation-decision")
        decision["paths"] = ["buy", "partner"]
        drop_outcome(d, "evaluation-decision", "go")
        built = _second_phase_end(d, "built-decision", ["build"])
        built["outcomes"] = [o for o in built["outcomes"] if o["key"] != "go"]

    issue = find(issues_for(mutate), "phase_unreachable")
    assert issue.path == "phases.4"


def test_unknown_path_filter_never_applies_in_flow():
    def mutate(d):
        _paths(d)
        checkpoint(d, "evaluation-decision")["paths"] = ["rent"]

    issues = issues_for(mutate)
    assert ("unknown_reference", "phases.3.checkpoints.0.paths.0") in {
        (i.code, i.path) for i in issues
    }
    assert ("phase_without_checkpoint", "phases.3.checkpoints") in {
        (i.code, i.path) for i in issues
    }


def test_filled_by_with_unknown_track_is_an_unknown_reference():
    def mutate(d):
        d["tracks"] = [{"key": "fast", "label": "Fast"}]
        d["roles"][0]["filled_by"] = {"fast": "Lead", "slow": "Other"}

    issues = [i for i in issues_for(mutate) if i.code == "unknown_reference"]
    assert [(i.code, i.path) for i in issues] == [("unknown_reference", "roles.0.filled_by.slow")]


def _long(n):
    return "x" * n


@pytest.mark.parametrize(
    ("setter", "path", "target"),
    [
        (
            lambda d, n: phase(d, "ideation").update(description=_long(n)),
            "phases.0.description",
            240,
        ),
        (
            lambda d, n: phase(d, "ideation")["steps"][0].update(description=_long(n)),
            "phases.0.steps.0.description",
            140,
        ),
        (
            lambda d, n: checkpoint(d, "ideation-decision").update(description=_long(n)),
            "phases.0.checkpoints.0.description",
            140,
        ),
        (lambda d, n: d["roles"][0].update(description=_long(n)), "roles.0.description", 140),
        (lambda d, n: d["fields"][0].update(help=_long(n)), "fields.0.help", 90),
    ],
)
def test_text_long_thresholds(setter, path, target):
    at_target = issues_for(lambda d: setter(d, target))
    assert [i for i in at_target if i.code == "text_long"] == []
    over = issues_for(lambda d: setter(d, target + 1))
    assert [(i.severity, i.code, i.path) for i in over] == [("warning", "text_long", path)]
    assert not has_errors(over)
