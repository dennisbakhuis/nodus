/** Mapping validation issues to places in the editor. */

import type { Issue, MethodDefinition } from "../../funnel/methodTypes";

export type EditorTab =
  | "flow"
  | "assessments"
  | "fields"
  | "roles"
  | "authorities"
  | "tracks"
  | "intake"
  | "settings";

export const TABS: { id: EditorTab; label: string }[] = [
  { id: "flow", label: "Flow" },
  { id: "assessments", label: "Self-assessments" },
  { id: "fields", label: "Fields" },
  { id: "roles", label: "Roles and RACI" },
  { id: "authorities", label: "Authorities" },
  { id: "tracks", label: "Tracks and paths" },
  { id: "intake", label: "Intake" },
  { id: "settings", label: "Settings" },
];

export type IssueTarget = {
  tab: EditorTab;
  open: string[];
  domPath: string;
};

type Obj = Record<string, unknown>;

function tabFor(segments: string[]): EditorTab {
  const [first, , third] = segments;
  switch (first) {
    case "phases":
      return third === "raci" ? "roles" : "flow";
    case "end_states":
      return "flow";
    case "questionnaires":
      return "assessments";
    case "fields":
      return "fields";
    case "roles":
      return "roles";
    case "authorities":
      return "authorities";
    case "tracks":
    case "path_groups":
      return "tracks";
    case "intake":
      return "intake";
    default:
      return "settings";
  }
}

/** Identifier of a collapsible element of the editor. */
export const openId = {
  phase: (key: string) => `phase:${key}`,
  step: (key: string) => `step:${key}`,
  checkpoint: (key: string) => `cp:${key}`,
  questionnaire: (key: string) => `q:${key}`,
  question: (questionnaire: string, key: string) =>
    `qq:${questionnaire}/${key}`,
  field: (key: string) => `field:${key}`,
  group: (key: string) => `group:${key}`,
};

function openIds(def: MethodDefinition, segments: string[]): string[] {
  const ids: string[] = [];
  let node: unknown = def;
  let questionnaire = "";
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i] as string;
    const next = (node as Obj | undefined)?.[segment];
    if (Array.isArray(next)) {
      const index = Number(segments[i + 1]);
      const item = next[index] as Obj | undefined;
      if (!item) break;
      const key = String(item.key);
      if (segment === "phases") ids.push(openId.phase(key));
      if (segment === "steps") ids.push(openId.step(key));
      if (segment === "checkpoints") ids.push(openId.checkpoint(key));
      if (segment === "questionnaires") {
        questionnaire = key;
        ids.push(openId.questionnaire(key));
      }
      if (segment === "questions" && questionnaire) {
        ids.push(openId.question(questionnaire, key));
      }
      if (segment === "fields") ids.push(openId.field(key));
      if (segment === "path_groups") ids.push(openId.group(key));
      node = item;
      i += 1;
    } else {
      node = next;
    }
  }
  return ids;
}

/** Where an issue's dotted path points: tab, what to open, element to find. */
export function issueTarget(def: MethodDefinition, path: string): IssueTarget {
  const segments = path === "" ? [] : path.split(".");
  return {
    tab: tabFor(segments),
    open: openIds(def, segments),
    domPath: path,
  };
}

/** Every path prefix that has an issue, with the worst severity under it. */
export function markIndex(issues: Issue[]): Map<string, "error" | "warning"> {
  const marks = new Map<string, "error" | "warning">();
  for (const issue of issues) {
    if (issue.path === "") continue;
    const segments = issue.path.split(".");
    for (let n = 1; n <= segments.length; n += 1) {
      const prefix = segments.slice(0, n).join(".");
      if (issue.severity === "error" || !marks.has(prefix)) {
        marks.set(prefix, issue.severity);
      }
    }
  }
  return marks;
}

/** The nearest element in the page for a path, trimming trailing segments. */
export function findElement(
  root: ParentNode,
  path: string,
): HTMLElement | null {
  const segments = path.split(".");
  while (segments.length > 0) {
    const found = root.querySelector<HTMLElement>(
      `[data-path="${segments.join(".")}"]`,
    );
    if (found) return found;
    segments.pop();
  }
  return null;
}
