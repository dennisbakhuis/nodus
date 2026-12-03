/**
 * Pure mapping of a method definition to canvas nodes and edges.
 *
 * Positions come from the read-only viewer's layout, so the canvas is always
 * "tidy": nothing about the arrangement is stored in the method.
 */

import { MarkerType, type Edge, type Node } from "@xyflow/react";
import {
  layoutMethod,
  pathIndex,
  type MethodLayout,
} from "../../../funnel/methodLayout";
import type {
  CheckpointRule,
  EndStateKind,
  MethodCheckpoint,
  MethodDefinition,
  MethodOutcome,
} from "../../../funnel/methodTypes";
import { checkpointNumbers } from "../describe";
import { REFS, phaseSequence, type ListRef } from "../operations";

export type NodeKind =
  | "phase"
  | "step"
  | "checkpoint"
  | "end"
  | "lane"
  | "band";

export type CanvasNodeData = {
  kind: NodeKind;
  key: string;
  label: string;
  path: string;
  phaseKey?: string;
  badge?: string | null;
  number?: number;
  rule?: CheckpointRule;
  required?: boolean;
  endKind?: EndStateKind;
  index?: number;
};

export type CanvasNode = Node<CanvasNodeData>;

export type EdgeKindName = "advance" | "return" | "stop" | "complete" | "link";

export type CanvasEdgeData = {
  kind: EdgeKindName;
  cpKey: string;
  phaseKey: string;
  outcomeKey: string;
  path: string;
};

export type CanvasEdge = Edge<CanvasEdgeData>;

export const nodeId = {
  phase: (key: string) => `phase:${key}`,
  step: (key: string) => `step:${key}`,
  checkpoint: (key: string) => `cp:${key}`,
  end: (key: string) => `end:${key}`,
};

export const edgeId = (cpKey: string, outcomeKey: string) =>
  `out:${cpKey}:${outcomeKey}`;

export const BACK_HANDLES = 4;

const EDGE_COLOURS: Record<EdgeKindName, string> = {
  advance: "var(--color-brand-dark-blue)",
  return: "var(--color-brand-orange)",
  stop: "var(--color-danger)",
  complete: "var(--color-success)",
  link: "var(--color-border-strong)",
};

export type ParsedId = {
  kind: "phase" | "step" | "checkpoint" | "end";
  key: string;
};

/** Split a node id into the kind of element and its key. */
export function parseNodeId(id: string): ParsedId | null {
  const at = id.indexOf(":");
  if (at < 0) return null;
  const prefix = id.slice(0, at);
  const key = id.slice(at + 1);
  if (prefix === "phase" || prefix === "step" || prefix === "end") {
    return { kind: prefix, key };
  }
  if (prefix === "cp") return { kind: "checkpoint", key };
  return null;
}

function outcomeLabel(
  outcome: MethodOutcome,
  paths: ReturnType<typeof pathIndex>,
): string {
  const set = outcome.sets_path
    ? ` (path: ${paths.get(outcome.sets_path)?.label ?? outcome.sets_path})`
    : "";
  return `${outcome.label}${set}`;
}

function outcomeEdge(
  cp: MethodCheckpoint,
  phaseKey: string,
  outcome: MethodOutcome,
  path: string,
  paths: ReturnType<typeof pathIndex>,
  target: { id: string; handle: string; kind: EdgeKindName },
  sourceHandle: string,
): CanvasEdge {
  const colour = EDGE_COLOURS[target.kind];
  return {
    id: edgeId(cp.key, outcome.key),
    source: nodeId.checkpoint(cp.key),
    sourceHandle,
    target: target.id,
    targetHandle: target.handle,
    type: "default",
    label: outcomeLabel(outcome, paths),
    labelBgPadding: [4, 2],
    labelBgBorderRadius: 3,
    markerEnd: { type: MarkerType.ArrowClosed, color: colour },
    style: {
      stroke: colour,
      strokeDasharray: target.kind === "return" ? "6 4" : undefined,
    },
    data: {
      kind: target.kind,
      cpKey: cp.key,
      phaseKey,
      outcomeKey: outcome.key,
      path,
    },
    interactionWidth: 22,
    focusable: false,
  };
}

/** Every node and edge of the canvas for a definition. */
export function buildCanvas(def: MethodDefinition): {
  layout: MethodLayout;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
} {
  const layout = layoutMethod(def);
  const paths = pathIndex(def);
  const numbers = checkpointNumbers(def);
  const nodes: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];

  layout.groups.forEach((g, i) => {
    nodes.push({
      id: `band:${i}`,
      type: "band",
      position: { x: g.x, y: g.y },
      width: g.width,
      height: g.height,
      draggable: false,
      selectable: false,
      focusable: false,
      data: { kind: "band", key: `band-${i}`, label: g.label, path: "" },
    });
  });

  layout.phases.forEach((p) => {
    const phase = def.phases[p.index];
    nodes.push({
      id: nodeId.phase(p.key),
      type: "phase",
      position: { x: p.x, y: p.y },
      width: p.width,
      height: p.height,
      zIndex: 0,
      data: {
        kind: "phase",
        key: p.key,
        label: p.label,
        path: p.path,
        index: p.index,
        badge: phase?.group ?? null,
      },
    });
    p.branches.forEach((b) =>
      b.lanes.forEach((lane, n) => {
        nodes.push({
          id: `lane:${p.key}:${lane.pathKey}:${n}`,
          type: "lane",
          parentId: nodeId.phase(p.key),
          position: { x: lane.x - p.x, y: lane.y - p.y },
          width: lane.width,
          height: lane.height,
          draggable: false,
          selectable: false,
          focusable: false,
          zIndex: 1,
          data: {
            kind: "lane",
            key: lane.pathKey,
            label: `${b.groupLabel}: ${lane.label}`,
            path: "",
            phaseKey: p.key,
          },
        });
      }),
    );
    p.steps.forEach((s) => {
      nodes.push({
        id: nodeId.step(s.key),
        type: "step",
        parentId: nodeId.phase(p.key),
        position: { x: s.x - p.x, y: s.y - p.y },
        width: s.width,
        height: Math.min(s.height, 40),
        zIndex: 2,
        data: {
          kind: "step",
          key: s.key,
          label: s.label,
          path: s.path,
          phaseKey: p.key,
          badge: s.lane ? null : s.badge,
        },
      });
    });
  });

  layout.checkpoints.forEach((c) => {
    const cp = def.phases[c.phaseIndex]?.checkpoints?.find(
      (x) => x.key === c.key,
    );
    nodes.push({
      id: nodeId.checkpoint(c.key),
      type: "checkpoint",
      position: { x: c.x - c.size / 2, y: c.y - c.size / 2 },
      width: c.size,
      height: c.size,
      draggable: false,
      zIndex: 3,
      data: {
        kind: "checkpoint",
        key: c.key,
        label: c.label,
        path: c.path,
        phaseKey: def.phases[c.phaseIndex]?.key,
        number: numbers.get(c.key),
        rule: c.rule,
        required: c.required,
        badge: cp ? c.badge : null,
      },
    });
  });

  const stoppedEnds = layout.endStates.filter((e) => e.kind === "stopped");
  const phasesBottom = Math.max(0, ...layout.phases.map((p) => p.y + p.height));
  const stoppedWidth = 150;
  const stoppedStart =
    (layout.width - stoppedEnds.length * (stoppedWidth + 16)) / 2;
  layout.endStates.forEach((e) => {
    const stoppedAt = stoppedEnds.indexOf(e);
    const spot =
      e.kind === "stopped"
        ? {
            x: stoppedStart + stoppedAt * (stoppedWidth + 16),
            y: phasesBottom + 110,
            width: stoppedWidth,
          }
        : { x: e.x, y: e.y, width: e.width };
    nodes.push({
      id: nodeId.end(e.key),
      type: "end",
      position: { x: spot.x, y: spot.y },
      width: spot.width,
      height: e.height,
      draggable: false,
      zIndex: 2,
      data: {
        kind: "end",
        key: e.key,
        label: e.label,
        path: e.path,
        endKind: e.kind,
      },
    });
  });

  const phaseKeys = new Set(def.phases.map((p) => p.key));
  const endKeys = new Set((def.end_states ?? []).map((e) => e.key));
  const backUse = new Map<string, number>();
  const topUse = new Map<string, number>();
  const take = (use: Map<string, number>, key: string) => {
    const n = use.get(key) ?? 0;
    use.set(key, n + 1);
    return n % BACK_HANDLES;
  };

  def.phases.forEach((phase, i) => {
    const next = def.phases[i + 1];
    (phase.checkpoints ?? []).forEach((cp, j) => {
      const cpPath = `phases.${i}.checkpoints.${j}`;
      const position = cp.position ?? "phase_end";
      const afterStep = typeof position === "object";
      edges.push({
        id: `link:${cp.key}`,
        source: afterStep
          ? nodeId.step(position.after_step)
          : nodeId.phase(phase.key),
        sourceHandle: "out",
        target: nodeId.checkpoint(cp.key),
        targetHandle: "in",
        selectable: false,
        focusable: false,
        style: { stroke: EDGE_COLOURS.link },
        data: {
          kind: "link",
          cpKey: cp.key,
          phaseKey: phase.key,
          outcomeKey: "",
          path: cpPath,
        },
      });
      (cp.outcomes ?? []).forEach((outcome, k) => {
        const path = `${cpPath}.outcomes.${k}`;
        if (outcome.effect === "advance" && !afterStep && next) {
          edges.push(
            outcomeEdge(
              cp,
              phase.key,
              outcome,
              path,
              paths,
              { id: nodeId.phase(next.key), handle: "in", kind: "advance" },
              "out",
            ),
          );
        } else if (
          outcome.effect === "return" &&
          outcome.target_phase &&
          phaseKeys.has(outcome.target_phase)
        ) {
          edges.push(
            outcomeEdge(
              cp,
              phase.key,
              outcome,
              path,
              paths,
              {
                id: nodeId.phase(outcome.target_phase),
                handle: `back-${take(backUse, outcome.target_phase)}`,
                kind: "return",
              },
              "down",
            ),
          );
        } else if (
          (outcome.effect === "stop" || outcome.effect === "complete") &&
          outcome.end_state &&
          endKeys.has(outcome.end_state)
        ) {
          const stop = outcome.effect === "stop";
          edges.push(
            outcomeEdge(
              cp,
              phase.key,
              outcome,
              path,
              paths,
              {
                id: nodeId.end(outcome.end_state),
                handle: stop ? `top-${take(topUse, outcome.end_state)}` : "in",
                kind: stop ? "stop" : "complete",
              },
              stop ? "down" : "out",
            ),
          );
        }
      });
    });
  });

  return { layout, nodes, edges };
}

/** Node ids in the order a project meets them, for keyboard movement. */
export function flowOrder(def: MethodDefinition): string[] {
  const ids: string[] = [];
  for (const phase of def.phases) {
    ids.push(nodeId.phase(phase.key));
    for (const item of phaseSequence(phase)) {
      ids.push(
        item.kind === "step"
          ? nodeId.step(item.key)
          : nodeId.checkpoint(item.key),
      );
    }
  }
  for (const end of def.end_states ?? []) ids.push(nodeId.end(end.key));
  return ids;
}

/**
 * The node or edge id an issue path points at, trimming trailing segments
 * until something with a node is found.
 */
export function selectionForPath(
  def: MethodDefinition,
  path: string,
): { type: "node" | "edge"; id: string } | null {
  const segments = path.split(".");
  while (segments.length > 0) {
    const [root, a, kind, b, kind2, c] = segments;
    const index = Number(a);
    if (root === "end_states") {
      const end = def.end_states?.[index];
      if (end) return { type: "node", id: nodeId.end(end.key) };
    } else if (root === "phases") {
      const phase = def.phases[index];
      if (phase) {
        if (segments.length === 2) {
          return { type: "node", id: nodeId.phase(phase.key) };
        }
        if (kind === "steps") {
          const step = phase.steps?.[Number(b)];
          if (step) return { type: "node", id: nodeId.step(step.key) };
        }
        if (kind === "checkpoints") {
          const cp = phase.checkpoints?.[Number(b)];
          if (cp && kind2 === "outcomes") {
            const outcome = cp.outcomes?.[Number(c)];
            if (outcome && segments.length === 6) {
              return { type: "edge", id: edgeId(cp.key, outcome.key) };
            }
          }
          if (cp) return { type: "node", id: nodeId.checkpoint(cp.key) };
        }
      }
    }
    segments.pop();
  }
  return null;
}

export type Removal = { ref: ListRef; key: string; name: string };

/** What the Delete key removes for a selected node or edge, if anything. */
export function removalFor(
  def: MethodDefinition,
  selection: { type: "node" | "edge"; id: string } | null,
): Removal | null {
  if (!selection) return null;
  if (selection.type === "edge") {
    const [, cpKey, outcomeKey] = selection.id.split(":");
    for (const phase of def.phases) {
      const cp = phase.checkpoints?.find((c) => c.key === cpKey);
      const outcome = cp?.outcomes?.find((o) => o.key === outcomeKey);
      if (cp && outcome) {
        return {
          ref: REFS.outcomes(phase.key, cp.key),
          key: outcome.key,
          name: outcome.label,
        };
      }
    }
    return null;
  }
  const parsed = parseNodeId(selection.id);
  if (!parsed) return null;
  if (parsed.kind === "phase") {
    const phase = def.phases.find((p) => p.key === parsed.key);
    return phase
      ? { ref: REFS.phases, key: phase.key, name: phase.label }
      : null;
  }
  if (parsed.kind === "end") {
    const end = def.end_states?.find((e) => e.key === parsed.key);
    return end ? { ref: REFS.endStates, key: end.key, name: end.label } : null;
  }
  for (const phase of def.phases) {
    if (parsed.kind === "step") {
      const step = phase.steps?.find((s) => s.key === parsed.key);
      if (step) {
        return {
          ref: REFS.steps(phase.key),
          key: step.key,
          name: step.label,
        };
      }
    } else {
      const cp = phase.checkpoints?.find((c) => c.key === parsed.key);
      if (cp) {
        return {
          ref: REFS.checkpoints(phase.key),
          key: cp.key,
          name: cp.label,
        };
      }
    }
  }
  return null;
}
