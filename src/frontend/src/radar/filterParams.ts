/**
 * Filter state <-> URL search-param serialisation.
 *
 * The URL is the canonical store for filter state, so every surface that shows
 * the whole registry shares one encoding: a link copied out of the list opens
 * the same selection in the tree. Extracted from ListPage, which was its only
 * caller until the tree view arrived.
 */

import {
  appendStringList,
  parseBoolean,
  parseEnum,
  parseEnumList,
  parseNumber,
  parseString,
  parseStringList,
  setBoolean,
  setEnum,
  setNumber,
  setString,
} from "../shared/urlFilters";
import type {
  FilterState,
  MovementStatus,
  RegistryStatusName,
  RingName,
} from "./types";

/** Every registry status, for callers that must see the whole population. */
export const ALL_REGISTRY_STATUSES: RegistryStatusName[] = [
  "On Radar",
  "Backlog",
  "Adopted",
  "Archive",
];

const DEFAULT_LIST_REGISTRY_STATUSES: RegistryStatusName[] = ["On Radar"];
const REGISTRY_STATUS_VALUES = ALL_REGISTRY_STATUSES;

export function filtersFromParams(
  params: URLSearchParams,
  isWriter: boolean,
): FilterState {
  const registryStatuses = parseEnumList(
    params,
    "status",
    REGISTRY_STATUS_VALUES,
  );
  return {
    segments: parseStringList(params, "segment"),
    rings: parseStringList(params, "ring") as RingName[],
    movements: parseStringList(params, "movement") as MovementStatus[],
    search: parseString(params, "search"),
    strategicRelevance: parseStringList(params, "sr"),
    minTrl: parseNumber(params, "min_trl"),
    maxTrl: parseNumber(params, "max_trl"),
    registryStatuses:
      registryStatuses.length > 0
        ? registryStatuses
        : DEFAULT_LIST_REGISTRY_STATUSES,
    hasFactsheet: parseBoolean(params, "has_factsheet"),
    hasPeerRefs: parseBoolean(params, "has_peer_refs"),
    timeToMainstream: parseStringList(params, "ttm"),
    personIds: parseStringList(params, "person"),
    visibility:
      parseEnum(params, "vis", ["private", "all"] as const) ??
      (isWriter ? "public" : "all"),
    groupIds: parseStringList(params, "group"),
    hasActiveProjects: parseBoolean(params, "has_active_projects"),
  };
}

export function filtersToParams(filters: FilterState): URLSearchParams {
  const p = new URLSearchParams();
  appendStringList(p, "segment", filters.segments);
  appendStringList(p, "ring", filters.rings);
  appendStringList(p, "movement", filters.movements);
  setString(p, "search", filters.search);
  appendStringList(p, "sr", filters.strategicRelevance);
  setNumber(p, "min_trl", filters.minTrl);
  setNumber(p, "max_trl", filters.maxTrl);
  appendStringList(p, "status", filters.registryStatuses);
  setBoolean(p, "has_factsheet", filters.hasFactsheet);
  setBoolean(p, "has_peer_refs", filters.hasPeerRefs);
  appendStringList(p, "ttm", filters.timeToMainstream);
  appendStringList(p, "person", filters.personIds);
  if (filters.visibility === "private" || filters.visibility === "all") {
    setEnum(p, "vis", filters.visibility);
  }
  appendStringList(p, "group", filters.groupIds);
  setBoolean(p, "has_active_projects", filters.hasActiveProjects ?? null);
  return p;
}
