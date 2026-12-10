import type {
  CheckpointView,
  CurrentPhaseView,
  CurrentStepView,
  PathItem,
  ProjectDetail,
  ProjectFieldView,
  ReadinessItem,
} from "../projectTypes";
import { viewerMode, type ViewerMode, type ViewerUser } from "../viewerMode";

/**
 * Who looks at the phase path: `editor` works on it, `decider` decides on a
 * checkpoint and sees evidence, `reader` sees status only.
 */
export type PhaseViewer = ViewerMode;

/** Event that asks the phase path to open the item holding an element and scroll to it. */
export const REVEAL_EVENT = "nodus:path-reveal";

/** Id of a step row. */
export function stepAnchor(key: string): string {
  return `step-${key}`;
}

/** Id of a checkpoint row; other pages link to it with `#checkpoint-<key>`. */
export function checkpointAnchor(key: string): string {
  return `checkpoint-${key}`;
}

/** Id of the block that holds a field's input. */
export function fieldAnchor(key: string): string {
  return `field-${key}`;
}

/** Id of a deliverable slot of a step. */
export function deliverableAnchor(stepKey: string, key: string): string {
  return `deliverable-${stepKey}-${key}`;
}

/** Key of a path item in the open set. */
export function itemKey(item: Pick<PathItem, "kind" | "key">): string {
  return `${item.kind}:${item.key}`;
}

/**
 * Open the path item that holds an element and scroll to the element.
 *
 * Other parts of the page call this instead of `scrollIntoView` when the
 * target may sit in a collapsed item. Without a phase section on the page it
 * only scrolls.
 *
 * Parameters
 * ----------
 * id
 *     Element id: `checkpoint-<key>`, `step-<key>`, `field-<key>` or a
 *     deliverable slot.
 */
export function revealPathItem(id: string): void {
  const handled = !window.dispatchEvent(
    new CustomEvent(REVEAL_EVENT, { detail: id, cancelable: true }),
  );
  if (!handled) document.getElementById(id)?.scrollIntoView?.();
}

/**
 * The viewer mode from the permission flags, as `viewerMode` decides it.
 *
 * Parameters
 * ----------
 * detail
 *     The project detail.
 * user
 *     The signed-in user, when known; an administrator counts as an editor.
 *
 * Returns
 * -------
 * PhaseViewer
 *     `editor` for whoever can edit a project that is not archived, `decider`
 *     for whoever can decide or review an open submission, `reader` otherwise.
 */
export function defaultViewer(
  detail: ProjectDetail,
  user?: ViewerUser,
): PhaseViewer {
  return viewerMode(detail, user);
}

function checkpointsAfter(
  checkpoints: CheckpointView[],
  stepKeys: Set<string>,
): { anchored: Map<string, CheckpointView[]>; end: CheckpointView[] } {
  const anchored = new Map<string, CheckpointView[]>();
  const end: CheckpointView[] = [];
  for (const checkpoint of checkpoints) {
    const position = checkpoint.position;
    if (
      typeof position === "object" &&
      position !== null &&
      stepKeys.has(position.after_step)
    ) {
      const list = anchored.get(position.after_step) ?? [];
      list.push(checkpoint);
      anchored.set(position.after_step, list);
    } else {
      end.push(checkpoint);
    }
  }
  return { anchored, end };
}

/**
 * Build the path the way the server does, for payloads without `path`.
 *
 * Parameters
 * ----------
 * phase
 *     The current phase.
 */
function fallbackPath(phase: CurrentPhaseView): PathItem[] {
  const { anchored, end } = checkpointsAfter(
    phase.checkpoints,
    new Set(phase.steps.map((s) => s.key)),
  );
  const groups: { step?: CurrentStepView; checkpoints: CheckpointView[] }[] =
    phase.steps.map((step) => ({
      step,
      checkpoints: anchored.get(step.key) ?? [],
    }));
  groups.push({ checkpoints: end });
  const result: PathItem[] = [];
  const gates: CheckpointView[] = [];
  let currentTaken = false;
  for (const group of groups) {
    const pending: CheckpointView[] = [];
    const entries: {
      kind: PathItem["kind"];
      key: string;
      label: string;
      done: boolean;
      optional: boolean;
    }[] = [];
    if (group.step) {
      entries.push({
        kind: "step",
        key: group.step.key,
        label: group.step.label,
        done: group.step.done,
        optional: false,
      });
    }
    for (const checkpoint of group.checkpoints) {
      entries.push({
        kind: "checkpoint",
        key: checkpoint.key,
        label: checkpoint.label,
        done: checkpoint.passed,
        optional: !checkpoint.required,
      });
      if (checkpoint.required && !checkpoint.passed) pending.push(checkpoint);
    }
    for (const entry of entries) {
      const gate = gates.at(-1);
      let state: PathItem["state"] = entry.done ? "done" : "later";
      if (!entry.done && !entry.optional && !currentTaken) {
        state = "current";
        currentTaken = true;
      }
      result.push({
        kind: entry.kind,
        key: entry.key,
        label: entry.label,
        state,
        after_checkpoint:
          gate && !entry.done ? { key: gate.key, label: gate.label } : null,
        optional: entry.optional,
      });
    }
    gates.push(...pending);
  }
  return result;
}

/**
 * The phase as one ordered list, keeping only items the view can show.
 *
 * Parameters
 * ----------
 * phase
 *     The current phase.
 *
 * Returns
 * -------
 * PathItem[]
 *     `phase.path` (or the same order built locally), with any checkpoint the
 *     path lacks appended at the end.
 */
export function phasePath(phase: CurrentPhaseView): PathItem[] {
  const steps = new Set(phase.steps.map((s) => s.key));
  const checkpoints = new Set(phase.checkpoints.map((c) => c.key));
  const path = (phase.path ?? fallbackPath(phase)).filter((item) =>
    item.kind === "step" ? steps.has(item.key) : checkpoints.has(item.key),
  );
  const listed = new Set(
    path.filter((i) => i.kind === "checkpoint").map((i) => i.key),
  );
  for (const checkpoint of phase.checkpoints) {
    if (listed.has(checkpoint.key)) continue;
    path.push({
      kind: "checkpoint",
      key: checkpoint.key,
      label: checkpoint.label,
      state: checkpoint.passed ? "done" : "later",
      after_checkpoint: null,
      optional: !checkpoint.required,
    });
  }
  return path;
}

/**
 * Where each field's input lives: the first step in path order that binds it.
 *
 * Parameters
 * ----------
 * path
 *     The phase path.
 * steps
 *     The steps of the phase.
 *
 * Returns
 * -------
 * Map
 *     Field key to the key of the step that holds its input.
 */
export function fieldHomes(
  path: PathItem[],
  steps: CurrentStepView[],
): Map<string, string> {
  const byKey = new Map(steps.map((s) => [s.key, s]));
  const homes = new Map<string, string>();
  for (const item of path) {
    if (item.kind !== "step") continue;
    for (const field of byKey.get(item.key)?.fields ?? []) {
      if (!homes.has(field)) homes.set(field, item.key);
    }
  }
  return homes;
}

/**
 * The fields of the phase bound to no step ("Other details").
 *
 * Parameters
 * ----------
 * detail
 *     The project detail.
 * homes
 *     From `fieldHomes`.
 */
export function otherFieldKeys(
  detail: ProjectDetail,
  homes: Map<string, string>,
): string[] {
  const phase = detail.current_phase;
  const keys =
    phase.other_fields ??
    [
      ...new Set([
        ...phase.checkpoints.flatMap((c) => c.form.fields),
        ...detail.fields.filter((f) => f.missing).map((f) => f.key),
      ]),
    ].filter((k) => !homes.has(k));
  const known = new Set(detail.fields.map((f) => f.key));
  return keys.filter((k) => known.has(k) && !homes.has(k));
}

/** Whether a stored value counts as given. */
export function isFilled(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim() !== "";
  return value !== null && value !== undefined;
}

/**
 * A field's value as text, with option labels and Yes/No.
 *
 * Parameters
 * ----------
 * field
 *     The field.
 * value
 *     The stored value.
 */
export function fieldText(field: ProjectFieldView, value: unknown): string {
  if (!isFilled(value)) return "";
  if (field.display) return field.display;
  const option = (key: unknown) =>
    field.options.find((o) => o.key === String(key))?.label ?? String(key);
  if (Array.isArray(value)) return value.map(option).join(", ");
  if (field.type === "boolean") return value === true ? "Yes" : "No";
  if (field.type === "select") return option(value);
  return String(value);
}

/** Bound fields and deliverables filled, of all bound ones. */
export function stepContents(
  step: CurrentStepView,
  detail: ProjectDetail,
): { filled: number; total: number } {
  if (step.contents) return step.contents;
  const fields = step.fields.filter((k) => isFilled(detail.field_values[k]));
  const deliverables = step.deliverables.filter((d) =>
    isFilled(step.deliverable_values[d.key]),
  );
  return {
    filled: fields.length + deliverables.length,
    total: step.fields.length + step.deliverables.length,
  };
}

/**
 * What an unpassed checkpoint's decision still lacks, for the "Needed" chips.
 *
 * Parameters
 * ----------
 * detail
 *     The project detail.
 *
 * Returns
 * -------
 * object
 *     `fields`: keys of fields missing for a decision or expected and empty;
 *     `deliverables`: `<step>:<deliverable>` keys of missing documents.
 */
export function neededItems(detail: ProjectDetail): {
  fields: Set<string>;
  deliverables: Set<string>;
} {
  const fields = new Set(
    detail.fields
      .filter((f) => f.missing && !isFilled(detail.field_values[f.key]))
      .map((f) => f.key),
  );
  const deliverables = new Set<string>();
  for (const checkpoint of detail.current_phase.checkpoints) {
    if (checkpoint.passed) continue;
    for (const item of checkpoint.readiness?.missing ?? []) {
      if (item.kind === "field") fields.add(item.field_key ?? item.key);
      if (item.kind === "deliverable" && item.step_key) {
        deliverables.add(`${item.step_key}:${item.key}`);
      }
    }
  }
  return { fields, deliverables };
}

/**
 * Initials of a display name, for "Last, First" and "First Last" alike.
 *
 * Parameters
 * ----------
 * name
 *     The display name.
 */
export function initialsOf(name: string): string {
  if (name.includes(",")) {
    const [last = "", first = ""] = name.split(",").map((p) => p.trim());
    return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
  }
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return (words[0] ?? "").charAt(0).toUpperCase();
  return `${words[0]!.charAt(0)}${words.at(-1)!.charAt(0)}`.toUpperCase();
}

/**
 * Documents an unpassed checkpoint rests on that a step of another phase owns.
 *
 * The page shows only the current phase's steps, so such a document gets its
 * slot in the body of the first checkpoint that lists it.
 *
 * Parameters
 * ----------
 * detail
 *     The project detail.
 *
 * Returns
 * -------
 * Map
 *     Checkpoint key to its readiness items of kind deliverable owned by a
 *     step outside the current phase; each document under one checkpoint.
 */
export function earlierDeliverables(
  detail: ProjectDetail,
): Map<string, ReadinessItem[]> {
  const phase = detail.current_phase;
  const result = new Map<string, ReadinessItem[]>();
  const seen = new Set<string>();
  for (const checkpoint of phase.checkpoints) {
    if (checkpoint.passed) continue;
    for (const item of checkpoint.readiness?.items ?? []) {
      if (item.kind !== "deliverable" || !item.step_key) continue;
      if (item.phase_key === phase.key) continue;
      const anchor = deliverableAnchor(item.step_key, item.key);
      if (seen.has(anchor)) continue;
      seen.add(anchor);
      result.set(checkpoint.key, [...(result.get(checkpoint.key) ?? []), item]);
    }
  }
  return result;
}
