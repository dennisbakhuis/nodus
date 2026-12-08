import type {
  MigrationMapping,
  MigrationNeed,
  MigrationNeeds,
  MigrationPreview,
} from "../../funnel/methodTypes";

export const CLEAR_VALUE = "__clear__";

export type NeedKind = keyof MigrationNeeds;

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function waitingIdentifiers(preview: MigrationPreview): Set<string> {
  return new Set(preview.waiting.map((w) => w.identifier));
}

/** Needs that at least one non-waiting project depends on. */
export function requiredNeeds(preview: MigrationPreview): MigrationNeeds {
  const waiting = waitingIdentifiers(preview);
  const keep = (needs: MigrationNeed[]) =>
    needs.filter((n) => n.projects.some((id) => !waiting.has(id)));
  return {
    phases: keep(preview.needs.phases),
    tracks: keep(preview.needs.tracks),
    paths: keep(preview.needs.paths),
  };
}

export function isMapped(
  kind: NeedKind,
  need: MigrationNeed,
  mapping: MigrationMapping,
): boolean {
  const table = mapping[kind] as Record<string, unknown> | undefined;
  if (!table) return false;
  return (
    Object.prototype.hasOwnProperty.call(table, need.key) &&
    table[need.key] !== undefined
  );
}

/** Required needs that the mapping does not cover yet. */
export function missingNeeds(
  preview: MigrationPreview,
  mapping: MigrationMapping,
): MigrationNeeds {
  const required = requiredNeeds(preview);
  const open = (kind: NeedKind) =>
    required[kind].filter((n) => !isMapped(kind, n, mapping));
  return {
    phases: open("phases"),
    tracks: open("tracks"),
    paths: open("paths"),
  };
}

export function countNeeds(needs: MigrationNeeds): number {
  return needs.phases.length + needs.tracks.length + needs.paths.length;
}

export function describeNeed(kind: NeedKind, need: MigrationNeed): string {
  const noun =
    kind === "phases" ? "Phase" : kind === "tracks" ? "Track" : "Path";
  const who = need.projects.length > 0 ? ` (${need.projects.join(", ")})` : "";
  return `${noun} "${need.label}"${who}`;
}

export function summaryLine(preview: MigrationPreview): string {
  const moving = preview.would_move.length;
  const waiting = preview.waiting.length;
  const parts = [
    `${plural(moving, "project")} ${moving === 1 ? "moves" : "move"}`,
  ];
  if (waiting > 0) {
    parts.push(
      `${waiting} stay${waiting === 1 ? "s" : ""} on version ${preview.from_version ?? "?"} until their open checkpoint closes`,
    );
  }
  parts.push("stopped and completed projects are never moved");
  return parts.join("; ");
}

/** Narrows a version preview to one project. */
export function scopeToProject(
  preview: MigrationPreview,
  identifier: string,
): MigrationPreview {
  const only = (needs: MigrationNeed[]) =>
    needs
      .filter((n) => n.projects.includes(identifier))
      .map((n) => ({ ...n, projects: [identifier] }));
  return {
    ...preview,
    candidates: 1,
    would_move: preview.would_move.filter((id) => id === identifier),
    waiting: preview.waiting.filter((w) => w.identifier === identifier),
    needs: {
      phases: only(preview.needs.phases),
      tracks: only(preview.needs.tracks),
      paths: only(preview.needs.paths),
    },
    fields_set_aside: only(preview.fields_set_aside),
  };
}
