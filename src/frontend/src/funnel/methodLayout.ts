/**
 * Pure layout of a method definition for the read-only viewer.
 *
 * Dagre positions the phases and the phase-end checkpoints on one row; the
 * remaining pieces (steps, step checkpoints, end states, return and stop
 * arrows) are derived from those positions.
 */

import dagre from "@dagrejs/dagre";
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
};

export type MethodLayout = {
  phases: LayoutPhase[];
  checkpoints: LayoutCheckpoint[];
  endStates: LayoutEndState[];
  groups: LayoutGroup[];
  edges: LayoutEdge[];
  width: number;
  height: number;
};

const PHASE_WIDTH = 240;
const HEADER_HEIGHT = 48;
const ROW_HEIGHT = 30;
const BADGE_ROW_HEIGHT = 44;
const PHASE_PADDING = 12;
const DIAMOND = 30;
const GROUP_BAND = 28;
const END_HEIGHT = 40;
const LANE_GAP = 18;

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
    ? ` (path: ${index.get(outcome.sets_path)?.label ?? outcome.sets_path})`
    : "";
  return `${outcome.label}${set}`;
}

/**
 * Compute positions for every phase, step, checkpoint, end state and arrow.
 *
 * Parameters
 * ----------
 * definition
 *     The method definition to lay out.
 *
 * Returns
 * -------
 * MethodLayout
 *     Absolute coordinates; phases run left to right, completed end states
 *     sit right of the last phase, stopped ones below, return arrows curve
 *     underneath the phases.
 */
export function layoutMethod(definition: MethodDefinition): MethodLayout {
  const index = pathIndex(definition);
  const phases = definition.phases;
  const g = new dagre.graphlib.Graph();
  g.setGraph({
    rankdir: "LR",
    ranksep: 70,
    nodesep: 30,
    marginx: 0,
    marginy: 0,
  });
  g.setDefaultEdgeLabel(() => ({}));

  const sizes = phases.map((phase) => {
    let height = HEADER_HEIGHT + PHASE_PADDING;
    const rows = (phase.steps ?? []).map((step) => {
      const after = (phase.checkpoints ?? []).filter(
        (c) =>
          typeof c.position === "object" && c.position.after_step === step.key,
      ).length;
      const base =
        step.paths && step.paths.length > 0 ? BADGE_ROW_HEIGHT : ROW_HEIGHT;
      const rowHeight = Math.max(base, after * (DIAMOND + 4));
      height += rowHeight;
      return rowHeight;
    });
    return { height, rows };
  });

  const phaseEndIndex = phases.map((phase) =>
    (phase.checkpoints ?? []).findIndex(
      (c) => (c.position ?? "phase_end") === "phase_end",
    ),
  );

  phases.forEach((_, i) => {
    g.setNode(`p${i}`, {
      width: PHASE_WIDTH,
      height: sizes[i]?.height ?? 0,
    });
    if ((phaseEndIndex[i] ?? -1) >= 0) {
      g.setNode(`c${i}`, { width: DIAMOND, height: DIAMOND });
    }
  });
  phases.forEach((_, i) => {
    const hasCheckpoint = (phaseEndIndex[i] ?? -1) >= 0;
    if (hasCheckpoint) g.setEdge(`p${i}`, `c${i}`);
    if (i < phases.length - 1) {
      g.setEdge(hasCheckpoint ? `c${i}` : `p${i}`, `p${i + 1}`);
    }
  });
  dagre.layout(g);

  const layoutPhases: LayoutPhase[] = [];
  const checkpoints: LayoutCheckpoint[] = [];
  const checkpointByPath = new Map<string, LayoutCheckpoint>();
  const sourceCheckpoint: {
    cp: MethodCheckpoint;
    layout: LayoutCheckpoint;
  }[] = [];

  phases.forEach((phase, i) => {
    const node = g.node(`p${i}`);
    const size = sizes[i];
    if (!node || !size) return;
    const x = node.x - PHASE_WIDTH / 2;
    const y = node.y - size.height / 2;
    const steps: LayoutStep[] = [];
    const rowTop = new Map<string, { top: number; height: number }>();
    let cursor = y + HEADER_HEIGHT;
    (phase.steps ?? []).forEach((step, k) => {
      const height = size.rows[k] ?? ROW_HEIGHT;
      steps.push({
        path: `phases.${i}.steps.${k}`,
        key: step.key,
        label: step.label,
        x: x + 8,
        y: cursor,
        width: PHASE_WIDTH - 16,
        height,
        badge: pathNames(step.paths, index),
      });
      rowTop.set(step.key, { top: cursor, height });
      cursor += height;
    });
    layoutPhases.push({
      path: `phases.${i}`,
      key: phase.key,
      label: phase.label,
      index: i,
      x,
      y,
      width: PHASE_WIDTH,
      height: size.height,
      headerHeight: HEADER_HEIGHT,
      steps,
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
        cx = x + PHASE_WIDTH;
        cy = row
          ? row.top + DIAMOND / 2 + 2 + n * (DIAMOND + 4)
          : y + HEADER_HEIGHT / 2;
      } else {
        const cpNode = g.node(`c${i}`);
        const base = cpNode ?? { x: x + PHASE_WIDTH + 40, y: node.y };
        cx = base.x;
        cy = base.y + endStack * (DIAMOND + 8);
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
    const fromId = hasCheckpoint ? `c${i}` : `p${i}`;
    const nextPhase = layoutPhases[i + 1];
    const thisPhase = layoutPhases[i];
    if (!nextPhase || !thisPhase) return;
    const cpLayout = hasCheckpoint
      ? checkpointByPath.get(`phases.${i}.checkpoints.${first}`)
      : undefined;
    const advance = hasCheckpoint
      ? (phases[i]?.checkpoints?.[first]?.outcomes ?? []).find(
          (o) => o.effect === "advance",
        )
      : undefined;
    const startPoint = cpLayout
      ? { x: cpLayout.x + DIAMOND / 2, y: cpLayout.y }
      : {
          x: thisPhase.x + thisPhase.width,
          y: thisPhase.y + thisPhase.height / 2,
        };
    const endPoint = { x: nextPhase.x, y: nextPhase.y + nextPhase.height / 2 };
    const points = [
      startPoint,
      hasCheckpoint ? { x: endPoint.x, y: startPoint.y } : endPoint,
    ];
    edges.push({
      id: `advance:${fromId}->p${i + 1}`,
      kind: "advance",
      from: cpLayout?.path ?? thisPhase.path,
      to: nextPhase.path,
      points,
      curve: false,
      label: advance?.sets_path ? edgeLabel(advance, index) : null,
      labelAt: mid(points, false),
    });
    if (cpLayout) {
      const out = { x: thisPhase.x + thisPhase.width, y: cpLayout.y };
      edges.push({
        id: `link:p${i}->${cpLayout.path}`,
        kind: "advance",
        from: thisPhase.path,
        to: cpLayout.path,
        points: [out, { x: cpLayout.x - DIAMOND / 2, y: cpLayout.y }],
        curve: false,
        label: null,
        labelAt: mid([out, { x: cpLayout.x, y: cpLayout.y }], false),
      });
    }
  });

  const lastPhase = layoutPhases[layoutPhases.length - 1];
  const rightEdge = Math.max(
    0,
    ...layoutPhases.map((p) => p.x + p.width),
    ...checkpoints.map((c) => c.x + c.size / 2),
  );
  const bottomEdge = Math.max(0, ...layoutPhases.map((p) => p.y + p.height));
  const topEdge = layoutPhases.length
    ? Math.min(...layoutPhases.map((p) => p.y))
    : 0;
  const centerY = lastPhase ? lastPhase.y + lastPhase.height / 2 : 0;

  type ReturnSpec = {
    layout: LayoutCheckpoint;
    outcome: MethodOutcome;
    target: LayoutPhase;
  };
  const returns: ReturnSpec[] = [];
  for (const { cp, layout } of sourceCheckpoint) {
    for (const outcome of cp.outcomes ?? []) {
      if (outcome.effect !== "return") continue;
      const target = layoutPhases.find((p) => p.key === outcome.target_phase);
      if (target) returns.push({ layout, outcome, target });
    }
  }
  returns.sort(
    (a, b) =>
      Math.abs(a.layout.x - a.target.x) - Math.abs(b.layout.x - b.target.x),
  );
  returns.forEach(({ layout, outcome, target }, lane) => {
    const depth = bottomEdge + 36 + lane * LANE_GAP;
    const start = { x: layout.x, y: layout.y + DIAMOND / 2 };
    const targetX = target.x + target.width / 2 + ((lane % 3) - 1) * 14;
    const end = { x: targetX, y: target.y + target.height };
    const points = [
      start,
      { x: start.x, y: depth },
      { x: targetX, y: depth },
      end,
    ];
    edges.push({
      id: `return:${layout.path}:${outcome.key}`,
      kind: "return",
      from: layout.path,
      to: target.path,
      points,
      curve: true,
      label: edgeLabel(outcome, index),
      labelAt: { x: (start.x + targetX) / 2, y: depth + 12 },
    });
  });

  const endDefs = definition.end_states ?? [];
  const completed = endDefs.filter((e) => e.kind === "completed");
  const stopped = endDefs.filter((e) => e.kind === "stopped");
  const endStates: LayoutEndState[] = [];
  const stopStartY =
    bottomEdge + 36 + Math.max(returns.length, 1) * LANE_GAP + 50;
  const completedX = rightEdge + 90;
  completed.forEach((e, n) => {
    endStates.push({
      path: `end_states.${endDefs.indexOf(e)}`,
      key: e.key,
      label: e.label,
      kind: "completed",
      x: completedX,
      y: centerY - END_HEIGHT / 2 + n * (END_HEIGHT + 16),
      width: 140,
      height: END_HEIGHT,
    });
  });
  const stopWidths = new Map<string, number>();
  stopped.forEach((e) => {
    let count = 0;
    for (const { cp } of sourceCheckpoint) {
      for (const o of cp.outcomes ?? []) {
        if (o.effect === "stop" && o.end_state === e.key) count += 1;
      }
    }
    stopWidths.set(e.key, Math.max(160, count * 24 + 20));
  });
  let stopX = layoutPhases[0]?.x ?? 0;
  stopped.forEach((e) => {
    const width = stopWidths.get(e.key) ?? 160;
    endStates.push({
      path: `end_states.${endDefs.indexOf(e)}`,
      key: e.key,
      label: e.label,
      kind: "stopped",
      x: stopX,
      y: stopStartY,
      width,
      height: END_HEIGHT,
    });
    stopX += width + 40;
  });

  const fanIn = new Map<string, number>();
  for (const { cp, layout } of sourceCheckpoint) {
    for (const outcome of cp.outcomes ?? []) {
      const effect: OutcomeEffect = outcome.effect;
      if (effect !== "stop" && effect !== "complete") continue;
      const end = endStates.find((e) => e.key === outcome.end_state);
      if (!end) continue;
      if (effect === "complete") {
        const start = { x: layout.x + DIAMOND / 2, y: layout.y };
        const finish = { x: end.x, y: end.y + end.height / 2 };
        const midX = (start.x + finish.x) / 2;
        const points = [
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
          curve: true,
          label: edgeLabel(outcome, index),
          labelAt: mid(points, true),
        });
        continue;
      }
      const slot = fanIn.get(end.key) ?? 0;
      fanIn.set(end.key, slot + 1);
      const start = { x: layout.x, y: layout.y + DIAMOND / 2 };
      const finish = { x: end.x + 12 + slot * 24, y: end.y };
      const midY = (start.y + finish.y) / 2;
      const points = [
        start,
        { x: start.x, y: midY },
        { x: finish.x, y: midY },
        finish,
      ];
      edges.push({
        id: `stop:${layout.path}:${outcome.key}`,
        kind: "stop",
        from: layout.path,
        to: end.path,
        points,
        curve: true,
        label: null,
        labelAt: mid(points, true),
      });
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
