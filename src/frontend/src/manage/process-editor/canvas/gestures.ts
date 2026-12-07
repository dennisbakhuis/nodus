/**
 * Canvas gestures as operations on the definition.
 *
 * Every function is pure: it takes the definition and the layout it was drawn
 * with, and returns a new definition or the reason a gesture is refused.
 */

import type { MethodLayout, Point } from "../../../funnel/methodLayout";
import type { MethodDefinition } from "../../../funnel/methodTypes";
import {
  REFS,
  addEndState,
  addOutcome,
  addPhase,
  addStep,
  moveItemTo,
  moveStepToPhase,
  updateItem,
} from "../operations";
import {
  PRESET_LABELS,
  addCheckpointPreset,
  type CheckpointPreset,
} from "../templates";
import type { PaletteItem } from "../Palette";
import { nodeId } from "./model";

export type DropTarget =
  | { kind: "step"; phaseKey: string; stepKey: string }
  | { kind: "phase"; phaseKey: string }
  | { kind: "checkpoint"; phaseKey: string; key: string }
  | { kind: "end"; key: string }
  | null;

export type GestureResult =
  | { ok: true; definition: MethodDefinition; select: string | null }
  | { ok: false; reason: string };

export type BlockId =
  | "phase"
  | "step"
  | "end-stopped"
  | "end-completed"
  | CheckpointPreset;

const CHECKPOINT_RIGHT_MARGIN = 56;

/** The blocks of the canvas palette: the outline's presets plus end states. */
export function paletteItems(): PaletteItem[] {
  const presets = Object.keys(PRESET_LABELS) as CheckpointPreset[];
  return [
    {
      id: "phase",
      label: "Phase",
      hint: "A stage of the process. Drop it between two phases.",
      defaultName: "New phase",
    },
    {
      id: "step",
      label: "Step",
      hint: "Something the team does. Drop it on a phase.",
      defaultName: "New step",
    },
    ...presets.map((p) => ({
      id: p,
      label: PRESET_LABELS[p].label,
      hint: `${PRESET_LABELS[p].hint} Drop it on a step or on a phase.`,
      defaultName: PRESET_LABELS[p].name,
    })),
    {
      id: "end-stopped",
      label: "End state (stopped)",
      hint: "Where stopped projects end up. Drop it anywhere.",
      defaultName: "Stopped",
    },
    {
      id: "end-completed",
      label: "End state (completed)",
      hint: "Where completed projects end up. Drop it anywhere.",
      defaultName: "Completed",
    },
  ];
}

function inside(
  p: Point,
  r: { x: number; y: number; width: number; height: number },
  rightMargin = 0,
): boolean {
  return (
    p.x >= r.x &&
    p.x <= r.x + r.width + rightMargin &&
    p.y >= r.y &&
    p.y <= r.y + r.height
  );
}

/** What is under a point of the canvas, most specific first. */
export function hitTest(
  layout: MethodLayout,
  point: Point,
  rightMargin = 0,
): DropTarget {
  for (const phase of layout.phases) {
    for (const step of phase.steps) {
      if (inside(point, step)) {
        return { kind: "step", phaseKey: phase.key, stepKey: step.key };
      }
    }
  }
  for (const cp of layout.checkpoints) {
    const half = cp.size / 2;
    if (
      inside(point, {
        x: cp.x - half,
        y: cp.y - half,
        width: cp.size,
        height: cp.size,
      })
    ) {
      const phase = layout.phases[cp.phaseIndex];
      if (phase)
        return { kind: "checkpoint", phaseKey: phase.key, key: cp.key };
    }
  }
  for (const end of layout.endStates) {
    if (inside(point, end)) return { kind: "end", key: end.key };
  }
  for (const phase of layout.phases) {
    if (inside(point, phase, rightMargin)) {
      return { kind: "phase", phaseKey: phase.key };
    }
  }
  return null;
}

function phaseIndexAt(layout: MethodLayout, x: number, skip?: string): number {
  return layout.phases.filter((p) => p.key !== skip && p.x + p.width / 2 < x)
    .length;
}

function stepIndexAt(
  layout: MethodLayout,
  phaseKey: string,
  y: number,
  skip?: string,
): number {
  const phase = layout.phases.find((p) => p.key === phaseKey);
  return (phase?.steps ?? []).filter(
    (s) => s.key !== skip && s.y + s.height / 2 < y,
  ).length;
}

function done(
  definition: MethodDefinition,
  select: string | null,
): GestureResult {
  return { ok: true, definition, select };
}

function refuse(reason: string): GestureResult {
  return { ok: false, reason };
}

function phaseOf(target: DropTarget): string | null {
  if (!target) return null;
  if (target.kind === "end") return null;
  return target.phaseKey;
}

/**
 * Drop a palette block at a point of the canvas.
 *
 * A phase goes between the phases left and right of the point, a step into
 * the phase under it at that height, a checkpoint after the step under it or
 * at the end of the phase under it, an end state anywhere.
 */
export function dropBlock(
  def: MethodDefinition,
  layout: MethodLayout,
  block: BlockId,
  point: Point,
  name?: string,
): GestureResult {
  const label = (fallback: string) => name?.trim() || fallback;
  if (block === "phase") {
    const added = addPhase(
      def,
      label("New phase"),
      phaseIndexAt(layout, point.x),
    );
    return done(added.definition, nodeId.phase(added.key));
  }
  if (block === "end-stopped" || block === "end-completed") {
    const stopped = block === "end-stopped";
    const added = addEndState(
      def,
      label(stopped ? "Stopped" : "Completed"),
      stopped ? "stopped" : "completed",
    );
    return done(added.definition, nodeId.end(added.key));
  }
  if (block === "step") {
    const target = hitTest(layout, point);
    const phaseKey = phaseOf(target);
    if (!phaseKey) return refuse("Drop a step on a phase.");
    const index = stepIndexAt(layout, phaseKey, point.y);
    const added = addStep(def, phaseKey, label("New step"));
    const at = moveStepToPhase(added.definition, added.key, phaseKey, index);
    return done(at, nodeId.step(added.key));
  }
  const target = hitTest(layout, point, CHECKPOINT_RIGHT_MARGIN);
  const phaseKey = phaseOf(target);
  if (!phaseKey) return refuse("Drop a checkpoint on a step or on a phase.");
  const added = addCheckpointPreset(
    def,
    phaseKey,
    block,
    label(PRESET_LABELS[block].name),
  );
  const next =
    target?.kind === "step"
      ? updateItem(added.definition, REFS.checkpoints(phaseKey), added.key, {
          position: { after_step: target.stepKey },
        })
      : added.definition;
  return done(next, nodeId.checkpoint(added.key));
}

/**
 * Add a block without a pointer, relative to what is selected: a step or a
 * checkpoint to the selected phase (a checkpoint after a selected step), a
 * phase after the selected phase, an end state anywhere.
 */
export function addAtSelection(
  def: MethodDefinition,
  layout: MethodLayout,
  block: BlockId,
  selectedId: string | null,
): GestureResult {
  const selected = selectedId?.split(":") ?? [];
  const kind = selected[0];
  const key = selected.slice(1).join(":");
  const ownerPhase = (): string | null => {
    if (kind === "phase") return key;
    if (kind === "step") {
      return (
        def.phases.find((p) => p.steps?.some((s) => s.key === key))?.key ?? null
      );
    }
    if (kind === "cp") {
      return (
        def.phases.find((p) => p.checkpoints?.some((c) => c.key === key))
          ?.key ?? null
      );
    }
    return null;
  };
  const owner = ownerPhase();
  if (block === "phase") {
    const at = owner
      ? def.phases.findIndex((p) => p.key === owner) + 1
      : def.phases.length;
    const added = addPhase(def, "New phase", at);
    return done(added.definition, nodeId.phase(added.key));
  }
  if (block === "end-stopped" || block === "end-completed") {
    return dropBlock(def, layout, block, { x: 0, y: 0 });
  }
  if (!owner) return refuse("Select a phase first, or drag the block onto it.");
  if (block === "step") {
    const added = addStep(def, owner, "New step");
    return done(added.definition, nodeId.step(added.key));
  }
  const added = addCheckpointPreset(def, owner, block);
  const next =
    kind === "step"
      ? updateItem(added.definition, REFS.checkpoints(owner), added.key, {
          position: { after_step: key },
        })
      : added.definition;
  return done(next, nodeId.checkpoint(added.key));
}

/**
 * A step was dropped with its centre at a point: reorder it within its phase
 * or move it into the phase under the point. Unchanged when it is dropped on
 * no phase.
 */
export function dropStep(
  def: MethodDefinition,
  layout: MethodLayout,
  stepKey: string,
  centre: Point,
): GestureResult {
  const target = hitTest(layout, centre);
  const phaseKey = phaseOf(target);
  if (!phaseKey || target?.kind === "checkpoint") return done(def, null);
  const index = stepIndexAt(layout, phaseKey, centre.y, stepKey);
  return done(
    moveStepToPhase(def, stepKey, phaseKey, index),
    nodeId.step(stepKey),
  );
}

/** A phase was dropped with its centre at `x`: put it at that place in the order. */
export function dropPhase(
  def: MethodDefinition,
  layout: MethodLayout,
  phaseKey: string,
  centreX: number,
): GestureResult {
  const index = phaseIndexAt(layout, centreX, phaseKey);
  return done(
    moveItemTo(def, REFS.phases, phaseKey, index),
    nodeId.phase(phaseKey),
  );
}

/**
 * Connect a checkpoint to a phase or an end state.
 *
 * An earlier phase gives a return outcome with that target, the next phase an
 * advance outcome (phase-end checkpoints only), a stopped end state a stop
 * outcome and a completed one a complete outcome. An outcome of that effect
 * that still has no target is filled in rather than adding another.
 */
export function connectCheckpoint(
  def: MethodDefinition,
  checkpointKey: string,
  dropped: DropTarget,
): GestureResult {
  let target = dropped;
  const phaseIndex = def.phases.findIndex((p) =>
    p.checkpoints?.some((c) => c.key === checkpointKey),
  );
  const phase = def.phases[phaseIndex];
  const cp = phase?.checkpoints?.find((c) => c.key === checkpointKey);
  if (!phase || !cp) return refuse("That checkpoint no longer exists.");
  if (target?.kind === "step") {
    target = { kind: "phase", phaseKey: target.phaseKey };
  }
  if (!target || target.kind === "checkpoint") {
    return refuse("Connect a checkpoint to a phase or an end state.");
  }
  const outcomes = cp.outcomes ?? [];
  const outcomeRef = REFS.outcomes(phase.key, cp.key);

  if (target.kind === "end") {
    const end = def.end_states?.find((e) => e.key === target.key);
    if (!end) return refuse("That end state no longer exists.");
    const effect = end.kind === "stopped" ? "stop" : "complete";
    if (outcomes.some((o) => o.effect === effect && o.end_state === end.key)) {
      return refuse(`This checkpoint already ends in ${end.label}.`);
    }
    const open = outcomes.find((o) => o.effect === effect && !o.end_state);
    const next = open
      ? updateItem(def, outcomeRef, open.key, { end_state: end.key })
      : addOutcome(
          def,
          phase.key,
          cp.key,
          effect === "stop" ? `Stop: ${end.label}` : end.label,
          {
            effect,
            end_state: end.key,
            requires_rationale: effect === "stop",
          },
        ).definition;
    return done(next, null);
  }

  const targetIndex = def.phases.findIndex((p) => p.key === target.phaseKey);
  const targetPhase = def.phases[targetIndex];
  if (!targetPhase) return refuse("That phase no longer exists.");

  if (targetIndex < phaseIndex) {
    if (
      outcomes.some(
        (o) => o.effect === "return" && o.target_phase === targetPhase.key,
      )
    ) {
      return refuse(`This checkpoint already returns to ${targetPhase.label}.`);
    }
    const open = outcomes.find((o) => o.effect === "return" && !o.target_phase);
    const next = open
      ? updateItem(def, outcomeRef, open.key, {
          target_phase: targetPhase.key,
        })
      : addOutcome(def, phase.key, cp.key, `Return to ${targetPhase.label}`, {
          effect: "return",
          target_phase: targetPhase.key,
          requires_rationale: true,
        }).definition;
    return done(next, null);
  }
  if (targetIndex === phaseIndex) {
    return refuse("A return must target an earlier phase.");
  }
  if (typeof cp.position === "object") {
    return refuse(
      "Only a checkpoint at the end of a phase can move a project to another phase.",
    );
  }
  if (targetIndex !== phaseIndex + 1) {
    return refuse("A project can only advance to the next phase.");
  }
  if (outcomes.some((o) => o.effect === "advance")) {
    return refuse(
      "This checkpoint already advances to the next phase. Add another outcome in the inspector to branch.",
    );
  }
  return done(
    addOutcome(def, phase.key, cp.key, "Go", { effect: "advance" }).definition,
    null,
  );
}
