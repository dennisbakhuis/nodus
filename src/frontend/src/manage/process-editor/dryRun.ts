/**
 * A dry run of a method definition: pure functions that walk a pretend
 * project through the phases without saving anything.
 */

import type {
  MethodCheckpoint,
  MethodDefinition,
  MethodOutcome,
  MethodPhase,
  MethodStep,
} from "../../funnel/methodTypes";

export type RunStatus =
  | "running"
  | "hold"
  | "stopped"
  | "completed"
  | "no-next";

export type RunState = {
  phaseKey: string;
  track: string | null;
  paths: Record<string, string>;
  status: RunStatus;
  endState: string | null;
  decided: string[];
  log: string[];
};

export type PhaseItem =
  | { kind: "step"; step: MethodStep; applies: boolean }
  | { kind: "checkpoint"; checkpoint: MethodCheckpoint; applies: boolean };

type Filtered = { tracks?: string[] | null; paths?: string[] | null };

/**
 * Whether a step or checkpoint applies to a project.
 *
 * A track filter lists the tracks it applies to. A path filter applies when,
 * for every path group it mentions, the project's current path in that group
 * is listed; a group without a chosen path means it does not apply. An empty
 * list never applies.
 */
export function appliesTo(
  element: Filtered,
  def: MethodDefinition,
  state: Pick<RunState, "track" | "paths">,
): boolean {
  if (element.tracks != null) {
    if (!state.track || !element.tracks.includes(state.track)) return false;
  }
  if (element.paths != null) {
    if (element.paths.length === 0) return false;
    for (const group of def.path_groups ?? []) {
      const mentioned = group.paths.some((p) => element.paths?.includes(p.key));
      if (!mentioned) continue;
      const chosen = state.paths[group.key];
      if (!chosen || !element.paths.includes(chosen)) return false;
    }
    const known = new Set(
      (def.path_groups ?? []).flatMap((g) => g.paths.map((p) => p.key)),
    );
    if (!element.paths.some((p) => known.has(p))) return false;
  }
  return true;
}

export function startRun(
  def: MethodDefinition,
  track: string | null = null,
): RunState {
  const first = def.phases[0];
  return {
    phaseKey: first?.key ?? "",
    track,
    paths: {},
    status: first ? "running" : "no-next",
    endState: null,
    decided: [],
    log: first ? [`Started in ${first.label}`] : [],
  };
}

export function currentPhase(
  def: MethodDefinition,
  state: RunState,
): MethodPhase | undefined {
  return def.phases.find((p) => p.key === state.phaseKey);
}

/**
 * The steps and checkpoints of the current phase in the order a project meets
 * them: a checkpoint placed after a step follows that step, phase-end
 * checkpoints come last.
 */
export function phaseItems(
  def: MethodDefinition,
  state: RunState,
): PhaseItem[] {
  const phase = currentPhase(def, state);
  if (!phase) return [];
  const items: PhaseItem[] = [];
  const checkpoints = phase.checkpoints ?? [];
  for (const step of phase.steps ?? []) {
    items.push({ kind: "step", step, applies: appliesTo(step, def, state) });
    for (const cp of checkpoints) {
      if (
        typeof cp.position === "object" &&
        cp.position.after_step === step.key
      ) {
        items.push({
          kind: "checkpoint",
          checkpoint: cp,
          applies: appliesTo(cp, def, state),
        });
      }
    }
  }
  for (const cp of checkpoints) {
    const atEnd = cp.position === undefined || cp.position === "phase_end";
    if (atEnd) {
      items.push({
        kind: "checkpoint",
        checkpoint: cp,
        applies: appliesTo(cp, def, state),
      });
    }
  }
  return items;
}

/** The phase-end checkpoint that applies now, if any. */
export function activePhaseEnd(
  def: MethodDefinition,
  state: RunState,
): MethodCheckpoint | undefined {
  for (const item of phaseItems(def, state)) {
    if (
      item.kind === "checkpoint" &&
      item.applies &&
      (item.checkpoint.position === undefined ||
        item.checkpoint.position === "phase_end")
    ) {
      return item.checkpoint;
    }
  }
  return undefined;
}

/** The outcome a checkpoint that passes by itself applies. */
export function passingOutcome(
  checkpoint: MethodCheckpoint,
): MethodOutcome | undefined {
  return (checkpoint.outcomes ?? []).find(
    (o) => o.effect === "advance" || o.effect === "complete",
  );
}

function nextPhase(
  def: MethodDefinition,
  state: RunState,
): MethodPhase | undefined {
  const index = def.phases.findIndex((p) => p.key === state.phaseKey);
  return index >= 0 ? def.phases[index + 1] : undefined;
}

function endLabel(def: MethodDefinition, key: string | null): string {
  return (
    def.end_states?.find((e) => e.key === key)?.label ?? key ?? "an end state"
  );
}

/**
 * Apply an outcome of a checkpoint to a run.
 *
 * `advance` moves to the next phase at a phase end and carries on to the next
 * step after a step; `hold`, `stop` and `complete` end the run in a status;
 * `return` goes to the target phase; `stay` changes nothing. `sets_path`
 * works for every effect except stop and complete.
 */
export function applyOutcome(
  def: MethodDefinition,
  state: RunState,
  checkpoint: MethodCheckpoint,
  outcome: MethodOutcome,
): RunState {
  const next: RunState = {
    ...state,
    paths: { ...state.paths },
    decided: [...state.decided, checkpoint.key],
    log: [...state.log],
  };
  const where = `${checkpoint.label}: ${outcome.label}`;
  const ends = outcome.effect === "stop" || outcome.effect === "complete";
  if (outcome.sets_path && !ends) {
    const group = def.path_groups?.find((g) =>
      g.paths.some((p) => p.key === outcome.sets_path),
    );
    if (group) {
      next.paths[group.key] = outcome.sets_path;
      const pathLabel = group.paths.find(
        (p) => p.key === outcome.sets_path,
      )?.label;
      next.log.push(`${where} (path: ${group.label} is ${pathLabel})`);
    }
  }
  const atEnd =
    checkpoint.position === undefined || checkpoint.position === "phase_end";
  switch (outcome.effect) {
    case "advance": {
      if (!atEnd) {
        next.log.push(`${where}: carries on to the next step`);
        break;
      }
      const target = nextPhase(def, next);
      if (target) {
        next.phaseKey = target.key;
        next.log.push(`${where}: moves to ${target.label}`);
      } else {
        next.status = "no-next";
        next.log.push(`${where}: there is no next phase`);
      }
      break;
    }
    case "hold":
      next.status = "hold";
      next.log.push(`${where}: the project is on hold`);
      break;
    case "return": {
      const target = def.phases.find((p) => p.key === outcome.target_phase);
      if (target) {
        next.phaseKey = target.key;
        next.log.push(`${where}: returns to ${target.label}`);
      } else {
        next.log.push(`${where}: no phase to return to is set`);
      }
      break;
    }
    case "stop":
    case "complete": {
      next.status = outcome.effect === "stop" ? "stopped" : "completed";
      next.endState = outcome.end_state ?? null;
      next.log.push(`${where}: ends in ${endLabel(def, next.endState)}`);
      break;
    }
    case "stay":
      next.log.push(`${where}: stays in the phase`);
      break;
  }
  return next;
}

/** Editors advance a phase that has no applicable phase-end checkpoint. */
export function advanceWithoutCheckpoint(
  def: MethodDefinition,
  state: RunState,
): RunState {
  const target = nextPhase(def, state);
  if (!target) {
    return {
      ...state,
      status: "no-next",
      log: [...state.log, "There is no next phase"],
    };
  }
  return {
    ...state,
    phaseKey: target.key,
    log: [...state.log, `Editors advance the phase to ${target.label}`],
  };
}

/** Whether the run has reached a place it cannot continue from. */
export function isFinished(state: RunState): boolean {
  return state.status !== "running";
}
