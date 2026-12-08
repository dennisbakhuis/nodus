/** Funnel API: where the radar and the funnel meet. */

import { request } from "./client";
import type { ProjectDetail } from "../funnel/projectTypes";
import type {
  ConvertInitiativeBody,
  ConvertInitiativeResult,
  CycleProjectActivity,
  NominateTechnologyBody,
  ProjectInitiative,
  RadarMismatches,
  TechnologyEvidence,
} from "../funnel/radarTypes";

const FUNNEL = "/funnel";

function projectPath(identifier: string): string {
  return `${FUNNEL}/projects/${encodeURIComponent(identifier)}`;
}

/** Linked projects of one technology, as context for a ring decision. */
export function getTechnologyEvidence(
  technologyId: string,
): Promise<TechnologyEvidence> {
  return request<TechnologyEvidence>(
    `${FUNNEL}/technologies/${encodeURIComponent(technologyId)}/evidence`,
  );
}

/** Project activity of one cycle, per technology on the radar. */
export function getCycleProjectActivity(
  cycleId: string,
): Promise<CycleProjectActivity> {
  return request<CycleProjectActivity>(
    `${FUNNEL}/cycles/${encodeURIComponent(cycleId)}/project-activity`,
  );
}

/** Advisory list of places where radar and funnel disagree (writers). */
export function listRadarMismatches(): Promise<RadarMismatches> {
  return request<RadarMismatches>(`${FUNNEL}/radar-mismatches`);
}

export function listProjectInitiatives(
  identifier: string,
): Promise<ProjectInitiative[]> {
  return request<ProjectInitiative[]>(`${projectPath(identifier)}/initiatives`);
}

export function linkProjectInitiative(
  identifier: string,
  initiativeId: string,
): Promise<ProjectInitiative[]> {
  return request<ProjectInitiative[]>(
    `${projectPath(identifier)}/initiatives`,
    {
      method: "POST",
      body: JSON.stringify({ initiative_id: initiativeId }),
    },
  );
}

export function unlinkProjectInitiative(
  identifier: string,
  initiativeId: string,
): Promise<ProjectInitiative[]> {
  return request<ProjectInitiative[]>(
    `${projectPath(identifier)}/initiatives/${encodeURIComponent(initiativeId)}`,
    { method: "DELETE" },
  );
}

/** Turn an initiative into a project; the initiative itself is not changed. */
export function convertInitiative(
  initiativeId: string,
  body: ConvertInitiativeBody,
): Promise<ConvertInitiativeResult> {
  return request<ConvertInitiativeResult>(
    `${FUNNEL}/initiatives/${encodeURIComponent(initiativeId)}/convert`,
    { method: "POST", body: JSON.stringify(body) },
  );
}

/** Nominate a new technology to the curators' Backlog and link it. */
export function nominateTechnology(
  identifier: string,
  body: NominateTechnologyBody,
): Promise<ProjectDetail> {
  return request<ProjectDetail>(
    `${projectPath(identifier)}/nominate-technology`,
    { method: "POST", body: JSON.stringify(body) },
  );
}
