import type { CheckpointRule } from "./methodTypes";
import { formatDate } from "./ProjectCommonSection";
import {
  pluralise,
  type CheckpointBrief,
  type CheckpointRef,
  type ProjectListItem,
  type ReadinessItem,
} from "./projectTypes";

export type NextStepKind =
  | "waiting"
  | "next"
  | "hold"
  | "stopped"
  | "completed"
  | "planned";

export type NextStep = {
  kind: NextStepKind;
  text: string;
  clock: string | null;
  checkpointLabel: string | null;
  rule: CheckpointRule | null;
};

const DECISION_MAKER = "the decision-maker";

/**
 * Join names for a sentence: "A", "A and B", "A, B and C".
 *
 * @param names - The names to join.
 */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Name whoever decides, or the generic decision-maker when nobody is named.
 *
 * @param names - The display names of the deciding parties.
 */
export function deciderText(names: string[]): string {
  return names.length > 0 ? joinNames(names) : DECISION_MAKER;
}

/**
 * Whether an outcome effect moves the project on (to the next phase, or completes it).
 *
 * @param effect - The outcome effect.
 */
export function isForward(effect: string | null | undefined): boolean {
  return effect === "advance" || effect === "complete";
}

/**
 * The required earlier checkpoints a phase-end checkpoint waits for.
 *
 * @param checkpoint - The checkpoint view, with its optional blockers.
 */
export function blockersOf(checkpoint: {
  blocked_by?: CheckpointRef[];
}): CheckpointRef[] {
  return checkpoint.blocked_by ?? [];
}

/**
 * The plain line on a blocked phase-end checkpoint: "Waits for: A and B".
 *
 * @param blockers - The checkpoints that have not passed.
 */
export function waitsForText(blockers: CheckpointRef[]): string {
  return `Waits for: ${joinNames(blockers.map((b) => b.label))}`;
}

/**
 * Why the outcomes that move the project on cannot be chosen yet.
 *
 * @param blockers - The checkpoints that have not passed.
 */
export function forwardBlockedText(blockers: CheckpointRef[]): string {
  const names = joinNames(blockers.map((b) => b.label));
  const verb = blockers.length > 1 ? "have" : "has";
  return `${waitsForText(blockers)}. Outcomes that move the project on are available once ${names} ${verb} passed; you can still hold or stop.`;
}

/**
 * Say how long an objection window still runs.
 *
 * @param days - Working days left; negative once the window has ended.
 */
export function windowText(days: number): string {
  if (days < 0) return "The objection window has ended.";
  if (days === 0) return "Today is the last day of the objection window.";
  return `${pluralise(days, "working day")} left in the objection window.`;
}

/**
 * The sentence for a submission that waits for its deciders.
 *
 * @param label - The checkpoint label.
 * @param mode - "window" for an objection window, otherwise a decision.
 * @param who - Names of the parties still to act.
 * @param dueAt - When an objection window ends, if known.
 */
export function waitingText(
  label: string,
  mode: "window" | "decide",
  who: string[],
  dueAt: string | null = null,
): string {
  const names = deciderText(who);
  if (mode === "window") {
    return dueAt
      ? `${label} passes on ${formatDate(dueAt)} unless ${names} ${who.length > 1 ? "object" : "objects"}.`
      : `${label} is in its objection window with ${names}.`;
  }
  return `Waiting for ${names} to decide on ${label}.`;
}

/**
 * What the team does after its open steps, in a few words.
 *
 * @param next - The next checkpoint.
 */
function thenText(next: CheckpointBrief): string {
  if (next.has_assessment) {
    return `fill in the self-assessment for ${next.label}`;
  }
  if (next.rule === "team_records") {
    return `record the result of ${next.label}`;
  }
  if (next.rule === "authority_decides") {
    return `submit ${next.label} to ${deciderText(next.deciders)}`;
  }
  if (next.rule === "objection_window") {
    return `submit ${next.label} for review by ${deciderText(next.deciders)}`;
  }
  return `go to ${next.label}`;
}

/**
 * The sentence for steps still to do before the next checkpoint.
 *
 * @param open - Number of steps not done.
 * @param next - The next checkpoint, if any.
 * @param following - Label of the next phase, when there is no checkpoint.
 * @param audience - "team" speaks to the team, "other" about it.
 */
export function stepsText(
  open: number,
  next: CheckpointBrief | null,
  following: string | null,
  audience: "team" | "other",
): string {
  const count = pluralise(open, "step");
  if (audience === "other") {
    return `The project team has ${count} still to do${next ? ` before ${next.label}` : ""}.`;
  }
  const then = next
    ? thenText(next)
    : following
      ? `move the project to ${following}`
      : null;
  return then
    ? `Your team: finish ${count}, then ${then}.`
    : `Your team: finish ${count}.`;
}

/**
 * The sentence for a checkpoint the team can now work on.
 *
 * @param next - The checkpoint.
 * @param audience - "team" speaks to the team, "other" about it.
 * @param notPassed - True when an earlier attempt did not pass.
 */
export function readyText(
  next: CheckpointBrief,
  audience: "team" | "other",
  notPassed = false,
): string {
  const label = next.label;
  const who = deciderText(next.deciders);
  if (next.has_assessment) {
    if (audience === "other") {
      return `The project team fills in the self-assessment for ${label}.`;
    }
    return notPassed
      ? `${label} did not pass. Revise your answers and submit again.`
      : `Fill in the self-assessment for ${label}.`;
  }
  if (next.rule === "team_records") {
    return audience === "team"
      ? `Your team checks this itself: record the result of ${label}.`
      : `The project team records the result of ${label}.`;
  }
  if (next.rule === "authority_decides") {
    if (audience === "other") {
      return `The project team submits ${label} to ${who} next.`;
    }
    return notPassed
      ? `${label} did not pass. Deal with the points raised and submit it to ${who} again.`
      : `Ready to submit ${label} to ${who}.`;
  }
  if (next.rule === "objection_window") {
    if (audience === "other") {
      return `The project team submits ${label} for review by ${who} next.`;
    }
    return notPassed
      ? `${label} did not pass. Deal with the points raised and submit it for review by ${who} again.`
      : `Ready to submit ${label} for review by ${who}, who can object within the waiting period.`;
  }
  return audience === "team"
    ? `Next: ${label}.`
    : `The project team works towards ${label}.`;
}

/**
 * The sentence for a project that is on hold.
 *
 * @param reason - Why it was put on hold, if recorded.
 */
export function holdText(reason: string | null | undefined): string {
  return reason ? `On hold: ${reason}` : "This project is on hold.";
}

/**
 * The sentence for a project that has ended.
 *
 * @param status - "stopped" or "completed".
 * @param endState - Label of the end state, if any.
 * @param reason - The recorded stop reason, if any.
 */
export function endedText(
  status: "stopped" | "completed",
  endState: string | null | undefined,
  reason: string | null | undefined = null,
): string {
  if (status === "completed") {
    return endState
      ? `This project is completed: ${endState}.`
      : "This project is completed.";
  }
  const why = reason ?? endState;
  return why ? `This project was stopped: ${why}` : "This project was stopped.";
}

/**
 * Say in words what a project is waiting for, from the list row alone.
 *
 * The sentences are the ones the project page uses for a reader who cannot
 * act, so a project reads the same on every screen.
 *
 * @param item - The project list row, with its next-step facts.
 */
export function nextStep(item: ProjectListItem): NextStep {
  const attempt = item.open_attempt;
  if (attempt) {
    const mode = attempt.rule === "objection_window" ? "window" : "decide";
    const known = item.next_step.checkpoint;
    const who =
      attempt.awaiting && attempt.awaiting.length > 0
        ? attempt.awaiting
        : known?.key === attempt.checkpoint_key
          ? known.deciders
          : [];
    const days = attempt.working_days_left;
    return {
      kind: "waiting",
      text: waitingText(
        attempt.checkpoint_label,
        mode,
        who,
        mode === "window" ? (attempt.due_at ?? null) : null,
      ),
      clock:
        mode === "window"
          ? attempt.paused
            ? "The objection window is paused until the questions are answered."
            : days === null || days === undefined
              ? null
              : windowText(days)
          : null,
      checkpointLabel: attempt.checkpoint_label,
      rule: attempt.rule ?? null,
    };
  }
  if (item.status === "on_hold") {
    return {
      kind: "hold",
      text: holdText(item.status_reason),
      clock: null,
      checkpointLabel: null,
      rule: null,
    };
  }
  if (item.status === "stopped" || item.status === "completed") {
    return {
      kind: item.status,
      text: endedText(item.status, item.end_state_label),
      clock: null,
      checkpointLabel: null,
      rule: null,
    };
  }
  if (item.status === "planned") {
    return {
      kind: "planned",
      text: "Not started yet",
      clock: null,
      checkpointLabel: null,
      rule: null,
    };
  }
  const facts = item.next_step;
  const next = facts.checkpoint;
  const open = facts.steps_open_before_checkpoint;
  const base = { kind: "next" as const, clock: null };
  if (open > 0) {
    return {
      ...base,
      text: stepsText(open, next, null, "other"),
      checkpointLabel: next?.label ?? null,
      rule: next?.rule ?? null,
    };
  }
  if (next) {
    return {
      ...base,
      text: readyText(next, "other"),
      checkpointLabel: next.label,
      rule: next.rule,
    };
  }
  return {
    ...base,
    text: "This phase has no checkpoint left.",
    checkpointLabel: null,
    rule: null,
  };
}

/** Element id of a step on the project page. */
export function stepElementId(stepKey: string): string {
  return `step-${stepKey}`;
}

/** Element id of a field on the project page. */
export function fieldElementId(fieldKey: string): string {
  return `field-${fieldKey}`;
}

/** Element id of a checkpoint on the project page. */
export function checkpointElementId(checkpointKey: string): string {
  return `checkpoint-${checkpointKey}`;
}

/**
 * Where a missing item lives on the project page: its step, else its field,
 * else the phase. A document of a step in another phase has its slot under
 * the checkpoint that rests on it, with the same id.
 *
 * @param item - The readiness item.
 */
export function readinessTarget(item: ReadinessItem): string {
  if (item.kind === "field" && item.field_key) {
    return fieldElementId(item.field_key);
  }
  if (item.kind === "deliverable" && item.step_key) {
    return `deliverable-${item.step_key}-${item.key}`;
  }
  if (item.step_key) return stepElementId(item.step_key);
  if (item.field_key) return fieldElementId(item.field_key);
  return "project-phase";
}

/**
 * The sentence for a checkpoint whose decision rests on missing items.
 *
 * @param missing - How many items are missing.
 * @param total - How many items count.
 * @param who - Who decides, already as words ("Business owner (Ada)", "your team").
 * @param plural - Whether `who` names more than one party.
 */
export function missingText(
  missing: number,
  total: number,
  who: string,
  plural = false,
): string {
  const thing = total === 1 ? "thing" : "things";
  const verb = plural ? "decide on" : "decides on";
  return `${missing} of ${total} ${thing} ${who} ${verb} ${missing === 1 ? "is" : "are"} missing.`;
}

/**
 * The sentence for someone who may record for deciders who have not acted.
 *
 * @param label - The checkpoint label.
 * @param who - The names of the deciders.
 */
export function waitingForText(label: string, who: string[]): string {
  return `${label} is waiting for ${deciderText(who)}.`;
}

/**
 * How many working days are left to decide.
 *
 * @param days - Working days left; negative once the date has passed.
 */
export function daysLeftText(days: number): string {
  if (days < 0) return "The waiting period has ended.";
  if (days === 0) return "Today is the last day of the waiting period.";
  return `${pluralise(days, "working day")} left.`;
}
