/** Funnel API: innovation projects and the daily loop. */

import { ApiError, request } from "./client";
import { buildAuthHeaders, notifyAuthInvalid } from "../shared/tokenStore";
import type {
  ActionBody,
  AddLinkBody,
  AddRelationBody,
  AddRoleBody,
  CloseActionBody,
  CorrectPhaseBody,
  CreateProjectBody,
  FunnelSummary,
  LinkedProject,
  MyWork,
  PatchActionBody,
  PatchLinkBody,
  PairProjectBody,
  PatchProjectBody,
  PersonOption,
  ProjectCsvExport,
  ProjectDetail,
  ProjectEventsPage,
  ProjectEventsQuery,
  ProjectListQuery,
  ProjectListResponse,
  ProjectTechnologyInput,
  RecordDecisionBody,
  ReplaceRoleBody,
  StrategicPriority,
  StepUpdateBody,
  StopProjectBody,
} from "../funnel/projectTypes";

const BASE = "/api";
const FUNNEL = "/funnel";

function projectPath(identifier: string): string {
  return `${FUNNEL}/projects/${encodeURIComponent(identifier)}`;
}

function post<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method: "POST",
    body: JSON.stringify(body ?? {}),
  });
}

function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/**
 * Build the query string of the project list and CSV export.
 *
 * Empty values, empty arrays and blank strings are omitted. Returns the
 * string without a leading question mark.
 */
export function buildProjectListParams(query: ProjectListQuery): string {
  const params = new URLSearchParams();
  const add = (key: string, value: string | number | boolean | undefined) => {
    if (value === undefined || value === null || value === "") return;
    params.append(key, String(value));
  };
  add("method", query.method?.trim());
  query.phase?.forEach((phase) => add("phase", phase));
  query.status?.forEach((status) => add("status", status));
  add("track", query.track?.trim());
  add("division", query.division?.trim());
  add("technology", query.technology);
  query.priority?.forEach((priority) => add("priority", priority));
  if (query.mine) add("mine", true);
  add("owner", query.owner);
  add("maintainer", query.maintainer);
  if (query.stale) add("stale", true);
  add("q", query.q?.trim());
  if (query.include_archived) add("include_archived", true);
  add("sort", query.sort);
  add("limit", query.limit);
  add("offset", query.offset);
  return params.toString();
}

function withQuery(path: string, query: string): string {
  return query ? `${path}?${query}` : path;
}

export function listProjects(
  query: ProjectListQuery = {},
): Promise<ProjectListResponse> {
  return request<ProjectListResponse>(
    withQuery(`${FUNNEL}/projects`, buildProjectListParams(query)),
  );
}

export async function exportProjectsCsv(
  query: ProjectListQuery = {},
): Promise<ProjectCsvExport> {
  const { limit: _limit, offset: _offset, ...filters } = query;
  const res = await fetch(
    `${BASE}${withQuery(`${FUNNEL}/projects.csv`, buildProjectListParams(filters))}`,
    { headers: buildAuthHeaders() },
  );
  if (res.status === 401) {
    notifyAuthInvalid();
  }
  if (!res.ok) {
    const body = await res.json().catch(() => undefined);
    throw new ApiError(
      res.status,
      `API error ${res.status}: ${res.statusText}`,
      body,
    );
  }
  return { blob: await res.blob(), filename: "projects.csv" };
}

export function createProject(body: CreateProjectBody): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${FUNNEL}/projects`, body);
}

export function getProject(identifier: string): Promise<ProjectDetail> {
  return request<ProjectDetail>(projectPath(identifier));
}

export function patchProject(
  identifier: string,
  body: PatchProjectBody,
): Promise<ProjectDetail> {
  return send<ProjectDetail>("PATCH", projectPath(identifier), body);
}

export function listProjectEvents(
  identifier: string,
  query: ProjectEventsQuery = {},
): Promise<ProjectEventsPage> {
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.append("limit", String(query.limit));
  if (query.offset !== undefined) params.append("offset", String(query.offset));
  return request<ProjectEventsPage>(
    withQuery(`${projectPath(identifier)}/events`, params.toString()),
  );
}

export function addProjectEditor(
  identifier: string,
  userId: string,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/editors`, {
    user_id: userId,
  });
}

export function removeProjectEditor(
  identifier: string,
  userId: string,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "DELETE",
    `${projectPath(identifier)}/editors/${encodeURIComponent(userId)}`,
  );
}

export function transferProjectOwner(
  identifier: string,
  userId: string,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/owner`, {
    user_id: userId,
  });
}

export function addProjectRole(
  identifier: string,
  body: AddRoleBody,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/roles`, body);
}

/**
 * Put someone else in a role assignment, in one step.
 *
 * @param identifier - The project identifier.
 * @param assignmentId - The role assignment to change.
 * @param body - The new holder; `role_key` must be the assignment's role.
 */
export function replaceProjectRole(
  identifier: string,
  assignmentId: string,
  body: ReplaceRoleBody,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "PUT",
    `${projectPath(identifier)}/roles/${encodeURIComponent(assignmentId)}`,
    body,
  );
}

export function removeProjectRole(
  identifier: string,
  assignmentId: string,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "DELETE",
    `${projectPath(identifier)}/roles/${encodeURIComponent(assignmentId)}`,
  );
}

export function linkProjectTechnology(
  identifier: string,
  body: ProjectTechnologyInput,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/technologies`, body);
}

export function updateProjectTechnology(
  identifier: string,
  linkId: string,
  relevance: string,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "PATCH",
    `${projectPath(identifier)}/technologies/${encodeURIComponent(linkId)}`,
    { relevance },
  );
}

export function unlinkProjectTechnology(
  identifier: string,
  linkId: string,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "DELETE",
    `${projectPath(identifier)}/technologies/${encodeURIComponent(linkId)}`,
  );
}

export function addProjectLink(
  identifier: string,
  body: AddLinkBody,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/links`, body);
}

export function updateProjectLink(
  identifier: string,
  linkId: string,
  body: PatchLinkBody,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "PATCH",
    `${projectPath(identifier)}/links/${encodeURIComponent(linkId)}`,
    body,
  );
}

export function removeProjectLink(
  identifier: string,
  linkId: string,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "DELETE",
    `${projectPath(identifier)}/links/${encodeURIComponent(linkId)}`,
  );
}

export function addProjectRelation(
  identifier: string,
  body: AddRelationBody,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/relations`, body);
}

export function removeProjectRelation(
  identifier: string,
  relationId: string,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "DELETE",
    `${projectPath(identifier)}/relations/${encodeURIComponent(relationId)}`,
  );
}

export function addProjectAction(
  identifier: string,
  body: ActionBody,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/actions`, body);
}

export function updateProjectAction(
  identifier: string,
  actionId: string,
  body: PatchActionBody,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "PATCH",
    `${projectPath(identifier)}/actions/${encodeURIComponent(actionId)}`,
    body,
  );
}

export function closeProjectAction(
  identifier: string,
  actionId: string,
  body: CloseActionBody,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(
    `${projectPath(identifier)}/actions/${encodeURIComponent(actionId)}/close`,
    body,
  );
}

export function updateProjectStep(
  identifier: string,
  stepKey: string,
  body: StepUpdateBody,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "PUT",
    `${projectPath(identifier)}/steps/${encodeURIComponent(stepKey)}`,
    body,
  );
}

export function recordCheckpointDecision(
  identifier: string,
  checkpointKey: string,
  body: RecordDecisionBody,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(
    `${projectPath(identifier)}/checkpoints/${encodeURIComponent(checkpointKey)}/decisions`,
    body,
  );
}

export function advanceProject(
  identifier: string,
  note?: string,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(
    `${projectPath(identifier)}/advance`,
    note ? { note } : {},
  );
}

export function holdProject(
  identifier: string,
  reason: string,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/hold`, { reason });
}

export function resumeProject(
  identifier: string,
  note?: string,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(
    `${projectPath(identifier)}/resume`,
    note ? { note } : {},
  );
}

export function stopProject(
  identifier: string,
  body: StopProjectBody,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/stop`, body);
}

export function reopenProject(
  identifier: string,
  reason: string,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/reopen`, { reason });
}

export function correctProjectPhase(
  identifier: string,
  body: CorrectPhaseBody,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/phase`, body);
}

export function markProjectReviewed(
  identifier: string,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/review`);
}

export function archiveProject(
  identifier: string,
  reason?: string,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(
    `${projectPath(identifier)}/archive`,
    reason ? { reason } : {},
  );
}

export function unarchiveProject(identifier: string): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/unarchive`);
}

export function getMyWork(): Promise<MyWork> {
  return request<MyWork>(`${FUNNEL}/my-work`);
}

export function getFunnelSummary(): Promise<FunnelSummary> {
  return request<FunnelSummary>(`${FUNNEL}/summary`);
}

export function listTechnologyProjects(
  technologyId: string,
): Promise<LinkedProject[]> {
  return request<LinkedProject[]>(
    `${FUNNEL}/technologies/${encodeURIComponent(technologyId)}/projects`,
  );
}

export function searchPersonOptions(q: string): Promise<PersonOption[]> {
  return request<PersonOption[]>(
    withQuery(
      `${FUNNEL}/person-options`,
      new URLSearchParams({ q }).toString(),
    ),
  );
}

export function pairProject(
  identifier: string,
  body: PairProjectBody,
): Promise<ProjectDetail> {
  return post<ProjectDetail>(`${projectPath(identifier)}/pair`, body);
}

export function setProjectPriority(
  identifier: string,
  priorityId: string,
  contribution: string,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "PUT",
    `${projectPath(identifier)}/strategic-priorities/${encodeURIComponent(priorityId)}`,
    { contribution },
  );
}

export function removeProjectPriority(
  identifier: string,
  priorityId: string,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "DELETE",
    `${projectPath(identifier)}/strategic-priorities/${encodeURIComponent(priorityId)}`,
  );
}

export function listStrategicPriorities(
  includeArchived = false,
): Promise<{ items: StrategicPriority[] }> {
  return request<{ items: StrategicPriority[] }>(
    withQuery(
      `${FUNNEL}/strategic-priorities`,
      includeArchived ? "include_archived=true" : "",
    ),
  );
}

export function createStrategicPriority(body: {
  name: string;
  description?: string;
}): Promise<StrategicPriority> {
  return post<StrategicPriority>(`${FUNNEL}/strategic-priorities`, body);
}

export function updateStrategicPriority(
  id: string,
  body: Partial<{
    name: string;
    description: string;
    sort_order: number;
    archived: boolean;
  }>,
): Promise<StrategicPriority> {
  return send<StrategicPriority>(
    "PATCH",
    `${FUNNEL}/strategic-priorities/${encodeURIComponent(id)}`,
    body,
  );
}

export function deleteStrategicPriority(id: string): Promise<void> {
  return send<void>(
    "DELETE",
    `${FUNNEL}/strategic-priorities/${encodeURIComponent(id)}`,
  );
}
