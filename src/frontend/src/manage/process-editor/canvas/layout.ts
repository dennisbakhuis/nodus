/**
 * The editor's own automatic layout: phases as columns, wide enough to read.
 *
 * Steps get two lines for their label. A checkpoint after a step gets its own
 * row in the column, right under that step; checkpoints at the end of a phase
 * stack in a column of their own between the phase and the next one. Nothing
 * of this is stored in the method.
 */

import {
  pathIndex,
  type LayoutBranch,
  type LayoutCheckpoint,
  type LayoutEndState,
  type LayoutGroup,
  type LayoutLane,
  type LayoutPhase,
  type LayoutStep,
  type MethodLayout,
} from "../../../funnel/methodLayout";
import type {
  MethodCheckpoint,
  MethodDefinition,
  MethodPhase,
} from "../../../funnel/methodTypes";

export const HEADER = 46;
export const HEADER_MIDDLE = HEADER / 2;
export const DIAMOND = 30;
export const CHECKPOINT_ROW = 76;
export const FAN_STEP = 10;

const PHASE_WIDTH = 280;
const SIDE = 12;
const BOTTOM = 30;
const STEP_HEIGHT = 46;
const STEP_GAP = 10;
const ROW_GAP = 8;
const LANE_MIN = 132;
const LANE_GAP = 8;
const LANE_HEADER = 22;
const FORK = 10;
const STACK_WIDTH = 200;
const STACK_GAP = 12;
const GAP_IN = 44;
const GAP_OUT = 150;
const GAP_PLAIN = 96;
const BAND = 28;
const END_WIDTH = 160;
const END_HEIGHT = 44;
const END_GAP = 16;

export type Box = { x: number; y: number; width: number; height: number };

export type EditorCheckpoint = LayoutCheckpoint & { box: Box };

export type EditorLayout = Omit<MethodLayout, "checkpoints"> & {
  checkpoints: EditorCheckpoint[];
};

type Item =
  | { kind: "step"; index: number }
  | { kind: "checkpoint"; index: number };

type Segment =
  | { kind: "row"; items: Item[] }
  | { kind: "branch"; groupKey: string; lanes: Map<string, Item[]> };

function afterStep(cp: MethodCheckpoint): string | null {
  return typeof cp.position === "object" ? cp.position.after_step : null;
}

function itemsFor(phase: MethodPhase, stepIndex: number): Item[] {
  const step = phase.steps?.[stepIndex];
  const items: Item[] = [{ kind: "step", index: stepIndex }];
  (phase.checkpoints ?? []).forEach((cp, j) => {
    if (step && afterStep(cp) === step.key) {
      items.push({ kind: "checkpoint", index: j });
    }
  });
  return items;
}

function segmentsOf(
  phase: MethodPhase,
  def: MethodDefinition,
  paths: ReturnType<typeof pathIndex>,
): Segment[] {
  const steps = phase.steps ?? [];
  const groupOf = (k: number): string | null => {
    const keys = steps[k]?.paths;
    if (!keys || keys.length === 0) return null;
    const groups = new Set(keys.map((p) => paths.get(p)?.groupKey ?? p));
    if (groups.size !== 1) return null;
    const only = [...groups][0] ?? null;
    return def.path_groups?.some((g) => g.key === only) ? only : null;
  };
  const segments: Segment[] = [];
  let run: number[] = [];
  let runGroup: string | null = null;
  const flush = () => {
    const lanes = new Map<string, Item[]>();
    for (const k of run) {
      const lane = steps[k]?.paths?.[0] ?? "";
      lanes.set(lane, [...(lanes.get(lane) ?? []), ...itemsFor(phase, k)]);
    }
    if (runGroup && lanes.size >= 2) {
      const group = def.path_groups?.find((g) => g.key === runGroup);
      const ordered = new Map<string, Item[]>();
      for (const p of group?.paths ?? []) {
        const found = lanes.get(p.key);
        if (found) ordered.set(p.key, found);
      }
      segments.push({ kind: "branch", groupKey: runGroup, lanes: ordered });
    } else {
      run.forEach((k) =>
        segments.push({ kind: "row", items: itemsFor(phase, k) }),
      );
    }
    run = [];
    runGroup = null;
  };
  steps.forEach((_, k) => {
    const group = groupOf(k);
    if (group && group === runGroup) {
      run.push(k);
      return;
    }
    flush();
    if (group) {
      run = [k];
      runGroup = group;
    } else {
      segments.push({ kind: "row", items: itemsFor(phase, k) });
    }
  });
  flush();
  return segments;
}

function itemHeight(item: Item): number {
  return item.kind === "step" ? STEP_HEIGHT : CHECKPOINT_ROW;
}

function stackHeight(items: Item[]): number {
  return items.reduce((n, item) => n + itemHeight(item) + ROW_GAP, 0);
}

function segmentHeight(segment: Segment): number {
  if (segment.kind === "row") return stackHeight(segment.items) + STEP_GAP;
  const tallest = Math.max(
    0,
    ...[...segment.lanes.values()].map((items) => stackHeight(items)),
  );
  return FORK + LANE_HEADER + tallest + FORK + STEP_GAP;
}

function pathNames(
  keys: string[] | null | undefined,
  paths: ReturnType<typeof pathIndex>,
): string | null {
  if (!keys || keys.length === 0) return null;
  return keys.map((k) => paths.get(k)?.label ?? k).join(", ");
}

/** Positions of every phase, step, checkpoint and end state for the editor. */
export function editorLayout(def: MethodDefinition): EditorLayout {
  const paths = pathIndex(def);
  const phases: LayoutPhase[] = [];
  const checkpoints: EditorCheckpoint[] = [];
  let cursorX = 0;

  def.phases.forEach((phase, i) => {
    const segments = segmentsOf(phase, def, paths);
    const maxLanes = Math.max(
      1,
      ...segments.map((s) => (s.kind === "branch" ? s.lanes.size : 1)),
    );
    const width = Math.max(
      PHASE_WIDTH,
      2 * SIDE + maxLanes * LANE_MIN + (maxLanes - 1) * LANE_GAP,
    );
    const inner = width - 2 * SIDE;
    const x = cursorX;
    const y = 0;
    const steps: LayoutStep[] = [];
    const branches: LayoutBranch[] = [];

    const place = (
      item: Item,
      left: number,
      top: number,
      itemWidth: number,
      lane: string | null,
    ): number => {
      if (item.kind === "step") {
        const step = phase.steps?.[item.index];
        if (step) {
          steps.push({
            path: `phases.${i}.steps.${item.index}`,
            key: step.key,
            label: step.label,
            x: left,
            y: top,
            width: itemWidth,
            height: STEP_HEIGHT,
            badge: pathNames(step.paths, paths),
            lane,
          });
        }
      } else {
        const cp = phase.checkpoints?.[item.index];
        if (cp) {
          checkpoints.push({
            path: `phases.${i}.checkpoints.${item.index}`,
            key: cp.key,
            label: cp.label,
            rule: cp.rule,
            phaseIndex: i,
            placement: "after_step",
            x: left + DIAMOND / 2,
            y: top + CHECKPOINT_ROW / 2,
            size: DIAMOND,
            required: cp.required !== false,
            badge: pathNames(cp.paths, paths),
            box: { x: left, y: top, width: itemWidth, height: CHECKPOINT_ROW },
          });
        }
      }
      return itemHeight(item) + ROW_GAP;
    };

    let cursor = y + HEADER + STEP_GAP;
    for (const segment of segments) {
      const height = segmentHeight(segment);
      if (segment.kind === "row") {
        let top = cursor;
        for (const item of segment.items) {
          top += place(item, x + SIDE, top, inner, null);
        }
      } else {
        const count = segment.lanes.size;
        const laneWidth = (inner - (count - 1) * LANE_GAP) / count;
        const group = def.path_groups?.find((g) => g.key === segment.groupKey);
        const lanes: LayoutLane[] = [];
        [...segment.lanes.entries()].forEach(([pathKey, items], n) => {
          const left = x + SIDE + n * (laneWidth + LANE_GAP);
          const laneTop = cursor + FORK;
          let top = laneTop + LANE_HEADER;
          for (const item of items) {
            top += place(item, left, top, laneWidth, pathKey);
          }
          lanes.push({
            pathKey,
            label: paths.get(pathKey)?.label ?? pathKey,
            x: left,
            y: laneTop,
            width: laneWidth,
            height: height - 2 * FORK - STEP_GAP,
            headerHeight: LANE_HEADER,
          });
        });
        branches.push({
          groupKey: segment.groupKey,
          groupLabel: group?.label ?? segment.groupKey,
          x: x + SIDE,
          y: cursor,
          width: inner,
          height,
          forkY: cursor + 6,
          joinY: cursor + height - 6,
          lanes,
        });
      }
      cursor += height;
    }
    const phaseHeight = Math.max(cursor + BOTTOM, HEADER + 90) - y;
    phases.push({
      path: `phases.${i}`,
      key: phase.key,
      label: phase.label,
      index: i,
      x,
      y,
      width,
      height: phaseHeight,
      headerHeight: HEADER,
      steps,
      branches,
    });

    const ends = (phase.checkpoints ?? [])
      .map((cp, j) => ({ cp, j }))
      .filter(({ cp }) => {
        const after = afterStep(cp);
        return !after || !(phase.steps ?? []).some((s) => s.key === after);
      });
    cursorX = x + width;
    if (ends.length > 0) {
      const left = cursorX + GAP_IN;
      ends.forEach(({ cp, j }, n) => {
        const top =
          y +
          HEADER_MIDDLE -
          CHECKPOINT_ROW / 2 +
          n * (CHECKPOINT_ROW + STACK_GAP);
        checkpoints.push({
          path: `phases.${i}.checkpoints.${j}`,
          key: cp.key,
          label: cp.label,
          rule: cp.rule,
          phaseIndex: i,
          placement: "phase_end",
          x: left + DIAMOND / 2,
          y: top + CHECKPOINT_ROW / 2,
          size: DIAMOND,
          required: cp.required !== false,
          badge: pathNames(cp.paths, paths),
          box: { x: left, y: top, width: STACK_WIDTH, height: CHECKPOINT_ROW },
        });
      });
      cursorX = left + STACK_WIDTH + GAP_OUT;
    } else {
      cursorX += GAP_PLAIN;
    }
  });

  const rightEdge = Math.max(
    0,
    ...phases.map((p) => p.x + p.width),
    ...checkpoints.map((c) => c.box.x + c.box.width),
  );
  const bottomEdge = Math.max(
    0,
    ...phases.map((p) => p.y + p.height),
    ...checkpoints.map((c) => c.box.y + c.box.height),
  );
  const endStates: LayoutEndState[] = [];
  const endDefs = def.end_states ?? [];
  const completedX = rightEdge + GAP_OUT;
  endDefs
    .filter((e) => e.kind === "completed")
    .forEach((e, n) => {
      endStates.push({
        path: `end_states.${endDefs.indexOf(e)}`,
        key: e.key,
        label: e.label,
        kind: "completed",
        x: completedX,
        y: HEADER_MIDDLE - END_HEIGHT / 2 + n * (END_HEIGHT + END_GAP),
        width: END_WIDTH,
        height: END_HEIGHT,
      });
    });
  const stopped = endDefs.filter((e) => e.kind === "stopped");
  const stopTop = bottomEdge + 96;
  const stopStart = Math.max(
    0,
    (rightEdge - stopped.length * (END_WIDTH + END_GAP)) / 2,
  );
  stopped.forEach((e, n) => {
    endStates.push({
      path: `end_states.${endDefs.indexOf(e)}`,
      key: e.key,
      label: e.label,
      kind: "stopped",
      x: stopStart + n * (END_WIDTH + END_GAP),
      y: stopTop,
      width: END_WIDTH,
      height: END_HEIGHT,
    });
  });

  const groups: LayoutGroup[] = [];
  let run: LayoutPhase[] = [];
  let runLabel: string | null = null;
  const flush = () => {
    const first = run[0];
    const last = run[run.length - 1];
    if (runLabel && first && last) {
      groups.push({
        label: runLabel,
        x: first.x,
        y: -BAND - 28,
        width: last.x + last.width - first.x,
        height: BAND,
      });
    }
    run = [];
  };
  phases.forEach((p) => {
    const label = def.phases[p.index]?.group ?? null;
    if (label !== runLabel) {
      flush();
      runLabel = label;
    }
    run.push(p);
  });
  flush();

  const top = Math.min(
    0,
    ...groups.map((g) => g.y),
    ...checkpoints.map((c) => c.box.y),
  );
  const right = Math.max(rightEdge, ...endStates.map((e) => e.x + e.width));
  const bottom = Math.max(bottomEdge, ...endStates.map((e) => e.y + e.height));
  return {
    phases,
    checkpoints,
    endStates,
    groups,
    edges: [],
    width: right,
    height: bottom - top,
    top,
  };
}
