/**
 * Pure layout of a method definition for the read-only viewer.
 *
 * Phases and their phase-end checkpoints sit on one row; steps limited to
 * different paths of one path group become parallel lanes inside the phase.
 * End states, return arrows and stop arrows are derived from those positions.
 */

import type {
  MethodCheckpoint,
  MethodDefinition,
  MethodOutcome,
  OutcomeEffect,
  CheckpointRule,
} from "./methodTypes";

export type Point = { x: number; y: number };

export type LayoutStep = {
  path: string;
  key: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  badge: string | null;
  lane: string | null;
};

export type LayoutLane = {
  pathKey: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  headerHeight: number;
};

export type LayoutBranch = {
  groupKey: string;
  groupLabel: string;
  x: number;
  y: number;
  width: number;
  height: number;
  forkY: number;
  joinY: number;
  lanes: LayoutLane[];
};

export type LayoutPhase = {
  path: string;
  key: string;
  label: string;
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  headerHeight: number;
  steps: LayoutStep[];
  branches: LayoutBranch[];
};

export type LayoutCheckpoint = {
  path: string;
  key: string;
  label: string;
  rule: CheckpointRule;
  phaseIndex: number;
  placement: "phase_end" | "after_step";
  x: number;
  y: number;
  size: number;
  required: boolean;
  badge: string | null;
};

export type LayoutEndState = {
  path: string;
  key: string;
  label: string;
  kind: "stopped" | "completed";
  x: number;
  y: number;
  width: number;
  height: number;
};

export type LayoutGroup = {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type EdgeKind = "advance" | "return" | "stop" | "complete";

export type LayoutEdge = {
  id: string;
  kind: EdgeKind;
  from: string;
  to: string;
  points: Point[];
  curve: boolean;
  label: string | null;
  labelAt: Point;
  setsPath: string | null;
};

export type MethodLayout = {
  phases: LayoutPhase[];
  checkpoints: LayoutCheckpoint[];
  endStates: LayoutEndState[];
  groups: LayoutGroup[];
  edges: LayoutEdge[];
  width: number;
  height: number;
  top: number;
};

const PHASE_WIDTH = 196;
const HEADER_HEIGHT = 46;
const ROW_HEIGHT = 38;
const BADGE_ROW_HEIGHT = 54;
const PHASE_PADDING = 12;
const DIAMOND = 30;
const GROUP_BAND = 28;
const END_HEIGHT = 40;
const LANE_STEP = 22;
const LANE_WIDTH = 132;
const LANE_GAP = 8;
const LANE_HEADER = 22;
const FORK_HEIGHT = 16;
const SIDE_LEFT = 10;
const SIDE_RIGHT = 20;
const GAP_PLAIN = 70;
const GAP_CHECKPOINT = 104;
const GAP_FAN = 150;
const DIAMOND_OFFSET = 56;
const FAN_SPREAD = 30;
const FAN_ELBOW = 26;
const FAN_LABEL_CHARS = 14;
const FAN_LABEL_CHAR_WIDTH = 6.6;
const FAN_LABEL_MARGIN = 22;

type Selection = {
  track?: string | null;
  paths?: Record<string, string>;
};

/**
 * Whether a step or checkpoint applies to a selected track and paths.
 *
 * An element with a `paths` filter applies when, for every path group the
 * filter mentions, the chosen path of that group is listed. A group with no
 * chosen path never excludes the element.
 */
export function elementApplies(
  element: { tracks?: string[] | null; paths?: string[] | null },
  definition: MethodDefinition,
  selection: Selection,
): boolean {
  if (selection.track && element.tracks && element.tracks.length > 0) {
    if (!element.tracks.includes(selection.track)) return false;
  }
  if (element.paths && element.paths.length > 0 && selection.paths) {
    const chosen = selection.paths;
    const mentioned = new Set<string>();
    for (const group of definition.path_groups ?? []) {
      if (group.paths.some((p) => element.paths?.includes(p.key))) {
        mentioned.add(group.key);
      }
    }
    for (const groupKey of mentioned) {
      const pick = chosen[groupKey];
      if (pick && !element.paths.includes(pick)) return false;
    }
  }
  return true;
}

/** Map every path key to its label and the key of its group. */
export function pathIndex(
  definition: MethodDefinition,
): Map<string, { label: string; groupKey: string; groupLabel: string }> {
  const map = new Map<
    string,
    { label: string; groupKey: string; groupLabel: string }
  >();
  for (const group of definition.path_groups ?? []) {
    for (const p of group.paths) {
      map.set(p.key, {
        label: p.label,
        groupKey: group.key,
        groupLabel: group.label,
      });
    }
  }
  return map;
}

function pathNames(
  keys: string[] | null | undefined,
  index: ReturnType<typeof pathIndex>,
): string | null {
  if (!keys || keys.length === 0) return null;
  return keys.map((k) => index.get(k)?.label ?? k).join(", ");
}

function mid(points: Point[], curve: boolean): Point {
  if (curve && points.length === 4) {
    const [a, b, c, d] = points as [Point, Point, Point, Point];
    return {
      x: (a.x + 3 * b.x + 3 * c.x + d.x) / 8,
      y: (a.y + 3 * b.y + 3 * c.y + d.y) / 8,
    };
  }
  const first = points[0] ?? { x: 0, y: 0 };
  const last = points[points.length - 1] ?? first;
  return { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 };
}

function edgeLabel(
  outcome: MethodOutcome,
  index: ReturnType<typeof pathIndex>,
): string {
  const set = outcome.sets_path
    ? ` (route: ${index.get(outcome.sets_path)?.label ?? outcome.sets_path})`
    : "";
  return `${outcome.label}${set}`;
}

/** Width between a phase and the next one that leaves room for the route labels on the fanned arrows. */
function fanGap(labels: string[]): number {
  const widest = Math.min(
    FAN_LABEL_CHARS,
    Math.max(0, ...labels.map((l) => l.length)),
  );
  const elbow = DIAMOND_OFFSET + DIAMOND / 2 + FAN_ELBOW;
  return Math.max(
    GAP_FAN,
    Math.ceil(elbow + widest * FAN_LABEL_CHAR_WIDTH + FAN_LABEL_MARGIN),
  );
}

type Segment =
  | { kind: "row"; stepIndex: number }
  | { kind: "branch"; groupKey: string; lanes: Map<string, number[]> };

function planSegments(
  phase: MethodDefinition["phases"][number],
  definition: MethodDefinition,
  index: ReturnType<typeof pathIndex>,
): Segment[] {
  const steps = phase.steps ?? [];
  const groupOf = (k: number): string | null => {
    const keys = steps[k]?.paths;
    if (!keys || keys.length === 0) return null;
    const groups = new Set(keys.map((p) => index.get(p)?.groupKey ?? p));
    if (groups.size !== 1) return null;
    const only = [...groups][0] ?? null;
    return definition.path_groups?.some((g) => g.key === only) ? only : null;
  };
  const segments: Segment[] = [];
  let run: number[] = [];
  let runGroup: string | null = null;
  const flush = () => {
    const lanes = new Map<string, number[]>();
    for (const k of run) {
      const lane = steps[k]?.paths?.[0] ?? "";
      lanes.set(lane, [...(lanes.get(lane) ?? []), k]);
    }
    if (runGroup && lanes.size >= 2) {
      const group = definition.path_groups?.find((g) => g.key === runGroup);
      const ordered = new Map<string, number[]>();
      for (const p of group?.paths ?? []) {
        const found = lanes.get(p.key);
        if (found) ordered.set(p.key, found);
      }
      segments.push({ kind: "branch", groupKey: runGroup, lanes: ordered });
    } else {
      run.forEach((k) => segments.push({ kind: "row", stepIndex: k }));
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
      segments.push({ kind: "row", stepIndex: k });
    }
  });
  flush();
  return segments;
}

type DownEdge = {
  kind: "return" | "stop";
  outcome: MethodOutcome;
  target: string;
};

/**
 * Compute positions for every phase, step, checkpoint, end state and arrow.
 *
 * Parameters
 * ----------
 * definition
 *     The method to lay out.
 *
 * Returns
 * -------
 * MethodLayout
 *     Absolute coordinates. Phases run left to right on one centre line;
 *     steps limited to different paths of one group become side-by-side
 *     lanes. Completed end states sit right of the last phase. Return arrows
 *     run on lanes below the phases and the stopped end states sit below
 *     those lanes.
 */
export function layoutMethod(definition: MethodDefinition): MethodLayout {
  const index = pathIndex(definition);
  const phases = definition.phases;

  const phaseEndIndex = phases.map((phase) =>
    (phase.checkpoints ?? []).findIndex(
      (c) => (c.position ?? "phase_end") === "phase_end",
    ),
  );
  const fanOutcomes = phases.map((phase, i) => {
    const first = phaseEndIndex[i] ?? -1;
    if (first < 0) return [];
    return (phase.checkpoints?.[first]?.outcomes ?? []).filter(
      (o) => o.effect === "advance" && o.sets_path,
    );
  });

  const plans = phases.map((phase) => {
    const segments = planSegments(phase, definition, index);
    const afterCount = (stepKey: string) =>
      (phase.checkpoints ?? []).filter(
        (c) =>
          typeof c.position === "object" && c.position.after_step === stepKey,
      ).length;
    const stepHeight = (k: number, inLane: boolean) => {
      const step = phase.steps?.[k];
      const base =
        !inLane && step?.paths && step.paths.length > 0
          ? BADGE_ROW_HEIGHT
          : ROW_HEIGHT;
      return Math.max(base, afterCount(step?.key ?? "") * (DIAMOND + 4));
    };
    let height = HEADER_HEIGHT + PHASE_PADDING;
    let maxLanes = 0;
    const segmentHeights = segments.map((seg) => {
      if (seg.kind === "row") return stepHeight(seg.stepIndex, false);
      maxLanes = Math.max(maxLanes, seg.lanes.size);
      const tallest = Math.max(
        ...[...seg.lanes.values()].map((ks) =>
          ks.reduce((n, k) => n + stepHeight(k, true), 0),
        ),
      );
      return FORK_HEIGHT + LANE_HEADER + tallest + FORK_HEIGHT;
    });
    height += segmentHeights.reduce((a, b) => a + b, 0);
    const width = Math.max(
      PHASE_WIDTH,
      SIDE_LEFT +
        SIDE_RIGHT +
        maxLanes * LANE_WIDTH +
        (maxLanes - 1) * LANE_GAP,
    );
    return { segments, segmentHeights, height, width, stepHeight };
  });

  const centreY = Math.max(0, ...plans.map((p) => p.height)) / 2;
  const layoutPhases: LayoutPhase[] = [];
  const checkpoints: LayoutCheckpoint[] = [];
  const checkpointByPath = new Map<string, LayoutCheckpoint>();
  const sourceCheckpoint: {
    cp: MethodCheckpoint;
    layout: LayoutCheckpoint;
  }[] = [];

  let cursorX = 0;
  phases.forEach((phase, i) => {
    const plan = plans[i];
    if (!plan) return;
    const x = cursorX;
    const y = centreY - plan.height / 2;
    const hasEnd = (phaseEndIndex[i] ?? -1) >= 0;
    const fanLabels = (fanOutcomes[i] ?? []).map((o) =>
      o.sets_path ? (index.get(o.sets_path)?.label ?? o.label) : o.label,
    );
    const gap =
      fanLabels.length > 0
        ? fanGap(fanLabels)
        : hasEnd
          ? GAP_CHECKPOINT
          : GAP_PLAIN;
    cursorX = x + plan.width + gap;

    const steps: LayoutStep[] = [];
    const branches: LayoutBranch[] = [];
    const rowTop = new Map<string, { top: number; height: number }>();
    const inner = plan.width - SIDE_LEFT - SIDE_RIGHT;
    let cursor = y + HEADER_HEIGHT;
    const addStep = (
      k: number,
      sx: number,
      top: number,
      width: number,
      lane: string | null,
    ) => {
      const step = phase.steps?.[k];
      if (!step) return 0;
      const height = plan.stepHeight(k, lane !== null);
      steps.push({
        path: `phases.${i}.steps.${k}`,
        key: step.key,
        label: step.label,
        x: sx,
        y: top,
        width,
        height,
        badge: pathNames(step.paths, index),
        lane,
      });
      rowTop.set(step.key, { top, height });
      return height;
    };
    plan.segments.forEach((seg, n) => {
      const segHeight = plan.segmentHeights[n] ?? 0;
      if (seg.kind === "row") {
        addStep(seg.stepIndex, x + SIDE_LEFT, cursor, inner, null);
      } else {
        const count = seg.lanes.size;
        const laneWidth = (inner - (count - 1) * LANE_GAP) / count;
        const group = definition.path_groups?.find(
          (g) => g.key === seg.groupKey,
        );
        const lanes: LayoutLane[] = [];
        [...seg.lanes.entries()].forEach(([pathKey, ks], lanePos) => {
          const lx = x + SIDE_LEFT + lanePos * (laneWidth + LANE_GAP);
          const top = cursor + FORK_HEIGHT;
          let stepTop = top + LANE_HEADER;
          for (const k of ks)
            stepTop += addStep(k, lx, stepTop, laneWidth, pathKey);
          lanes.push({
            pathKey,
            label: index.get(pathKey)?.label ?? pathKey,
            x: lx,
            y: top,
            width: laneWidth,
            height: segHeight - 2 * FORK_HEIGHT,
            headerHeight: LANE_HEADER,
          });
        });
        branches.push({
          groupKey: seg.groupKey,
          groupLabel: group?.label ?? seg.groupKey,
          x: x + SIDE_LEFT,
          y: cursor,
          width: inner,
          height: segHeight,
          forkY: cursor + 6,
          joinY: cursor + segHeight - 6,
          lanes,
        });
      }
      cursor += segHeight;
    });

    layoutPhases.push({
      path: `phases.${i}`,
      key: phase.key,
      label: phase.label,
      index: i,
      x,
      y,
      width: plan.width,
      height: plan.height,
      headerHeight: HEADER_HEIGHT,
      steps,
      branches,
    });

    const stacked = new Map<string, number>();
    let endStack = 0;
    (phase.checkpoints ?? []).forEach((cp, j) => {
      const position = cp.position ?? "phase_end";
      let cx: number;
      let cy: number;
      let placement: "phase_end" | "after_step" = "phase_end";
      if (typeof position === "object") {
        placement = "after_step";
        const row = rowTop.get(position.after_step);
        const n = stacked.get(position.after_step) ?? 0;
        stacked.set(position.after_step, n + 1);
        cx = x + plan.width;
        cy = row
          ? row.top + DIAMOND / 2 + 2 + n * (DIAMOND + 4)
          : y + HEADER_HEIGHT / 2;
      } else {
        cx = x + plan.width + DIAMOND_OFFSET;
        cy = centreY + endStack * (DIAMOND + 8);
        endStack += 1;
      }
      const layout: LayoutCheckpoint = {
        path: `phases.${i}.checkpoints.${j}`,
        key: cp.key,
        label: cp.label,
        rule: cp.rule,
        phaseIndex: i,
        placement,
        x: cx,
        y: cy,
        size: DIAMOND,
        required: cp.required !== false,
        badge: pathNames(cp.paths, index),
      };
      checkpoints.push(layout);
      checkpointByPath.set(layout.path, layout);
      sourceCheckpoint.push({ cp, layout });
    });
  });

  const edges: LayoutEdge[] = [];
  phases.forEach((_, i) => {
    if (i >= phases.length - 1) return;
    const first = phaseEndIndex[i] ?? -1;
    const hasCheckpoint = first >= 0;
    const nextPhase = layoutPhases[i + 1];
    const thisPhase = layoutPhases[i];
    if (!nextPhase || !thisPhase) return;
    const cpLayout = hasCheckpoint
      ? checkpointByPath.get(`phases.${i}.checkpoints.${first}`)
      : undefined;
    const fan = fanOutcomes[i] ?? [];
    const startPoint = cpLayout
      ? { x: cpLayout.x + DIAMOND / 2, y: cpLayout.y }
      : { x: thisPhase.x + thisPhase.width, y: centreY };
    const fromPath = cpLayout?.path ?? thisPhase.path;
    if (fan.length > 0) {
      const midX = startPoint.x + FAN_ELBOW;
      fan.forEach((outcome, n) => {
        const ty =
          nextPhase.y +
          nextPhase.height / 2 +
          (n - (fan.length - 1) / 2) * FAN_SPREAD;
        const label = outcome.sets_path
          ? (index.get(outcome.sets_path)?.label ?? outcome.label)
          : outcome.label;
        const points = [
          startPoint,
          { x: midX, y: startPoint.y },
          { x: midX, y: ty },
          { x: nextPhase.x, y: ty },
        ];
        edges.push({
          id: `advance:${fromPath}:${outcome.key}`,
          kind: "advance",
          from: fromPath,
          to: nextPhase.path,
          points,
          curve: false,
          label,
          labelAt: { x: (midX + nextPhase.x) / 2, y: ty },
          setsPath: outcome.sets_path ?? null,
        });
      });
    } else {
      const points = [startPoint, { x: nextPhase.x, y: startPoint.y }];
      edges.push({
        id: `advance:${fromPath}->p${i + 1}`,
        kind: "advance",
        from: fromPath,
        to: nextPhase.path,
        points,
        curve: false,
        label: null,
        labelAt: mid(points, false),
        setsPath: null,
      });
    }
    if (cpLayout) {
      const out = { x: thisPhase.x + thisPhase.width, y: cpLayout.y };
      const into = { x: cpLayout.x - DIAMOND / 2, y: cpLayout.y };
      edges.push({
        id: `link:p${i}->${cpLayout.path}`,
        kind: "advance",
        from: thisPhase.path,
        to: cpLayout.path,
        points: [out, into],
        curve: false,
        label: null,
        labelAt: mid([out, into], false),
        setsPath: null,
      });
    }
  });

  const rightEdge = Math.max(
    0,
    ...layoutPhases.map((p) => p.x + p.width),
    ...checkpoints.map((c) => c.x + c.size / 2),
  );
  const bottomEdge = Math.max(0, ...layoutPhases.map((p) => p.y + p.height));
  const topEdge = layoutPhases.length
    ? Math.min(...layoutPhases.map((p) => p.y))
    : 0;

  const endDefs = definition.end_states ?? [];
  const completed = endDefs.filter((e) => e.kind === "completed");
  const stopped = endDefs.filter((e) => e.kind === "stopped");

  const downs = new Map<string, DownEdge[]>();
  type ReturnSpec = {
    layout: LayoutCheckpoint;
    outcome: MethodOutcome;
    target: LayoutPhase;
  };
  const returns: ReturnSpec[] = [];
  for (const { cp, layout } of sourceCheckpoint) {
    const list: DownEdge[] = [];
    for (const outcome of cp.outcomes ?? []) {
      if (outcome.effect === "return") {
        const target = layoutPhases.find((p) => p.key === outcome.target_phase);
        if (!target) continue;
        returns.push({ layout, outcome, target });
        list.push({ kind: "return", outcome, target: target.path });
      }
    }
    for (const outcome of cp.outcomes ?? []) {
      if (
        outcome.effect === "stop" &&
        endDefs.some((e) => e.key === outcome.end_state)
      ) {
        list.push({ kind: "stop", outcome, target: outcome.end_state ?? "" });
      }
    }
    downs.set(layout.path, list);
  }

  const downStart = (layout: LayoutCheckpoint, slot: number): Point[] => {
    const count = downs.get(layout.path)?.length ?? 1;
    if (layout.placement === "phase_end") {
      const off = (slot - (count - 1) / 2) * 8;
      return [{ x: layout.x + off, y: layout.y + DIAMOND / 2 - Math.abs(off) }];
    }
    const gx = layout.x + DIAMOND / 2 + 8 + slot * 8;
    return [
      { x: layout.x + DIAMOND / 2, y: layout.y },
      { x: gx, y: layout.y },
    ];
  };
  const slotOf = (layout: LayoutCheckpoint, kind: string, outcomeKey: string) =>
    Math.max(
      0,
      (downs.get(layout.path) ?? []).findIndex(
        (d) => d.kind === kind && d.outcome.key === outcomeKey,
      ),
    );

  returns.sort(
    (a, b) =>
      Math.abs(a.layout.x - a.target.x) - Math.abs(b.layout.x - b.target.x),
  );
  const targetUse = new Map<string, number>();
  const targetCount = new Map<string, number>();
  returns.forEach((r) =>
    targetCount.set(r.target.path, (targetCount.get(r.target.path) ?? 0) + 1),
  );
  const lanes: { from: number; to: number }[][] = [];
  returns.forEach(({ layout, outcome, target }) => {
    const slot = slotOf(layout, "return", outcome.key);
    const head = downStart(layout, slot);
    const last = head[head.length - 1] as Point;
    const used = targetUse.get(target.path) ?? 0;
    targetUse.set(target.path, used + 1);
    const total = targetCount.get(target.path) ?? 1;
    const targetX = target.x + target.width / 2 + (used - (total - 1) / 2) * 18;
    const from = Math.min(last.x, targetX) - 14;
    const to = Math.max(last.x, targetX) + 14;
    let lane = lanes.findIndex((l) =>
      l.every((s) => to < s.from || from > s.to),
    );
    if (lane < 0) {
      lanes.push([]);
      lane = lanes.length - 1;
    }
    lanes[lane]?.push({ from, to });
    const depth = bottomEdge + 30 + lane * LANE_STEP;
    const points = [
      ...head,
      { x: last.x, y: depth },
      { x: targetX, y: depth },
      { x: targetX, y: target.y + target.height },
    ];
    edges.push({
      id: `return:${layout.path}:${outcome.key}`,
      kind: "return",
      from: layout.path,
      to: target.path,
      points,
      curve: false,
      label: edgeLabel(outcome, index),
      labelAt: { x: (last.x + targetX) / 2, y: depth },
      setsPath: outcome.sets_path ?? null,
    });
  });

  const laneBottom = bottomEdge + 30 + Math.max(lanes.length, 1) * LANE_STEP;
  const stopY = laneBottom + 26;
  const endStates: LayoutEndState[] = [];
  const completedX = rightEdge + 56;
  completed.forEach((e, n) => {
    endStates.push({
      path: `end_states.${endDefs.indexOf(e)}`,
      key: e.key,
      label: e.label,
      kind: "completed",
      x: completedX,
      y: centreY - END_HEIGHT / 2 + n * (END_HEIGHT + 16),
      width: 130,
      height: END_HEIGHT,
    });
  });
  const stopSpan = Math.max(rightEdge, 160);
  const stopWidth = stopped.length ? stopSpan / stopped.length : stopSpan;
  stopped.forEach((e, n) => {
    endStates.push({
      path: `end_states.${endDefs.indexOf(e)}`,
      key: e.key,
      label: e.label,
      kind: "stopped",
      x: n * stopWidth,
      y: stopY,
      width: stopWidth - (stopped.length > 1 ? 12 : 0),
      height: END_HEIGHT,
    });
  });

  for (const { cp, layout } of sourceCheckpoint) {
    for (const outcome of cp.outcomes ?? []) {
      if (outcome.effect === "complete") {
        const end = endStates.find((e) => e.key === outcome.end_state);
        if (!end) continue;
        const start = { x: layout.x + DIAMOND / 2, y: layout.y };
        const finish = { x: end.x, y: end.y + end.height / 2 };
        const midX = (start.x + finish.x) / 2;
        const points =
          Math.abs(start.y - finish.y) < 1
            ? [start, finish]
            : [
                start,
                { x: midX, y: start.y },
                { x: midX, y: finish.y },
                finish,
              ];
        edges.push({
          id: `complete:${layout.path}:${outcome.key}`,
          kind: "complete",
          from: layout.path,
          to: end.path,
          points,
          curve: false,
          label: edgeLabel(outcome, index),
          labelAt: { x: (start.x + finish.x) / 2, y: start.y },
          setsPath: null,
        });
      } else if (outcome.effect === "stop") {
        const end = endStates.find((e) => e.key === outcome.end_state);
        if (!end) continue;
        const head = downStart(layout, slotOf(layout, "stop", outcome.key));
        const last = head[head.length - 1] as Point;
        const ex = Math.min(
          Math.max(last.x, end.x + 10),
          end.x + end.width - 10,
        );
        const points =
          ex === last.x
            ? [...head, { x: ex, y: end.y }]
            : [
                ...head,
                { x: last.x, y: end.y - 12 },
                { x: ex, y: end.y - 12 },
                { x: ex, y: end.y },
              ];
        edges.push({
          id: `stop:${layout.path}:${outcome.key}`,
          kind: "stop",
          from: layout.path,
          to: end.path,
          points,
          curve: false,
          label: null,
          labelAt: last,
          setsPath: null,
        });
      }
    }
  }

  const groups: LayoutGroup[] = [];
  let run: LayoutPhase[] = [];
  let runLabel: string | null = null;
  const flush = () => {
    const firstPhase = run[0];
    const lastInRun = run[run.length - 1];
    if (runLabel && firstPhase && lastInRun) {
      groups.push({
        label: runLabel,
        x: firstPhase.x,
        y: topEdge - GROUP_BAND - 14,
        width: lastInRun.x + lastInRun.width - firstPhase.x,
        height: GROUP_BAND,
      });
    }
    run = [];
  };
  layoutPhases.forEach((p) => {
    const label = phases[p.index]?.group ?? null;
    if (label !== runLabel) {
      flush();
      runLabel = label;
    }
    run.push(p);
  });
  flush();

  const rights = [rightEdge, ...endStates.map((e) => e.x + e.width)];
  const bottoms = [
    bottomEdge,
    laneBottom,
    ...endStates.map((e) => e.y + e.height),
    ...checkpoints.map((c) => c.y + c.size / 2),
  ];
  const tops = [topEdge, ...(groups.length ? [groups[0]?.y ?? topEdge] : [])];
  return {
    phases: layoutPhases,
    checkpoints,
    endStates,
    groups,
    edges,
    width: Math.max(...rights),
    height: Math.max(...bottoms) - Math.min(...tops),
    top: Math.min(...tops),
  };
}

export const RULE_LABELS: Record<CheckpointRule, string> = {
  authority_decides: "Authority decides",
  team_records: "Team records",
  auto_if_safe: "Self-assessment",
  objection_window: "Objection window",
};

export const EFFECT_LABELS: Record<OutcomeEffect, string> = {
  advance: "Advance",
  hold: "Put on hold",
  return: "Return to an earlier phase",
  stop: "Stop",
  complete: "Complete",
  stay: "Stay in the phase",
};
