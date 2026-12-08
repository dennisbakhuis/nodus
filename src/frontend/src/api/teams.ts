/** Teams API — named sets of user accounts. */

import { request } from "./client";

export type TeamMember = {
  user_id: string;
  display_name: string;
  department: string | null;
};

export type Team = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  members: TeamMember[];
};

export type TeamCreatePayload = {
  name: string;
  description?: string | null;
};

export type TeamUpdatePayload = {
  name?: string;
  description?: string | null;
};

export type TeamListFilter = {
  q?: string;
  member?: string;
};

export function listTeams(filter: TeamListFilter = {}): Promise<Team[]> {
  const params = new URLSearchParams();
  if (filter.q) params.set("q", filter.q);
  if (filter.member) params.set("member", filter.member);
  const qs = params.toString();
  return request<Team[]>(qs ? `/teams?${qs}` : "/teams");
}

export function listMyTeams(): Promise<Team[]> {
  return request<Team[]>("/teams/mine");
}

export function createTeam(payload: TeamCreatePayload): Promise<Team> {
  return request<Team>("/teams", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateTeam(
  teamId: string,
  payload: TeamUpdatePayload,
): Promise<Team> {
  return request<Team>(`/teams/${encodeURIComponent(teamId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteTeam(teamId: string): Promise<void> {
  return request<void>(`/teams/${encodeURIComponent(teamId)}`, {
    method: "DELETE",
  });
}

export function setTeamMembers(
  teamId: string,
  userIds: string[],
): Promise<Team> {
  return request<Team>(`/teams/${encodeURIComponent(teamId)}/members`, {
    method: "PUT",
    body: JSON.stringify({ user_ids: userIds }),
  });
}

export function searchTeamMemberOptions(query: string): Promise<TeamMember[]> {
  return request<TeamMember[]>(
    `/teams/member-options?q=${encodeURIComponent(query)}`,
  );
}
