/**
 * Generated wording about a method: the single source of the sentences the
 * process pages, the Guide and the project page use to explain a method.
 *
 * Every function is pure and reads only the definition (or the project's
 * checkpoint view), so the text stays true whenever the method is edited.
 * Labels are always used, never keys, and `editor_note` is never read.
 */
import type { ChipTone } from "./Chip";
import type { AuthorityState } from "./decisionTypes";
import { pathIndex } from "./methodLayout";
import type {
  CheckpointRule,
  MethodCheckpoint,
  MethodDefinition,
  MethodOutcome,
  MethodPhase,
  MethodQuestionnaire,
  MethodStep,
  OutcomeEffect,
  VersionSummary,
} from "./methodTypes";
import { describeOutcomeEffect } from "./outcomeText";
import { pluralise, type CheckpointView } from "./projectTypes";
import { TEAM_PARTY, checkpointParties, decisionRows } from "./WhoDecides";

export const DEFAULT_WAIT_DAYS = 5;

export const EFFECT_ICONS: Record<OutcomeEffect, string> = {
  advance: "→",
  hold: "⏸",
  return: "↩",
  stop: "■",
  complete: "✓",
  stay: "•",
};

export const EFFECT_TONES: Record<OutcomeEffect, ChipTone> = {
  advance: "success",
  complete: "success",
  hold: "warning",
  return: "warning",
  stop: "danger",
  stay: "neutral",
};

export const RULE_TITLES: Record<CheckpointRule, string> = {
  authority_decides: "A decision-maker decides",
  team_records: "Your team checks this itself",
  auto_if_safe: "Self-assessment",
  objection_window: "Objection window",
};

export const STOPPING_IS_NORMAL =
  "Stopping early is a normal result, not a failure. The reasons and lessons stay on the project, so others can learn from them, and the time and money go to the ideas that deserve it.";

const NUMBER_WORDS = [
  "no",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];

/**
 * A count with its noun, with the number in words up to ten.
 *
 * @param count - The number.
 * @param noun - Singular noun.
 * @param plural - Plural form; defaults to the noun with an s.
 */
export function countInWords(
  count: number,
  noun: string,
  plural = `${noun}s`,
): string {
  const word = NUMBER_WORDS[count] ?? String(count);
  return `${word} ${count === 1 ? noun : plural}`;
}

/**
 * Join names for a sentence: "A", "A and B", "A, B and C".
 *
 * @param names - The names to join.
 * @param word - The word before the last name.
 */
export function joinNames(names: string[], word = "and"): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} ${word} ${names[names.length - 1]}`;
}

/**
 * A party label as it reads inside a sentence.
 *
 * "Decision board" becomes "the decision board" and "Your team" becomes
 * "your team"; labels that look like names or abbreviations keep their
 * capitals.
 *
 * @param label - The label as the method names it.
 */
export function partyPhrase(label: string): string {
  if (/^(your|the)\s/i.test(label)) {
    return label.charAt(0).toLowerCase() + label.slice(1);
  }
  const first = label.split(/\s+/)[0] ?? "";
  const plainWord = /^[A-Z][a-z]+$/.test(first);
  const body = plainWord
    ? label.charAt(0).toLowerCase() + label.slice(1)
    : label;
  return `the ${body}`;
}

/**
 * Name the party that decides at a project's checkpoint, never the generic
 * word.
 *
 * @param checkpoint - The checkpoint with its deciders and authorities.
 * @returns Bound team names, role holder names or the authority label,
 *   joined; "the decision-maker" when nothing is known.
 */
export function deciderNames(
  checkpoint: Pick<CheckpointView, "deciders" | "authorities">,
): string {
  const named = (checkpoint.deciders ?? []).map((a: AuthorityState) => {
    if (a.kind === "team" && a.team) return a.team.name;
    if (a.kind === "role" && a.role_holders.length > 0) {
      return a.role_holders.map((h) => h.name).join(", ");
    }
    return a.label;
  });
  const names =
    named.length > 0 ? named : checkpoint.authorities.map((a) => a.label);
  return names.length > 0 ? names.join(", ") : "the decision-maker";
}

/**
 * Plain-language sentence describing how a project's checkpoint works.
 *
 * @param checkpoint - The checkpoint to describe.
 */
export function ruleSentence(checkpoint: CheckpointView): string {
  const who = deciderNames(checkpoint);
  switch (checkpoint.rule) {
    case "authority_decides":
      return `Your team submits this checkpoint and ${who} decides.`;
    case "team_records":
      return "Your team checks this itself and records the result.";
    case "auto_if_safe":
      return "It passes by itself when the self-assessment needs no review. Otherwise it goes to review.";
    case "objection_window": {
      const days = checkpoint.wait_days ?? DEFAULT_WAIT_DAYS;
      return `Your team submits it and ${who} has an objection window of ${pluralise(days, "working day")}. If nobody objects in that time, it passes.`;
    }
  }
}

/**
 * The labels of who decides a checkpoint of the method, joined.
 *
 * @param definition - The method definition.
 * @param checkpoint - The checkpoint.
 * @returns For example "Business owner" or "Architecture team and Security team".
 */
export function whoDecidesLabel(
  definition: MethodDefinition,
  checkpoint: MethodCheckpoint,
): string {
  return joinNames(
    checkpointParties(definition, checkpoint).map((p) => p.label),
  );
}

/**
 * Who decides a checkpoint of the method, as it reads inside a sentence.
 *
 * @param definition - The method definition.
 * @param checkpoint - The checkpoint.
 * @returns For example "the business owner" or "your team".
 */
export function whoDecides(
  definition: MethodDefinition,
  checkpoint: MethodCheckpoint,
): string {
  return joinNames(
    checkpointParties(definition, checkpoint).map((p) => partyPhrase(p.label)),
  );
}

/** The questionnaires a checkpoint asks, in definition order. */
export function checkpointQuestionnaires(
  definition: MethodDefinition,
  checkpoint: MethodCheckpoint,
): MethodQuestionnaire[] {
  const wanted = new Set(checkpoint.form?.questionnaires ?? []);
  return (definition.questionnaires ?? []).filter((q) => wanted.has(q.key));
}

function authorityLabel(definition: MethodDefinition, key: string): string {
  const authority = (definition.authorities ?? []).find((a) => a.key === key);
  if (authority) return authority.label;
  return (definition.roles ?? []).find((r) => r.key === key)?.label ?? "";
}

/**
 * The parties that review answers of a self-assessment that need review.
 *
 * @param definition - The method definition.
 * @param questionnaire - The self-assessment.
 * @returns Their labels, in the order they first appear.
 */
export function questionnaireReviewers(
  definition: MethodDefinition,
  questionnaire: MethodQuestionnaire,
): string[] {
  const keys = [
    questionnaire.authority,
    ...(questionnaire.questions ?? []).map((q) => q.authority),
  ].filter((k): k is string => Boolean(k));
  const labels = [...new Set(keys)]
    .map((key) => authorityLabel(definition, key))
    .filter(Boolean);
  return [...new Set(labels)];
}

/**
 * One line about a self-assessment: its questions and who reviews it.
 *
 * @param definition - The method definition.
 * @param questionnaire - The self-assessment.
 * @returns For example "6 questions. Answers that need review go to the
 *   architecture team and the security team."
 */
export function questionnaireSummary(
  definition: MethodDefinition,
  questionnaire: MethodQuestionnaire,
): string {
  const count = (questionnaire.questions ?? []).length;
  const reviewers = questionnaireReviewers(definition, questionnaire);
  const questions = `${pluralise(count, "question")}.`;
  if (reviewers.length === 0) return questions;
  return `${questions} Answers that need review go to ${joinNames(reviewers.map(partyPhrase))}.`;
}

function verb(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural;
}

function selfAssessmentSentence(
  definition: MethodDefinition,
  checkpoint: MethodCheckpoint,
): string {
  const questionnaire = checkpointQuestionnaires(definition, checkpoint)[0];
  const parties = checkpointParties(definition, checkpoint).filter(
    (p) => p.key !== TEAM_PARTY.key,
  );
  const reviewers = joinNames(parties.map((p) => partyPhrase(p.label)));
  const days = questionnaire?.wait_days ?? DEFAULT_WAIT_DAYS;
  const safe =
    questionnaire?.on_safe === "notify_wait"
      ? `Your team fills in a self-assessment. When no answer needs review, it passes after an objection window of ${pluralise(days, "working day")} unless someone objects.`
      : "Your team fills in a self-assessment. When no answer needs review, it passes by itself.";
  if (!reviewers) return `${safe} Otherwise it goes to review.`;
  const flagged =
    questionnaire?.on_flagged === "objection_window"
      ? `Otherwise ${reviewers} ${verb(parties.length, "has", "have")} an objection window of ${pluralise(days, "working day")}.`
      : `Otherwise the answers go to ${reviewers}, who ${verb(parties.length, "decides", "decide")}.`;
  return `${safe} ${flagged}`;
}

/**
 * Plain-language sentence describing how a checkpoint of the method works.
 *
 * @param definition - The method definition, for party labels and the
 *   self-assessment.
 * @param checkpoint - The checkpoint to describe.
 */
export function checkpointRuleSentence(
  definition: MethodDefinition,
  checkpoint: MethodCheckpoint,
): string {
  const count = checkpointParties(definition, checkpoint).length;
  const who = whoDecides(definition, checkpoint);
  switch (checkpoint.rule) {
    case "authority_decides":
      return `Your team submits this checkpoint and ${who} ${verb(count, "decides", "decide")}.`;
    case "team_records":
      return "Your team checks this itself and records the result.";
    case "auto_if_safe":
      return selfAssessmentSentence(definition, checkpoint);
    case "objection_window": {
      const days = checkpoint.wait_days ?? DEFAULT_WAIT_DAYS;
      return `Your team submits it and ${who} ${verb(count, "has", "have")} an objection window of ${pluralise(days, "working day")}. If nobody objects in that time, it passes.`;
    }
  }
}

/**
 * The length of a checkpoint's objection window, when it has one.
 *
 * @param definition - The method definition, for the self-assessment.
 * @param checkpoint - The checkpoint.
 * @returns For example "5 working days", or null.
 */
export function objectionWindowText(
  definition: MethodDefinition,
  checkpoint: MethodCheckpoint,
): string | null {
  if (checkpoint.rule === "objection_window") {
    return pluralise(checkpoint.wait_days ?? DEFAULT_WAIT_DAYS, "working day");
  }
  if (checkpoint.rule === "auto_if_safe") {
    const questionnaire = checkpointQuestionnaires(definition, checkpoint)[0];
    const waits =
      questionnaire?.on_safe === "notify_wait" ||
      questionnaire?.on_flagged === "objection_window";
    if (waits) {
      return pluralise(
        questionnaire?.wait_days ?? DEFAULT_WAIT_DAYS,
        "working day",
      );
    }
  }
  return null;
}

/** Whether a checkpoint closes its phase rather than sitting between steps. */
export function isPhaseEnd(checkpoint: MethodCheckpoint): boolean {
  return (
    checkpoint.position === undefined || checkpoint.position === "phase_end"
  );
}

/**
 * Where a checkpoint sits in its phase.
 *
 * @param phase - The phase that holds the checkpoint.
 * @param checkpoint - The checkpoint.
 * @returns "Ends the phase" or "After “<step>”".
 */
export function checkpointPlacement(
  phase: MethodPhase,
  checkpoint: MethodCheckpoint,
): string {
  if (isPhaseEnd(checkpoint)) return "Ends the phase";
  const position = checkpoint.position as { after_step: string };
  const step = (phase.steps ?? []).find((s) => s.key === position.after_step);
  return step ? `After “${step.label}”` : "Along the way";
}

/**
 * What an outcome of a checkpoint does to a project, in words.
 *
 * @param definition - The method definition.
 * @param phase - The phase that holds the checkpoint.
 * @param checkpoint - The checkpoint.
 * @param outcome - The outcome.
 * @returns For example "Moves to Exploration" or "Stops the project".
 */
export function outcomeSentence(
  definition: MethodDefinition,
  phase: MethodPhase,
  checkpoint: MethodCheckpoint,
  outcome: MethodOutcome,
): string {
  const index = definition.phases.findIndex((p) => p.key === phase.key);
  const next = index >= 0 ? definition.phases[index + 1] : undefined;
  const text = describeOutcomeEffect(
    {
      key: outcome.key,
      label: outcome.label,
      effect: outcome.effect,
      target_phase: outcome.target_phase ?? null,
      end_state: outcome.end_state ?? null,
      requires_rationale: outcome.requires_rationale ?? false,
      allows_conditions: outcome.allows_conditions ?? false,
      sets_path: outcome.sets_path ?? null,
    },
    {
      atPhaseEnd: isPhaseEnd(checkpoint),
      nextPhaseLabel: next?.label ?? null,
      phaseLabelOf: (key) =>
        definition.phases.find((p) => p.key === key)?.label ?? "",
      definition,
    },
  );
  const extras: string[] = [];
  if (outcome.requires_rationale) extras.push("a reason is asked");
  if (outcome.allows_conditions) extras.push("conditions can be set");
  return extras.length > 0 ? `${text}; ${joinNames(extras)}` : text;
}

/** The checkpoint that closes a phase for every track, or the first one. */
export function closingCheckpoint(phase: MethodPhase): MethodCheckpoint | null {
  const closing = (phase.checkpoints ?? []).filter(isPhaseEnd);
  return (
    closing.find((c) => !c.tracks || c.tracks.length === 0) ??
    closing[0] ??
    null
  );
}

/**
 * How a checkpoint is decided, in a short clause after its name.
 *
 * @param definition - The method definition.
 * @param checkpoint - The checkpoint.
 */
export function decidedByClause(
  definition: MethodDefinition,
  checkpoint: MethodCheckpoint,
): string {
  const who = whoDecides(definition, checkpoint);
  switch (checkpoint.rule) {
    case "team_records":
      return "which your team checks itself";
    case "auto_if_safe":
      return "a self-assessment";
    case "objection_window":
      return `which passes unless ${who} ${verb(checkpointParties(definition, checkpoint).length, "objects", "object")}`;
    default:
      return `decided by ${who}`;
  }
}

/**
 * One or two sentences that summarise a phase.
 *
 * @param definition - The method definition.
 * @param phase - The phase.
 * @returns For example "4 steps and 1 checkpoint. It ends with the
 *   checkpoint “Ideation decision”, decided by the business owner."
 */
export function phaseSummary(
  definition: MethodDefinition,
  phase: MethodPhase,
): string {
  const steps = (phase.steps ?? []).length;
  const checkpoints = (phase.checkpoints ?? []).length;
  const counts = `${pluralise(steps, "step")} and ${pluralise(checkpoints, "checkpoint")}.`;
  const closing = closingCheckpoint(phase);
  if (!closing) return counts;
  return `${counts} It ends with the checkpoint “${closing.label}”, ${decidedByClause(definition, closing)}.`;
}

/**
 * Restrictions of a step or checkpoint to tracks or routes, as chip labels.
 *
 * @param definition - The method definition, for labels.
 * @param element - The step or checkpoint.
 * @returns For example ["Route: Build"]; empty when it applies everywhere.
 */
export function restrictionLabels(
  definition: MethodDefinition,
  element: Pick<MethodStep, "tracks" | "paths">,
): string[] {
  const labels: string[] = [];
  const tracks = definition.tracks ?? [];
  for (const key of element.tracks ?? []) {
    const track = tracks.find((t) => t.key === key);
    if (track) labels.push(`Track: ${track.label}`);
  }
  const paths = pathIndex(definition);
  for (const key of element.paths ?? []) {
    const path = paths.get(key);
    if (path) labels.push(`Route: ${path.label}`);
  }
  return labels;
}

/**
 * The checkpoints whose outcomes choose a route of a group.
 *
 * @param definition - The method definition.
 * @param groupKey - The route group.
 * @returns The checkpoint labels, in phase order, without repeats.
 */
export function routeChosenAt(
  definition: MethodDefinition,
  groupKey: string,
): string[] {
  const group = (definition.path_groups ?? []).find((g) => g.key === groupKey);
  const keys = new Set(group?.paths.map((p) => p.key) ?? []);
  const labels: string[] = [];
  for (const phase of definition.phases) {
    for (const checkpoint of phase.checkpoints ?? []) {
      const sets = (checkpoint.outcomes ?? []).some(
        (o) => o.sets_path && keys.has(o.sets_path),
      );
      if (sets && !labels.includes(checkpoint.label)) {
        labels.push(checkpoint.label);
      }
    }
  }
  return labels;
}

/**
 * The steps that belong only to one route or track.
 *
 * @param definition - The method definition.
 * @param kind - Whether `key` is a route or a track.
 * @param key - The route or track.
 */
export function stepsOnlyFor(
  definition: MethodDefinition,
  kind: "path" | "track",
  key: string,
): string[] {
  const list = (s: MethodStep) => (kind === "path" ? s.paths : s.tracks) ?? [];
  return definition.phases
    .flatMap((p) => p.steps ?? [])
    .filter((s) => list(s).includes(key))
    .map((s) => s.label);
}

/**
 * What a team hands in at a checkpoint: deliverables and fields, by label.
 *
 * @param definition - The method definition.
 * @param checkpoint - The checkpoint.
 */
export function submittedItems(
  definition: MethodDefinition,
  checkpoint: MethodCheckpoint,
): string[] {
  const deliverables = new Map<string, string>();
  for (const phase of definition.phases) {
    for (const step of phase.steps ?? []) {
      for (const d of step.deliverables ?? []) deliverables.set(d.key, d.label);
    }
  }
  const fields = new Map(
    (definition.fields ?? []).map((f) => [f.key, f.label] as const),
  );
  const labels = [
    ...(checkpoint.form?.deliverables ?? []).map((k) => deliverables.get(k)),
    ...(checkpoint.form?.fields ?? []).map((k) => fields.get(k)),
  ].filter((l): l is string => Boolean(l));
  return [...new Set(labels)];
}

/**
 * What else a checkpoint can do besides letting a project go on or end it.
 *
 * @param definition - The method definition.
 * @returns A sentence about holds and returns, or null when no checkpoint
 *   can do either.
 */
export function otherOutcomesSentence(
  definition: MethodDefinition,
): string | null {
  const effects = new Set(
    definition.phases.flatMap((p) =>
      (p.checkpoints ?? []).flatMap((c) =>
        (c.outcomes ?? []).map((o) => o.effect),
      ),
    ),
  );
  const parts: string[] = [];
  if (effects.has("hold")) parts.push("put a project on hold for a while");
  if (effects.has("return")) {
    parts.push(
      `send ${parts.length > 0 ? "it" : "a project"} back to an earlier phase to improve the work`,
    );
  }
  if (parts.length === 0) return null;
  return `A checkpoint can also ${joinNames(parts, "or")}.`;
}

/**
 * A generated three-sentence introduction for a method without an overview.
 *
 * @param definition - The method definition.
 * @returns The sentences: the phases, what happens in them, how it ends.
 */
export function methodIntroductionSentences(
  definition: MethodDefinition,
): string[] {
  const phases = definition.phases.map((p) => p.label);
  const first =
    phases.length > 0
      ? `This process has ${countInWords(phases.length, "phase")}: ${joinNames(phases)}.`
      : "This process has no phases yet.";
  const second =
    "In each phase your team works through a few steps, and checkpoints are the moments where someone looks at the work and decides what happens next.";
  const ends = (definition.end_states ?? []).map((e) => e.label);
  const third =
    ends.length > 0
      ? `A project ends as ${joinNames(ends, "or")}, and stopping early is a normal result.`
      : "A project can stop at a checkpoint, and stopping early is a normal result.";
  return [first, second, third];
}

/**
 * The generated introduction as one paragraph.
 *
 * @param definition - The method definition.
 */
export function methodIntroduction(definition: MethodDefinition): string {
  return methodIntroductionSentences(definition).join(" ");
}

/**
 * A short explanation of the "who decides" swimlane for this method.
 *
 * @param definition - The method definition.
 */
export function whoDecidesIntro(definition: MethodDefinition): string {
  const deciders = decisionRows(definition)
    .map((row) => row.party)
    .filter((party) => party.key !== TEAM_PARTY.key)
    .map((party) => party.label);
  const teamChecks = definition.phases
    .flatMap((p) => p.checkpoints ?? [])
    .filter((c) => c.rule === "team_records").length;
  const parts = [
    "Each row is a party that decides somewhere in the process and each column is a phase. A diamond marks a checkpoint; its shape shows how it is decided.",
  ];
  if (deciders.length > 0) {
    parts.push(
      `Decisions are taken by ${joinNames(deciders.map(partyPhrase))}.`,
    );
  }
  if (teamChecks > 0) {
    parts.push(
      teamChecks === 1
        ? "At one checkpoint your team checks the work itself."
        : `At ${countInWords(teamChecks, "checkpoint")} your team checks the work itself.`,
    );
  }
  return parts.join(" ");
}

/**
 * A date as "3 Dec 2026".
 *
 * @param value - An ISO date or date-time.
 */
export function formatDay(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * The sentence that says which published version a page describes.
 *
 * @param version - The published version.
 * @returns For example "This page describes version 3, published 3 Dec 2026."
 */
export function versionSentence(
  version: Pick<VersionSummary, "version" | "label" | "published_at">,
): string {
  const label = version.label?.trim() ? ` (${version.label.trim()})` : "";
  const date = formatDay(version.published_at);
  const published = date ? `, published ${date}` : "";
  return `This page describes version ${version.version}${label}${published}.`;
}
