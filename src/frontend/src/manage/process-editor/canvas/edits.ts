/**
 * Direct edits made on the diagram: insert at a place, duplicate, rename.
 *
 * Every function is pure and returns the gesture result the canvas commits
 * through the same undoable `apply` as the outline.
 */

import type {
  MethodCheckpoint,
  MethodDefinition,
  MethodStep,
} from "../../../funnel/methodTypes";
import {
  REFS,
  addStep,
  globalKeys,
  insertItem,
  moveItemTo,
  rekeyFromLabel,
  renameItem,
  updateItem,
} from "../operations";
import { uniqueKey } from "../keys";
import { addCheckpointPreset, type CheckpointPreset } from "../templates";
import type { GestureResult } from "./gestures";
import { nodeId, parseNodeId, removalFor } from "./model";

export type InsertBlock = "step" | CheckpointPreset;

type Obj = Record<string, unknown> & { key: string };

function done(definition: MethodDefinition, select: string): GestureResult {
  return { ok: true, definition, select };
}

function refuse(reason: string): GestureResult {
  return { ok: false, reason };
}

function phaseOfStep(def: MethodDefinition, stepKey: string) {
  return def.phases.find((p) => (p.steps ?? []).some((s) => s.key === stepKey));
}

function phaseOfCheckpoint(def: MethodDefinition, cpKey: string) {
  return def.phases.find((p) =>
    (p.checkpoints ?? []).some((c) => c.key === cpKey),
  );
}

/**
 * Insert a step or a checkpoint preset in a phase, right after a step or at
 * the end of the phase when `afterStep` is null.
 */
export function insertAt(
  def: MethodDefinition,
  phaseKey: string,
  afterStep: string | null,
  block: InsertBlock,
): GestureResult {
  const phase = def.phases.find((p) => p.key === phaseKey);
  if (!phase) return refuse("That phase no longer exists.");
  const steps = phase.steps ?? [];
  const at = afterStep ? steps.findIndex((s) => s.key === afterStep) : -1;
  if (afterStep && at < 0) return refuse("That step no longer exists.");
  if (block === "step") {
    const added = addStep(def, phaseKey, "New step");
    const next = afterStep
      ? moveItemTo(added.definition, REFS.steps(phaseKey), added.key, at + 1)
      : added.definition;
    return done(next, nodeId.step(added.key));
  }
  const added = addCheckpointPreset(def, phaseKey, block);
  const next = afterStep
    ? updateItem(added.definition, REFS.checkpoints(phaseKey), added.key, {
        position: { after_step: afterStep },
      })
    : added.definition;
  return done(next, nodeId.checkpoint(added.key));
}

function copyLabel(label: string): string {
  return `${label} (copy)`;
}

/** A copy of a step right after it, with new keys for it and its deliverables. */
export function duplicateStep(
  def: MethodDefinition,
  stepKey: string,
): GestureResult {
  const phase = phaseOfStep(def, stepKey);
  const step = phase?.steps?.find((s) => s.key === stepKey);
  if (!phase || !step) return refuse("That step no longer exists.");
  const taken = globalKeys(def);
  const take = (label: string, fallback: string) => {
    const key = uniqueKey(label, [...taken], fallback);
    taken.add(key);
    return key;
  };
  const label = copyLabel(step.label);
  const copy: MethodStep = {
    ...structuredClone(step),
    key: take(label, "step"),
    label,
    deliverables: (step.deliverables ?? []).map((d) => ({
      ...structuredClone(d),
      key: take(d.label, "deliverable"),
    })),
  };
  const index = (phase.steps ?? []).findIndex((s) => s.key === stepKey);
  const next = insertItem(
    def,
    REFS.steps(phase.key),
    copy as unknown as Obj,
    index + 1,
  );
  return done(next, nodeId.step(copy.key));
}

/** A copy of a checkpoint at the same place, with a new key. */
export function duplicateCheckpoint(
  def: MethodDefinition,
  cpKey: string,
): GestureResult {
  const phase = phaseOfCheckpoint(def, cpKey);
  const cps = phase?.checkpoints ?? [];
  const index = cps.findIndex((c) => c.key === cpKey);
  const cp = cps[index];
  if (!phase || !cp) return refuse("That checkpoint no longer exists.");
  const label = copyLabel(cp.label);
  const copy: MethodCheckpoint = {
    ...structuredClone(cp),
    key: uniqueKey(label, [...globalKeys(def)], "checkpoint"),
    label,
  };
  const next = insertItem(
    def,
    REFS.checkpoints(phase.key),
    copy as unknown as Obj,
    index + 1,
  );
  return done(next, nodeId.checkpoint(copy.key));
}

/** Duplicate the step or checkpoint behind a node id. */
export function duplicateNode(
  def: MethodDefinition,
  id: string,
): GestureResult {
  const parsed = parseNodeId(id);
  if (parsed?.kind === "step") return duplicateStep(def, parsed.key);
  if (parsed?.kind === "checkpoint")
    return duplicateCheckpoint(def, parsed.key);
  return refuse("Only steps and checkpoints can be duplicated.");
}

/** Whether a node can be duplicated. */
export function canDuplicate(id: string): boolean {
  const kind = parseNodeId(id)?.kind;
  return kind === "step" || kind === "checkpoint";
}

function mentions(def: MethodDefinition, key: string): number {
  return JSON.stringify(def).split(JSON.stringify(key)).length - 1;
}

/**
 * Give an element that was just added its first real name.
 *
 * The label changes as in {@link renameNode}, and the placeholder key the
 * element got when it was added follows the name, so a step named "Build the
 * prototype" is not stored as `new-step` for good. The key only changes while
 * nothing else in the method mentions it. Returns the definition and the node
 * id the element has afterwards.
 */
export function nameNewNode(
  def: MethodDefinition,
  id: string,
  label: string,
): { definition: MethodDefinition; id: string } {
  const renamed = renameNode(def, id, label);
  const parsed = parseNodeId(id);
  const removal = removalFor(renamed, { type: "node", id });
  if (!parsed || !removal || mentions(renamed, removal.key) !== 1) {
    return { definition: renamed, id };
  }
  const rekeyed = rekeyFromLabel(renamed, removal.ref, removal.key);
  if (rekeyed.key === removal.key) return { definition: renamed, id };
  const next =
    parsed.kind === "phase"
      ? nodeId.phase(rekeyed.key)
      : parsed.kind === "end"
        ? nodeId.end(rekeyed.key)
        : parsed.kind === "step"
          ? nodeId.step(rekeyed.key)
          : nodeId.checkpoint(rekeyed.key);
  return { definition: rekeyed.definition, id: next };
}

/** Rename the phase, step, checkpoint or end state behind a node id. */
export function renameNode(
  def: MethodDefinition,
  id: string,
  label: string,
): MethodDefinition {
  const parsed = parseNodeId(id);
  const text = label.trim();
  if (!parsed || !text) return def;
  if (removalFor(def, { type: "node", id })?.name === text) return def;
  if (parsed.kind === "phase") {
    return renameItem(def, REFS.phases, parsed.key, text);
  }
  if (parsed.kind === "end") {
    return renameItem(def, REFS.endStates, parsed.key, text);
  }
  if (parsed.kind === "step") {
    const phase = phaseOfStep(def, parsed.key);
    return phase
      ? renameItem(def, REFS.steps(phase.key), parsed.key, text)
      : def;
  }
  const phase = phaseOfCheckpoint(def, parsed.key);
  return phase
    ? renameItem(def, REFS.checkpoints(phase.key), parsed.key, text)
    : def;
}
