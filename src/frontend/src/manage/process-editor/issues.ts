/** Mapping validation issues to places in the editor. */

import type { Issue, MethodDefinition } from "../../funnel/methodTypes";

export type EditorTab =
  | "overview"
  | "flow"
  | "assessments"
  | "fields"
  | "roles"
  | "authorities"
  | "tracks"
  | "intake"
  | "settings";

export const TABS: { id: EditorTab; label: string }[] = [
  { id: "overview", label: "Overview" },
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
  const [first, second, third] = segments;
  switch (first) {
    case "meta":
      return second === "overview" || second === "editor_note"
        ? "overview"
        : "settings";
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

/** The worst severity of the issues on each tab. */
export function tabMarks(
  def: MethodDefinition,
  issues: Issue[],
): Map<EditorTab, "error" | "warning"> {
  const map = new Map<EditorTab, "error" | "warning">();
  for (const issue of issues) {
    const tabId = tabFor(issue.path === "" ? [] : issue.path.split("."));
    if (issue.severity === "error" || !map.has(tabId)) {
      map.set(tabId, issue.severity);
    }
  }
  return map;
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

/** Identifier of the collapsed help input of the element with this key. */
export function helpId(key: string): string {
  return `help:${key}`;
}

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
      if (segment === "help" && node && typeof node === "object") {
        const owner = (node as Obj).key;
        if (typeof owner === "string") ids.push(helpId(owner));
      }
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

const NOUNS: Record<string, string> = {
  phases: "phase",
  steps: "step",
  checkpoints: "checkpoint",
  outcomes: "outcome",
  questionnaires: "self-assessment",
  questions: "question",
  sections: "section",
  authorities: "authority",
  tracks: "track",
  path_groups: "decision",
  paths: "path",
  roles: "role",
  fields: "field",
  end_states: "end state",
  deliverables: "deliverable",
  criteria: "criterion",
  options: "option",
  rules: "rule",
  results: "result",
};

const LEAVES: Record<string, string> = {
  help: "help text",
  editor_note: "note for editors",
  overview: "overview",
  description: "description",
};

const MAX_LABEL = 48;

function shorten(text: string): string {
  return text.length > MAX_LABEL ? `${text.slice(0, MAX_LABEL - 1)}…` : text;
}

function itemName(item: Obj): string {
  const name = item.label ?? item.text ?? item.key;
  return typeof name === "string" ? shorten(name) : "";
}

function pickItem(
  list: unknown[],
  segment: string,
): { item: Obj; index: number } | null {
  const byKey = list.findIndex(
    (x) => typeof x === "object" && x !== null && (x as Obj).key === segment,
  );
  const index =
    byKey >= 0 ? byKey : /^\d+$/.test(segment) ? Number(segment) : -1;
  const item = list[index];
  return item && typeof item === "object" ? { item: item as Obj, index } : null;
}

/**
 * A path into the definition in words, such as
 * "Phase 2 Exploration › checkpoint Way forward decision".
 *
 * Segments may be list positions (validation issues) or element keys
 * (comparison changes). Elements that no longer exist are shown by key.
 */
export function describeLocation(def: MethodDefinition, path: string): string {
  if (path === "") return "The method";
  const segments = path.split(".");
  const parts: string[] = [];
  let node: unknown = def;
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i] as string;
    if (segment === "meta") {
      parts.push("Method settings");
      node = def.meta;
      continue;
    }
    if (segment === "intake" && node === def) {
      parts.push("Intake");
      node = def.intake;
      continue;
    }
    if (segment === "settings" && node === def) {
      parts.push("Settings");
      node = def.settings;
      continue;
    }
    const next = (node as Obj | undefined)?.[segment];
    if (Array.isArray(next)) {
      const noun = NOUNS[segment] ?? segment;
      const owner = segments[i + 1];
      const found = owner === undefined ? null : pickItem(next, owner);
      if (found) {
        const name = itemName(found.item);
        parts.push(
          segment === "phases"
            ? `phase ${found.index + 1} ${name}`
            : `${noun} ${name}`,
        );
        node = found.item;
      } else if (owner !== undefined) {
        parts.push(`${noun} ${shorten(owner)}`);
        node = undefined;
      }
      i += 1;
      continue;
    }
    if (segment in LEAVES && i === segments.length - 1) {
      parts.push(LEAVES[segment] as string);
    }
    node = next;
  }
  const text = parts.join(" › ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The message of a comparison change, with the raw path replaced by words. */
export function describeChange(change: {
  path: string;
  message: string;
  kind: string;
}): string {
  const leaf = change.path.split(".").pop();
  if (change.kind === "text_changed") {
    if (leaf === "help") return "Help text changed.";
    if (leaf === "editor_note") return "Note for editors changed.";
    if (leaf === "overview") return "The overview of the method changed.";
  }
  return change.message;
}
