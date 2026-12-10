/**
 * Funnel page state <-> URL search-param serialisation.
 *
 * The URL is the canonical store for the view and the filters, so a link
 * copied from the funnel opens the same selection and Back steps through it.
 */

import {
  buildParams,
  parseBoolean,
  parseEnum,
  parseEnumList,
  parseString,
  parseStringList,
} from "../shared/urlFilters";
import type {
  MyWork,
  ProjectListQuery,
  ProjectSort,
  ProjectSortField,
  ProjectStatus,
} from "./projectTypes";
import type { Proposal } from "./proposalTypes";

export type FunnelView =
  | "my-work"
  | "board"
  | "overview"
  | "all"
  | "decisions"
  | "proposals"
  | "radar";

export const FUNNEL_VIEW_KEYS = [
  "my-work",
  "board",
  "overview",
  "all",
  "decisions",
  "proposals",
  "radar",
] as const;

export const FUNNEL_VIEWS: { key: FunnelView; label: string }[] = [
  { key: "my-work", label: "My work" },
  { key: "board", label: "Funnel board" },
  { key: "overview", label: "Overview" },
  { key: "all", label: "All projects" },
  { key: "decisions", label: "Decisions" },
  { key: "proposals", label: "Proposals" },
];

/** The writer-only view that lists radar and funnel mismatches. */
export const RADAR_LINKS_VIEW = { key: "radar", label: "Radar check" } as const;

/**
 * The process a board opens on when none is chosen: the one with most projects.
 *
 * @param summary - Per-process project totals.
 * @param available - Keys of the processes the user may pick, in display order.
 */
export function pickDefaultMethod(
  summary: { method_key: string; total: number }[],
  available: string[],
): string {
  let best = "";
  let bestTotal = -1;
  for (const key of available) {
    const total = summary.find((m) => m.method_key === key)?.total ?? 0;
    if (total > bestTotal) {
      best = key;
      bestTotal = total;
    }
  }
  return best;
}

/** True for the views that list projects and use the sidebar filters. */
export function isProjectView(view: FunnelView): boolean {
  return view === "board" || view === "all";
}

export type ViewBadges = Partial<Record<FunnelView, number>>;

/** Small counts shown next to the Decisions and Proposals entries. */
export function viewBadges(myWork: MyWork | null): ViewBadges {
  const counts = (myWork?.counts ?? {}) as Partial<
    Record<"decisions_waiting" | "proposals_to_validate", number>
  >;
  return {
    decisions: counts.decisions_waiting ?? 0,
    proposals: counts.proposals_to_validate ?? 0,
  };
}

export const PROJECT_STATUSES: ProjectStatus[] = [
  "planned",
  "active",
  "on_hold",
  "stopped",
  "completed",
];

export const SORT_FIELDS: ProjectSortField[] = [
  "identifier",
  "title",
  "phase",
  "status",
  "created_at",
  "updated_at",
  "last_reviewed_at",
  "due",
  "next_decision_date",
];

export type FunnelFilters = {
  view: FunnelView | null;
  method: string;
  phase: string[];
  status: ProjectStatus[];
  track: string;
  division: string;
  technology: string;
  priority: string[];
  q: string;
  mine: boolean;
  stale: boolean;
  archived: boolean;
  sort: ProjectSort | null;
};

export const EMPTY_FILTERS: FunnelFilters = {
  view: null,
  method: "",
  phase: [],
  status: [],
  track: "",
  division: "",
  technology: "",
  priority: [],
  q: "",
  mine: false,
  stale: false,
  archived: false,
  sort: null,
};

function parseSort(params: URLSearchParams): ProjectSort | null {
  const raw = parseString(params, "sort");
  const field = raw.startsWith("-") ? raw.slice(1) : raw;
  return (SORT_FIELDS as string[]).includes(field)
    ? (raw as ProjectSort)
    : null;
}

/** Read the funnel state from URL params; never throws. */
export function filtersFromParams(params: URLSearchParams): FunnelFilters {
  return {
    view: parseEnum(params, "view", FUNNEL_VIEW_KEYS),
    method: parseString(params, "method"),
    phase: parseStringList(params, "phase"),
    status: parseEnumList(params, "status", PROJECT_STATUSES),
    track: parseString(params, "track"),
    division: parseString(params, "division"),
    technology: parseString(params, "technology"),
    priority: parseStringList(params, "priority"),
    q: parseString(params, "q"),
    mine: parseBoolean(params, "mine") === true,
    stale: parseBoolean(params, "stale") === true,
    archived: parseBoolean(params, "archived") === true,
    sort: parseSort(params),
  };
}

/** Write the funnel state as URL params, leaving out defaults. */
export function filtersToParams(filters: FunnelFilters): URLSearchParams {
  return buildParams({
    view: filters.view,
    method: filters.method,
    phase: filters.phase,
    status: filters.status,
    track: filters.track,
    division: filters.division,
    technology: filters.technology,
    priority: filters.priority,
    q: filters.q,
    mine: filters.mine ? true : null,
    stale: filters.stale ? true : null,
    archived: filters.archived ? true : null,
    sort: filters.sort,
  });
}

/** True when any narrowing filter is set (view and sort do not count). */
export function hasActiveFilters(filters: FunnelFilters): boolean {
  return (
    !!filters.method ||
    filters.phase.length > 0 ||
    filters.status.length > 0 ||
    !!filters.track ||
    !!filters.division ||
    !!filters.technology ||
    filters.priority.length > 0 ||
    !!filters.q ||
    filters.mine ||
    filters.stale ||
    filters.archived
  );
}

/** Reset every narrowing filter but keep the view and the sort. */
export function resetFilters(filters: FunnelFilters): FunnelFilters {
  return { ...EMPTY_FILTERS, view: filters.view, sort: filters.sort };
}

/** The list API query for the current filters. */
export function filtersToQuery(filters: FunnelFilters): ProjectListQuery {
  return {
    method: filters.method || undefined,
    phase: filters.phase.length ? filters.phase : undefined,
    status: filters.status.length ? filters.status : undefined,
    track: filters.track || undefined,
    division: filters.division || undefined,
    technology: filters.technology || undefined,
    priority: filters.priority.length ? filters.priority : undefined,
    q: filters.q || undefined,
    mine: filters.mine || undefined,
    stale: filters.stale || undefined,
    include_archived: filters.archived || undefined,
    sort: filters.sort ?? undefined,
  };
}

/** True when My work holds anything at all. */
export function hasMyWorkContent(data: MyWork | null): boolean {
  if (!data) return false;
  return (
    data.owned.length > 0 ||
    data.editing.length > 0 ||
    data.maintaining.length > 0 ||
    data.actions.length > 0 ||
    data.attention.length > 0 ||
    myDrafts(data).length > 0
  );
}

/** The caller's saved drafts of a project or proposal not yet sent. */
export function myDrafts(data: MyWork | null): Proposal[] {
  return (data?.my_proposals ?? []).filter((p) => p.status === "draft");
}

/** How many of the caller's proposals are open and already sent. */
export function mySentProposals(data: MyWork | null): number {
  return (data?.my_proposals ?? []).filter((p) => p.status !== "draft").length;
}

/**
 * The view to show. An explicit choice in the URL wins; filters imply the
 * table; otherwise My work opens when it has something in it.
 */
export function resolveView(
  filters: FunnelFilters,
  myWork: MyWork | null,
): FunnelView {
  if (filters.view) return filters.view;
  if (hasActiveFilters(filters)) return "all";
  return hasMyWorkContent(myWork) ? "my-work" : "all";
}
