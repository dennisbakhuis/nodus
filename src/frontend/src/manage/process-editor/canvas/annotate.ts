/**
 * What the diagram shows on top of the method: issue counts, changes since
 * the published version and which elements a track or route filter dims.
 */

import { elementApplies } from "../../../funnel/methodLayout";
import type {
  ComparisonChange,
  Issue,
  MethodDefinition,
} from "../../../funnel/methodTypes";
import { issueTarget } from "../issues";
import { nodeId, selectionForPath } from "./model";

export type IssueCount = {
  errors: number;
  warnings: number;
};

export type ChangeMark = "new" | "changed";

/** Issues counted on the node they point at; an outcome counts on its checkpoint. */
export function issueCounts(
  def: MethodDefinition,
  issues: Issue[],
): Map<string, IssueCount> {
  const counts = new Map<string, IssueCount>();
  for (const issue of issues) {
    if (issue.path === "" || issueTarget(def, issue.path).tab !== "flow") {
      continue;
    }
    const found = selectionForPath(def, issue.path);
    if (!found) continue;
    const id =
      found.type === "node"
        ? found.id
        : nodeId.checkpoint(found.id.split(":")[1] ?? "");
    const count = counts.get(id) ?? { errors: 0, warnings: 0 };
    if (issue.severity === "error") count.errors += 1;
    else count.warnings += 1;
    counts.set(id, count);
  }
  return counts;
}

/** Words for an issue count, such as "2 errors, 1 warning". */
export function issueWords(count: IssueCount): string {
  const parts: string[] = [];
  if (count.errors > 0) {
    parts.push(`${count.errors} error${count.errors === 1 ? "" : "s"}`);
  }
  if (count.warnings > 0) {
    parts.push(`${count.warnings} warning${count.warnings === 1 ? "" : "s"}`);
  }
  return parts.join(", ");
}

function mark(
  marks: Map<string, ChangeMark>,
  id: string,
  value: ChangeMark,
): void {
  if (marks.get(id) === "new") return;
  marks.set(id, value);
}

/**
 * New and changed nodes from the comparison with the published version.
 *
 * Comparison paths name elements by key, for example
 * `phases.ideation.checkpoints.ideation-decision.outcomes.go`. Removed
 * elements have no node and are not marked.
 */
export function changeMarks(
  changes: ComparisonChange[],
): Map<string, ChangeMark> {
  const marks = new Map<string, ChangeMark>();
  for (const change of changes) {
    if (change.kind.endsWith("_removed")) continue;
    const [root, key, kind, inner, ...rest] = change.path.split(".");
    if (!key) continue;
    if (root === "end_states") {
      const added = change.kind === "end_state_added";
      mark(marks, nodeId.end(key), added ? "new" : "changed");
      continue;
    }
    if (root !== "phases") continue;
    if ((kind === "steps" || kind === "checkpoints") && inner) {
      const id =
        kind === "steps" ? nodeId.step(inner) : nodeId.checkpoint(inner);
      const added =
        rest.length === 0 &&
        (change.kind === "step_added" || change.kind === "checkpoint_added");
      mark(marks, id, added ? "new" : "changed");
      continue;
    }
    const added =
      kind === undefined &&
      (change.kind === "phase_added" || change.kind === "phase_inserted");
    mark(marks, nodeId.phase(key), added ? "new" : "changed");
  }
  return marks;
}

export type Highlight =
  | { kind: "track"; key: string }
  | { kind: "path"; group: string; key: string }
  | null;

/** The choices of the track and route filter; empty when the method has none. */
export function highlightOptions(
  def: MethodDefinition,
): { value: string; label: string }[] {
  const tracks = (def.tracks ?? []).map((t) => ({
    value: `track:${t.key}`,
    label: `Track: ${t.label}`,
  }));
  const paths = (def.path_groups ?? []).flatMap((g) =>
    g.paths.map((p) => ({
      value: `path:${g.key}:${p.key}`,
      label: `Route: ${g.label}: ${p.label}`,
    })),
  );
  return [...tracks, ...paths];
}

/** Parse a filter choice made with `highlightOptions`. */
export function parseHighlight(value: string): Highlight {
  const [kind, a, b] = value.split(":");
  if (kind === "track" && a) return { kind: "track", key: a };
  if (kind === "path" && a && b) return { kind: "path", group: a, key: b };
  return null;
}

/** Ids of the steps and checkpoints that do not apply on the chosen track or route. */
export function dimmedNodes(
  def: MethodDefinition,
  highlight: Highlight,
): Set<string> {
  const dimmed = new Set<string>();
  if (!highlight) return dimmed;
  const selection =
    highlight.kind === "track"
      ? { track: highlight.key }
      : { paths: { [highlight.group]: highlight.key } };
  for (const phase of def.phases) {
    for (const step of phase.steps ?? []) {
      if (!elementApplies(step, def, selection)) {
        dimmed.add(nodeId.step(step.key));
      }
    }
    for (const cp of phase.checkpoints ?? []) {
      if (!elementApplies(cp, def, selection)) {
        dimmed.add(nodeId.checkpoint(cp.key));
      }
    }
  }
  return dimmed;
}
