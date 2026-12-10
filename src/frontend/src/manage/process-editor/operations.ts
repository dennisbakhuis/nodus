/**
 * Pure operations on a method definition for the outline editor.
 *
 * A list is addressed by a `ListRef`: property names alternating with item
 * keys, ending in a property name, for example
 * `["phases", "ideation", "checkpoints", "ideation-decision", "outcomes"]`.
 * Every operation returns a new definition and never mutates its input.
 */

import type {
  CheckpointPosition,
  MethodCheckpoint,
  MethodDefinition,
  MethodIntake,
  MethodOutcome,
  RaciLetter,
} from "../../funnel/methodTypes";
import { uniqueKey } from "./keys";

export type ListRef = string[];
type Obj = Record<string, unknown>;
type Keyed = { key: string };
export type Added = { definition: MethodDefinition; key: string };

const OBJECT_PROPS = new Set(["intake", "form"]);
const GLOBAL_KINDS = new Set([
  "phases",
  "steps",
  "checkpoints",
  "deliverables",
  "paths",
]);
const TEXT_KINDS = new Set(["questions", "intake.questions"]);

export const REFS = {
  phases: ["phases"] as ListRef,
  steps: (phase: string): ListRef => ["phases", phase, "steps"],
  checkpoints: (phase: string): ListRef => ["phases", phase, "checkpoints"],
  outcomes: (phase: string, checkpoint: string): ListRef => [
    "phases",
    phase,
    "checkpoints",
    checkpoint,
    "outcomes",
  ],
  criteria: (phase: string, checkpoint: string): ListRef => [
    "phases",
    phase,
    "checkpoints",
    checkpoint,
    "form",
    "criteria",
  ],
  deliverables: (phase: string, step: string): ListRef => [
    "phases",
    phase,
    "steps",
    step,
    "deliverables",
  ],
  fields: ["fields"] as ListRef,
  options: (field: string): ListRef => ["fields", field, "options"],
  questionnaires: ["questionnaires"] as ListRef,
  questions: (questionnaire: string): ListRef => [
    "questionnaires",
    questionnaire,
    "questions",
  ],
  sections: (questionnaire: string): ListRef => [
    "questionnaires",
    questionnaire,
    "sections",
  ],
  questionOptions: (questionnaire: string, question: string): ListRef => [
    "questionnaires",
    questionnaire,
    "questions",
    question,
    "options",
  ],
  roles: ["roles"] as ListRef,
  authorities: ["authorities"] as ListRef,
  tracks: ["tracks"] as ListRef,
  pathGroups: ["path_groups"] as ListRef,
  paths: (group: string): ListRef => ["path_groups", group, "paths"],
  endStates: ["end_states"] as ListRef,
  intakeQuestions: ["intake", "questions"] as ListRef,
  intakeRules: ["intake", "rules"] as ListRef,
  intakeResults: ["intake", "results"] as ListRef,
};

function listKind(ref: ListRef): string {
  const last = ref[ref.length - 1] ?? "";
  return ref[0] === "intake" ? `intake.${last}` : last;
}

function isList(node: Obj, prop: string): boolean {
  return Array.isArray(node[prop]) || !OBJECT_PROPS.has(prop);
}

function mapAt(node: Obj, ref: ListRef, fn: (list: Obj[]) => Obj[]): Obj {
  const [prop, ...rest] = ref;
  if (prop === undefined) return node;
  if (rest.length === 0) {
    return { ...node, [prop]: fn(((node[prop] as Obj[]) ?? []).slice()) };
  }
  if (!isList(node, prop)) {
    const child = (node[prop] as Obj | undefined) ?? {};
    return { ...node, [prop]: mapAt(child, rest, fn) };
  }
  const [key, ...tail] = rest;
  const list = (node[prop] as Obj[] | undefined) ?? [];
  return {
    ...node,
    [prop]: list.map((item) =>
      item.key === key ? mapAt(item, tail, fn) : item,
    ),
  };
}

function atList(node: Obj, ref: ListRef): Obj[] {
  const [prop, ...rest] = ref;
  if (prop === undefined) return [];
  if (rest.length === 0) return (node[prop] as Obj[] | undefined) ?? [];
  if (!isList(node, prop)) {
    return atList((node[prop] as Obj | undefined) ?? {}, rest);
  }
  const [key, ...tail] = rest;
  const item = ((node[prop] as Obj[] | undefined) ?? []).find(
    (i) => i.key === key,
  );
  return item ? atList(item, tail) : [];
}

function edit(
  def: MethodDefinition,
  ref: ListRef,
  fn: (list: Obj[]) => Obj[],
): MethodDefinition {
  return mapAt(def as unknown as Obj, ref, fn) as unknown as MethodDefinition;
}

/** Items of the list at `ref`, or an empty list when it does not exist. */
export function getList<T = Obj>(def: MethodDefinition, ref: ListRef): T[] {
  return atList(def as unknown as Obj, ref) as unknown as T[];
}

/** Every key that must be unique across the whole method. */
export function globalKeys(def: MethodDefinition): Set<string> {
  const keys = new Set<string>();
  for (const phase of def.phases) {
    keys.add(phase.key);
    for (const step of phase.steps ?? []) {
      keys.add(step.key);
      for (const d of step.deliverables ?? []) keys.add(d.key);
    }
    for (const c of phase.checkpoints ?? []) keys.add(c.key);
  }
  for (const group of def.path_groups ?? []) {
    for (const p of group.paths) keys.add(p.key);
  }
  return keys;
}

/** Key a new item with this label would get in the list at `ref`. */
export function nextKey(
  def: MethodDefinition,
  ref: ListRef,
  label: string,
): string {
  const kind = listKind(ref);
  const taken = GLOBAL_KINDS.has(kind)
    ? globalKeys(def)
    : getList<Keyed>(def, ref).map((i) => i.key);
  return uniqueKey(label, taken, singular(kind));
}

function singular(kind: string): string {
  const names: Record<string, string> = {
    phases: "phase",
    steps: "step",
    checkpoints: "checkpoint",
    outcomes: "outcome",
    deliverables: "deliverable",
    criteria: "criterion",
    fields: "field",
    options: "option",
    questionnaires: "self-assessment",
    questions: "question",
    sections: "section",
    roles: "role",
    authorities: "authority",
    tracks: "track",
    path_groups: "decision",
    paths: "path",
    end_states: "end-state",
    "intake.questions": "question",
    "intake.rules": "rule",
    "intake.results": "result",
  };
  return names[kind] ?? "item";
}

function labelProp(kind: string): "label" | "text" {
  return TEXT_KINDS.has(kind) ? "text" : "label";
}

const DEFAULTS: Record<string, Obj> = {
  phases: {
    description: "",
    group: null,
    raci: {},
    steps: [],
    checkpoints: [],
  },
  steps: { description: "", deliverables: [], fields: [] },
  fields: { type: "text" },
  questionnaires: {
    intro: "",
    sections: [],
    questions: [],
    on_safe: "pass",
    on_flagged: "decide",
  },
  questions: { type: "yes_no", safe: true, required: true },
  authorities: { kind: "team" },
  end_states: { kind: "stopped" },
  deliverables: { kind: "link" },
  "intake.rules": { conditions: [] },
  "intake.results": { kind: "proceed" },
  outcomes: { effect: "advance" },
};

/** Build a new item with a generated key and the defaults of its kind. */
export function makeItem(
  def: MethodDefinition,
  ref: ListRef,
  label: string,
  extra: Obj = {},
): Obj & Keyed {
  const kind = listKind(ref);
  return {
    key: nextKey(def, ref, label),
    [labelProp(kind)]: label,
    ...(DEFAULTS[kind] ?? {}),
    ...extra,
  } as Obj & Keyed;
}

/** Insert an item (with its key already set) into a list. */
export function insertItem(
  def: MethodDefinition,
  ref: ListRef,
  item: Obj & Keyed,
  index?: number,
): MethodDefinition {
  return edit(def, ref, (list) => {
    const at = index === undefined ? list.length : index;
    list.splice(at, 0, item);
    return list;
  });
}

/** Add a new item with a generated key; returns the definition and the key. */
export function addItem(
  def: MethodDefinition,
  ref: ListRef,
  label: string,
  extra: Obj = {},
  index?: number,
): Added {
  const item = makeItem(def, ref, label, extra);
  return { definition: insertItem(def, ref, item, index), key: item.key };
}

/** Change the label (or the text, for questions) of an item; the key stays. */
export function renameItem(
  def: MethodDefinition,
  ref: ListRef,
  key: string,
  label: string,
): MethodDefinition {
  return updateItem(def, ref, key, { [labelProp(listKind(ref))]: label });
}

/**
 * Give an item the key its label would get as a new item.
 *
 * Only for an item nothing refers to yet: references to the old key are not
 * followed. Returns the definition and the key the item has afterwards.
 */
export function rekeyFromLabel(
  def: MethodDefinition,
  ref: ListRef,
  key: string,
): Added {
  const kind = listKind(ref);
  const list = getList<Keyed & Obj>(def, ref);
  const item = list.find((i) => i.key === key);
  if (!item) return { definition: def, key };
  const taken = new Set(
    GLOBAL_KINDS.has(kind) ? globalKeys(def) : list.map((i) => i.key),
  );
  taken.delete(key);
  const next = uniqueKey(
    String(item[labelProp(kind)] ?? ""),
    taken,
    singular(kind),
  );
  if (next === key) return { definition: def, key };
  return {
    definition: edit(def, ref, (items) =>
      items.map((i) => (i.key === key ? { ...i, key: next } : i)),
    ),
    key: next,
  };
}

/** Merge a patch into an item. Keys cannot be patched. */
export function updateItem(
  def: MethodDefinition,
  ref: ListRef,
  key: string,
  patch: Obj,
): MethodDefinition {
  const { key: _ignored, ...safe } = patch;
  void _ignored;
  return edit(def, ref, (list) =>
    list.map((item) => {
      if (item.key !== key) return item;
      const merged: Obj = { ...item, ...safe };
      for (const name of Object.keys(safe)) {
        if (merged[name] === undefined) delete merged[name];
      }
      return merged;
    }),
  );
}

/** Move an item up (-1) or down (1) in its list. */
export function moveItem(
  def: MethodDefinition,
  ref: ListRef,
  key: string,
  delta: number,
): MethodDefinition {
  const list = getList<Keyed>(def, ref);
  const from = list.findIndex((i) => i.key === key);
  if (from < 0) return def;
  return moveItemTo(def, ref, key, from + delta);
}

/** Move an item to an index of its list (clamped). */
export function moveItemTo(
  def: MethodDefinition,
  ref: ListRef,
  key: string,
  index: number,
): MethodDefinition {
  const list = getList<Keyed>(def, ref);
  const from = list.findIndex((i) => i.key === key);
  const to = Math.max(0, Math.min(list.length - 1, index));
  if (from < 0 || from === to) return def;
  return edit(def, ref, (items) => {
    const [item] = items.splice(from, 1);
    if (item) items.splice(to, 0, item);
    return items;
  });
}

function label(item: Obj | undefined, fallback: string): string {
  return String(item?.label ?? item?.text ?? fallback);
}

type Purged = { definition: MethodDefinition; changes: string[] };

/**
 * Remove references to elements that no longer exist.
 *
 * Returns the cleaned definition and a sentence for every reference removed.
 */
export function purgeDangling(input: MethodDefinition): Purged {
  const def = structuredClone(input) as unknown as Obj;
  const changes: string[] = [];
  const list = (name: string): Obj[] => (def[name] as Obj[] | undefined) ?? [];
  const keysOf = (items: Obj[]) => new Set(items.map((i) => String(i.key)));

  const phases = list("phases");
  const phaseKeys = keysOf(phases);
  const steps = phases.flatMap((p) => (p.steps as Obj[] | undefined) ?? []);
  const deliverableKeys = keysOf(
    steps.flatMap((s) => (s.deliverables as Obj[] | undefined) ?? []),
  );
  const fieldKeys = keysOf(list("fields"));
  const questionnaireKeys = keysOf(list("questionnaires"));
  const authorityKeys = keysOf(list("authorities"));
  const roleKeys = keysOf(list("roles"));
  const trackKeys = keysOf(list("tracks"));
  const pathKeys = keysOf(
    list("path_groups").flatMap((g) => (g.paths as Obj[] | undefined) ?? []),
  );
  const endStateKeys = keysOf(list("end_states"));

  function filterKeys(
    owner: Obj,
    prop: string,
    valid: Set<string>,
    message: (key: string) => string,
  ) {
    const current = owner[prop] as string[] | null | undefined;
    if (!Array.isArray(current)) return;
    const kept = current.filter((k) => valid.has(k));
    if (kept.length === current.length) return;
    for (const k of current) if (!valid.has(k)) changes.push(message(k));
    if (kept.length === 0 && (prop === "tracks" || prop === "paths")) {
      delete owner[prop];
    } else {
      owner[prop] = kept;
    }
  }

  for (const field of list("fields")) {
    const from = field.required_from_phase as string | null | undefined;
    if (from && !phaseKeys.has(from)) {
      changes.push(
        `Field "${label(field, "")}" was required from a phase that is removed`,
      );
      field.required_from_phase = null;
    }
  }
  for (const authority of list("authorities")) {
    const role = authority.role_key as string | null | undefined;
    if (role && !roleKeys.has(role)) {
      changes.push(`Authority "${label(authority, "")}" uses this role`);
      authority.role_key = null;
    }
  }

  for (const phase of phases) {
    const where = `in phase "${label(phase, "")}"`;
    const raci = phase.raci as Record<string, string> | undefined;
    if (raci) {
      for (const role of Object.keys(raci)) {
        if (!roleKeys.has(role)) {
          changes.push(`The RACI ${where} lists this role`);
          delete raci[role];
        }
      }
    }
    for (const step of (phase.steps as Obj[] | undefined) ?? []) {
      const name = `step "${label(step, "")}" ${where}`;
      filterKeys(
        step,
        "fields",
        fieldKeys,
        () => `The ${name} asks this field`,
      );
      filterKeys(
        step,
        "tracks",
        trackKeys,
        () => `The ${name} is limited to this track`,
      );
      filterKeys(
        step,
        "paths",
        pathKeys,
        () => `The ${name} is limited to this path`,
      );
    }
    const stepKeys = keysOf((phase.steps as Obj[] | undefined) ?? []);
    for (const cp of (phase.checkpoints as Obj[] | undefined) ?? []) {
      const name = `checkpoint "${label(cp, "")}" ${where}`;
      const position = cp.position as CheckpointPosition | undefined;
      if (
        position &&
        typeof position === "object" &&
        !stepKeys.has(position.after_step)
      ) {
        changes.push(
          `The ${name} sits after this step; it moves to the phase end`,
        );
        cp.position = "phase_end";
      }
      const form = cp.form as Obj | undefined;
      if (form) {
        filterKeys(
          form,
          "questionnaires",
          questionnaireKeys,
          () => `The ${name} asks this self-assessment`,
        );
        filterKeys(
          form,
          "fields",
          fieldKeys,
          () => `The ${name} asks this field`,
        );
        filterKeys(
          form,
          "deliverables",
          deliverableKeys,
          () => `The ${name} asks this deliverable`,
        );
      }
      filterKeys(
        cp,
        "authorities",
        authorityKeys,
        () => `The ${name} is decided by this authority`,
      );
      filterKeys(
        cp,
        "tracks",
        trackKeys,
        () => `The ${name} is limited to this track`,
      );
      filterKeys(
        cp,
        "paths",
        pathKeys,
        () => `The ${name} is limited to this path`,
      );
      for (const outcome of (cp.outcomes as Obj[] | undefined) ?? []) {
        const oname = `Outcome "${label(outcome, "")}" of the ${name}`;
        const target = outcome.target_phase as string | null | undefined;
        if (target && !phaseKeys.has(target)) {
          changes.push(`${oname} returns to this phase`);
          outcome.target_phase = null;
        }
        const end = outcome.end_state as string | null | undefined;
        if (end && !endStateKeys.has(end)) {
          changes.push(`${oname} ends in this end state`);
          outcome.end_state = null;
        }
        const path = outcome.sets_path as string | null | undefined;
        if (path && !pathKeys.has(path)) {
          changes.push(`${oname} sets this path`);
          outcome.sets_path = null;
        }
      }
    }
  }

  for (const q of list("questionnaires")) {
    const name = `self-assessment "${label(q, "")}"`;
    const authority = q.authority as string | null | undefined;
    if (authority && !authorityKeys.has(authority)) {
      changes.push(`The ${name} is reviewed by this authority`);
      q.authority = null;
    }
    filterKeys(
      q,
      "always_review",
      authorityKeys,
      () => `The ${name} is always reviewed by this authority`,
    );
    const sectionKeys = keysOf((q.sections as Obj[] | undefined) ?? []);
    for (const question of (q.questions as Obj[] | undefined) ?? []) {
      const qname = `Question "${label(question, "")}" of the ${name}`;
      const qa = question.authority as string | null | undefined;
      if (qa && !authorityKeys.has(qa)) {
        changes.push(`${qname} is reviewed by this authority`);
        question.authority = null;
      }
      const section = question.section as string | null | undefined;
      if (section && !sectionKeys.has(section)) {
        changes.push(`${qname} sits in this section`);
        question.section = null;
      }
      if (Array.isArray(question.safe)) {
        const optionKeys = keysOf(
          (question.options as Obj[] | undefined) ?? [],
        );
        question.safe = (question.safe as string[]).filter((k) =>
          optionKeys.has(k),
        );
      }
    }
  }

  const intake = def.intake as Obj | undefined;
  if (intake) {
    const questionKeys = keysOf((intake.questions as Obj[] | undefined) ?? []);
    const resultKeys = keysOf((intake.results as Obj[] | undefined) ?? []);
    for (const rule of (intake.rules as Obj[] | undefined) ?? []) {
      const name = `Triage rule "${label(rule, "")}"`;
      const conditions = (rule.conditions as Obj[] | undefined) ?? [];
      const kept = conditions.filter((c) =>
        questionKeys.has(String(c.question)),
      );
      if (kept.length !== conditions.length) {
        changes.push(`${name} has a condition on this question`);
        rule.conditions = kept;
      }
      const minYes = rule.min_yes as Obj | null | undefined;
      if (minYes) {
        filterKeys(
          minYes,
          "questions",
          questionKeys,
          () => `${name} counts this question`,
        );
      }
      const result = rule.result as string | undefined;
      if (result && !resultKeys.has(result)) {
        changes.push(`${name} points to this result`);
        rule.result = "";
      }
    }
    for (const result of (intake.results as Obj[] | undefined) ?? []) {
      const name = `Triage result "${label(result, "")}"`;
      const track = result.track as string | null | undefined;
      if (track && !trackKeys.has(track)) {
        changes.push(`${name} enters this track`);
        result.track = null;
      }
      filterKeys(
        result,
        "tracks",
        trackKeys,
        () => `${name} creates a project on this track`,
      );
    }
  }

  return { definition: def as unknown as MethodDefinition, changes };
}

/**
 * Remove an item and everything inside it, then clean up the references to
 * it (and to what was inside it) elsewhere in the method.
 */
export function removeItem(
  def: MethodDefinition,
  ref: ListRef,
  key: string,
): MethodDefinition {
  const removed = edit(def, ref, (list) => list.filter((i) => i.key !== key));
  return purgeDangling(removed).definition;
}

/**
 * Sentences describing what depends on an item, for the confirmation shown
 * before it is removed.
 */
export function describeRemoval(
  def: MethodDefinition,
  ref: ListRef,
  key: string,
): string[] {
  const existing = new Set(purgeDangling(def).changes);
  const removed = edit(def, ref, (list) => list.filter((i) => i.key !== key));
  const lines = purgeDangling(removed).changes.filter((c) => !existing.has(c));
  const item = getList(def, ref).find((i) => i.key === key);
  const inner: string[] = [];
  const kind = listKind(ref);
  if (kind === "phases") {
    const steps = ((item?.steps as unknown[]) ?? []).length;
    const checkpoints = ((item?.checkpoints as unknown[]) ?? []).length;
    if (steps + checkpoints > 0) {
      inner.push(
        `It contains ${steps} step${steps === 1 ? "" : "s"} and ${checkpoints} checkpoint${checkpoints === 1 ? "" : "s"}, which are removed with it`,
      );
    }
  }
  if (kind === "steps") {
    const n = ((item?.deliverables as unknown[]) ?? []).length;
    if (n > 0)
      inner.push(
        `Its ${n} deliverable${n === 1 ? "" : "s"} are removed with it`,
      );
  }
  if (kind === "questionnaires") {
    const n = ((item?.questions as unknown[]) ?? []).length;
    if (n > 0)
      inner.push(`Its ${n} question${n === 1 ? "" : "s"} are removed with it`);
  }
  if (kind === "path_groups") {
    const n = ((item?.paths as unknown[]) ?? []).length;
    if (n > 0)
      inner.push(`Its ${n} path${n === 1 ? "" : "s"} are removed with it`);
  }
  return [...inner, ...lines];
}

export function addPhase(def: MethodDefinition, text: string, index?: number) {
  return addItem(def, REFS.phases, text, {}, index);
}
export function addStep(def: MethodDefinition, phase: string, text: string) {
  return addItem(def, REFS.steps(phase), text);
}
export function addCheckpoint(
  def: MethodDefinition,
  phase: string,
  text: string,
  extra: Partial<MethodCheckpoint> = {},
) {
  return addItem(def, REFS.checkpoints(phase), text, {
    rule: "authority_decides",
    position: "phase_end",
    authorities: [],
    outcomes: [],
    ...extra,
  });
}
export function addOutcome(
  def: MethodDefinition,
  phase: string,
  checkpoint: string,
  text: string,
  extra: Partial<MethodOutcome> = {},
) {
  return addItem(def, REFS.outcomes(phase, checkpoint), text, extra);
}
export function addField(def: MethodDefinition, text: string) {
  return addItem(def, REFS.fields, text);
}
export function addQuestionnaire(def: MethodDefinition, text: string) {
  return addItem(def, REFS.questionnaires, text);
}
export function addQuestion(
  def: MethodDefinition,
  questionnaire: string,
  text: string,
) {
  return addItem(def, REFS.questions(questionnaire), text);
}
export function addRole(def: MethodDefinition, text: string) {
  return addItem(def, REFS.roles, text);
}
export function addAuthority(def: MethodDefinition, text: string) {
  return addItem(def, REFS.authorities, text);
}
export function addTrack(def: MethodDefinition, text: string) {
  return addItem(def, REFS.tracks, text);
}
export function addPathGroup(def: MethodDefinition, text: string) {
  return addItem(def, REFS.pathGroups, text, { paths: [] });
}
export function addPath(def: MethodDefinition, group: string, text: string) {
  return addItem(def, REFS.paths(group), text);
}
export function addEndState(
  def: MethodDefinition,
  text: string,
  kind: "stopped" | "completed" = "stopped",
) {
  return addItem(def, REFS.endStates, text, { kind });
}
export function addIntakeQuestion(def: MethodDefinition, text: string) {
  return addItem(def, REFS.intakeQuestions, text);
}
export function addIntakeRule(
  def: MethodDefinition,
  text: string,
  index?: number,
) {
  return addItem(def, REFS.intakeRules, text, { result: "" }, index);
}

export const INTAKE_DEFAULTS = {
  mode: "validated",
  who_may_start: "reader",
} as const;

/**
 * Set how a project starts or who may start one.
 *
 * Returns the same definition when the value already holds, so choosing the
 * default on a method without intake adds nothing and is not a change.
 */
export function setIntakeSetting<K extends keyof typeof INTAKE_DEFAULTS>(
  def: MethodDefinition,
  name: K,
  value: NonNullable<MethodIntake[K]>,
): MethodDefinition {
  const current = def.intake?.[name] ?? INTAKE_DEFAULTS[name];
  if (current === value) return def;
  return { ...def, intake: { ...def.intake, [name]: value } };
}

/** Set or clear one role's RACI letter in a phase. */
export function setRaci(
  def: MethodDefinition,
  phase: string,
  role: string,
  letter: RaciLetter | null,
): MethodDefinition {
  const current = def.phases.find((p) => p.key === phase)?.raci ?? {};
  const raci = { ...current };
  if (letter) raci[role] = letter;
  else delete raci[role];
  return updateItem(def, REFS.phases, phase, { raci });
}

/** Put a list of keys into or out of a multi-value property. */
export function toggleKey(
  list: string[] | null | undefined,
  key: string,
  on: boolean,
): string[] {
  const current = list ?? [];
  if (on) return current.includes(key) ? current : [...current, key];
  return current.filter((k) => k !== key);
}

export type SequenceItem =
  | { kind: "step"; key: string }
  | { kind: "checkpoint"; key: string };

/**
 * Steps and checkpoints of a phase in the order a project meets them: a
 * checkpoint placed after a step follows it, phase-end checkpoints come last.
 */
export function phaseSequence(
  phase: import("../../funnel/methodTypes").MethodPhase,
): SequenceItem[] {
  const out: SequenceItem[] = [];
  const checkpoints = phase.checkpoints ?? [];
  const stepKeys = new Set((phase.steps ?? []).map((s) => s.key));
  for (const step of phase.steps ?? []) {
    out.push({ kind: "step", key: step.key });
    for (const cp of checkpoints) {
      if (
        typeof cp.position === "object" &&
        cp.position.after_step === step.key
      ) {
        out.push({ kind: "checkpoint", key: cp.key });
      }
    }
  }
  for (const cp of checkpoints) {
    const orphan =
      typeof cp.position === "object" && !stepKeys.has(cp.position.after_step);
    if (cp.position === undefined || cp.position === "phase_end" || orphan) {
      out.push({ kind: "checkpoint", key: cp.key });
    }
  }
  return out;
}

/**
 * Move a checkpoint to the previous (-1) or next (1) place in its phase:
 * after an earlier or later step, or at the phase end.
 */
export function moveCheckpointPlace(
  def: MethodDefinition,
  phaseKey: string,
  checkpointKey: string,
  delta: -1 | 1,
): MethodDefinition {
  const phase = def.phases.find((p) => p.key === phaseKey);
  const cp = phase?.checkpoints?.find((c) => c.key === checkpointKey);
  if (!phase || !cp) return def;
  const places: CheckpointPosition[] = [
    ...(phase.steps ?? []).map((s) => ({ after_step: s.key })),
    "phase_end",
  ];
  const position = cp.position ?? "phase_end";
  const current = places.findIndex((p) =>
    typeof p === "string"
      ? position === "phase_end"
      : typeof position === "object" && position.after_step === p.after_step,
  );
  const target = places[current + delta];
  if (current < 0 || !target) return def;
  return updateItem(def, REFS.checkpoints(phaseKey), checkpointKey, {
    position: target,
  });
}

/**
 * Move a step to a position in a phase, within its phase or into another.
 *
 * A checkpoint that sat after the step stays in the old phase and moves to
 * its end. `index` counts the steps of the target phase without the moved
 * step; omitted, the step goes last.
 */
export function moveStepToPhase(
  def: MethodDefinition,
  stepKey: string,
  toPhaseKey: string,
  index?: number,
): MethodDefinition {
  const from = def.phases.find((p) =>
    (p.steps ?? []).some((s) => s.key === stepKey),
  );
  const to = def.phases.find((p) => p.key === toPhaseKey);
  const step = from?.steps?.find((s) => s.key === stepKey);
  if (!from || !to || !step) return def;
  if (from === to) {
    const last = (to.steps ?? []).length - 1;
    return moveItemTo(def, REFS.steps(to.key), stepKey, index ?? last);
  }
  const detached = updateItem(def, REFS.phases, from.key, {
    steps: (from.steps ?? []).filter((s) => s.key !== stepKey),
    checkpoints: (from.checkpoints ?? []).map((c) =>
      typeof c.position === "object" && c.position.after_step === stepKey
        ? { ...c, position: "phase_end" }
        : c,
    ),
  });
  return insertItem(
    detached,
    REFS.steps(to.key),
    step as unknown as Obj & Keyed,
    index,
  );
}
