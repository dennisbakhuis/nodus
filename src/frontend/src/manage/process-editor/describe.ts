/** Words for the outline: what a checkpoint or outcome does. */

import type {
  CheckpointRule,
  MethodCheckpoint,
  MethodDefinition,
  OutcomeEffect,
} from "../../funnel/methodTypes";

export const EFFECT_EXPLAIN: Record<OutcomeEffect, string> = {
  advance:
    "Moves the project on: to the next phase at a phase end, to the next step after a step.",
  hold: "Puts the project on hold until someone resumes it.",
  return: "Sends the project back to an earlier phase that you pick.",
  stop: "Ends the project in a stopped end state.",
  complete: "Ends the project in a completed end state.",
  stay: "Nothing changes, for example for revise and resubmit.",
};

export const EFFECT_NAMES: Record<OutcomeEffect, string> = {
  advance: "Advance",
  hold: "Hold",
  return: "Return to an earlier phase",
  stop: "Stop",
  complete: "Complete",
  stay: "Stay",
};

export const RULE_EXPLAIN: Record<CheckpointRule, string> = {
  authority_decides: "The authorities below choose an outcome.",
  team_records: "The team fills in the form and records the result itself.",
  auto_if_safe:
    "Passes by itself when every answer of the self-assessments is safe; otherwise the reviewing authorities decide.",
  objection_window:
    "Passes unless an authority objects within the number of working days below.",
};

export const RULE_NAMES: Record<CheckpointRule, string> = {
  authority_decides: "An authority decides",
  team_records: "The team records the result",
  auto_if_safe: "Passes by itself if all answers are safe",
  objection_window: "Passes unless someone objects in time",
};

/** Checkpoint numbers in method order, starting at 1. */
export function checkpointNumbers(def: MethodDefinition): Map<string, number> {
  const numbers = new Map<string, number>();
  let n = 0;
  for (const phase of def.phases) {
    for (const cp of phase.checkpoints ?? []) {
      n += 1;
      numbers.set(cp.key, n);
    }
  }
  return numbers;
}

function phaseLabel(def: MethodDefinition, key?: string | null): string {
  return def.phases.find((p) => p.key === key)?.label ?? "an earlier phase";
}

/** The outcomes of a checkpoint as one line of text. */
export function outcomeSummary(
  def: MethodDefinition,
  cp: MethodCheckpoint,
): string {
  const outcomes = cp.outcomes ?? [];
  if (outcomes.length === 0) return "No outcomes yet";
  return outcomes
    .map((o) =>
      o.effect === "return"
        ? `${o.label} (back to ${phaseLabel(def, o.target_phase)})`
        : o.label,
    )
    .join(", ");
}

/** Where a checkpoint is used: the self-assessments it asks, in words. */
export function assessmentLine(
  def: MethodDefinition,
  cp: MethodCheckpoint,
): string | null {
  const keys = cp.form?.questionnaires ?? [];
  if (keys.length === 0) return null;
  const names = keys.map(
    (k) => def.questionnaires?.find((q) => q.key === k)?.label ?? k,
  );
  const reviewers = new Set<string>();
  for (const k of keys) {
    const q = def.questionnaires?.find((x) => x.key === k);
    if (q?.authority) reviewers.add(q.authority);
    for (const question of q?.questions ?? []) {
      if (question.authority) reviewers.add(question.authority);
    }
  }
  const labels = [...reviewers].map(
    (k) => def.authorities?.find((a) => a.key === k)?.label ?? k,
  );
  return `${names.join(", ")}: passes by itself, otherwise ${labels.length > 0 ? labels.join(", ") : "nobody is named to review"}`;
}

export function authorityLabel(def: MethodDefinition, key: string): string {
  return def.authorities?.find((a) => a.key === key)?.label ?? key;
}

/** Everything that uses a questionnaire, in words. */
export function questionnaireUses(
  def: MethodDefinition,
  key: string,
): string[] {
  const uses: string[] = [];
  for (const phase of def.phases) {
    for (const cp of phase.checkpoints ?? []) {
      if (cp.form?.questionnaires?.includes(key)) {
        uses.push(`${cp.label} (${phase.label})`);
      }
    }
  }
  return uses;
}

/** Where a path is set and where it is used as a filter. */
export function pathUses(
  def: MethodDefinition,
  pathKey: string,
): { setBy: string[]; usedBy: string[] } {
  const setBy: string[] = [];
  const usedBy: string[] = [];
  for (const phase of def.phases) {
    for (const step of phase.steps ?? []) {
      if (step.paths?.includes(pathKey)) usedBy.push(`step ${step.label}`);
    }
    for (const cp of phase.checkpoints ?? []) {
      if (cp.paths?.includes(pathKey)) usedBy.push(`checkpoint ${cp.label}`);
      for (const o of cp.outcomes ?? []) {
        if (o.sets_path === pathKey) setBy.push(`${cp.label}: ${o.label}`);
      }
    }
  }
  return { setBy, usedBy };
}
