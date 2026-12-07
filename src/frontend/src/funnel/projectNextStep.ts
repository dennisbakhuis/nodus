import type { MethodDefinition } from "./methodTypes";
import type { ProjectListItem } from "./projectTypes";
import type { CheckpointRule } from "./methodTypes";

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
  checkpointLabel: string | null;
  rule: CheckpointRule | null;
};

const DAY_MS = 86_400_000;

function daysSince(iso: string, now: Date): number {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 0;
  return Math.max(0, Math.floor((now.getTime() - then) / DAY_MS));
}

function plural(count: number, word: string): string {
  return count === 1 ? `1 ${word}` : `${count} ${word}s`;
}

function nextCheckpoint(
  item: ProjectListItem,
  definition: MethodDefinition | null,
) {
  if (!definition) return null;
  const phase = definition.phases.find((p) => p.key === item.phase_key);
  const visible = (phase?.checkpoints ?? []).filter(
    (c) => !item.track_key || !c.tracks || c.tracks.includes(item.track_key),
  );
  const checkpoint =
    visible.find((c) => c.required !== false) ?? visible[0] ?? null;
  if (!checkpoint) return null;
  const labels = (checkpoint.authorities ?? []).map(
    (key) => definition.authorities?.find((a) => a.key === key)?.label ?? key,
  );
  return { checkpoint, labels };
}

/**
 * Say in words what a project is waiting for, derived from the list row.
 *
 * Parameters
 * ----------
 * item
 *     The project list row.
 * definition
 *     The published process of the project, when it is loaded; it names the
 *     next checkpoint and who decides it.
 * now
 *     Reference time for the number of days a decision has waited.
 */
export function nextStep(
  item: ProjectListItem,
  definition: MethodDefinition | null = null,
  now: Date = new Date(),
): NextStep {
  const attempt = item.open_attempt;
  if (attempt) {
    const who =
      attempt.awaiting && attempt.awaiting.length > 0
        ? attempt.awaiting.join(", ")
        : "the decision-maker";
    const days = daysSince(attempt.submitted_at, now);
    return {
      kind: "waiting",
      text: `Waiting: ${who}, ${plural(days, "day")}`,
      checkpointLabel: attempt.checkpoint_label,
      rule: null,
    };
  }
  if (item.status === "on_hold") {
    return { kind: "hold", text: "On hold", checkpointLabel: null, rule: null };
  }
  if (item.status === "stopped" || item.status === "completed") {
    return {
      kind: item.status,
      text:
        item.end_state_label ??
        (item.status === "stopped" ? "Stopped" : "Completed"),
      checkpointLabel: null,
      rule: null,
    };
  }
  if (item.status === "planned") {
    return {
      kind: "planned",
      text: "Not started yet",
      checkpointLabel: null,
      rule: null,
    };
  }
  const found = nextCheckpoint(item, definition);
  if (found) {
    const who =
      found.checkpoint.rule === "team_records"
        ? "your team"
        : found.labels.length > 0
          ? found.labels.join(", ")
          : "the decision-maker";
    return {
      kind: "next",
      text: `Next: ${found.checkpoint.label} (${who})`,
      checkpointLabel: found.checkpoint.label,
      rule: found.checkpoint.rule,
    };
  }
  return {
    kind: "next",
    text: `Next: finish ${item.phase_label}`,
    checkpointLabel: null,
    rule: null,
  };
}
