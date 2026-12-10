/** Authority decisions API: submissions, up for decision and decision sessions. */

import { request } from "./client";
import type {
  AttemptEmail,
  AttemptView,
  DecisionSession,
  SessionBody,
  SessionDetail,
  SessionPatch,
  SessionQuery,
  SubmitBody,
  UpForDecisionResponse,
  UpForDecisionScope,
} from "../funnel/decisionTypes";
import type {
  DecisionAttemptView,
  ProjectDetail,
} from "../funnel/projectTypes";

const FUNNEL = "/funnel";

function checkpointPath(identifier: string, key: string): string {
  return `${FUNNEL}/projects/${encodeURIComponent(identifier)}/checkpoints/${encodeURIComponent(key)}`;
}

function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** Submit a checkpoint of a project for a decision by its authority. */
export function submitCheckpoint(
  identifier: string,
  checkpointKey: string,
  body: SubmitBody,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "POST",
    `${checkpointPath(identifier, checkpointKey)}/submit`,
    body,
  );
}

/** Withdraw the open submission of a checkpoint. */
export function withdrawSubmission(
  identifier: string,
  checkpointKey: string,
  reason: string,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "POST",
    `${checkpointPath(identifier, checkpointKey)}/withdraw`,
    { reason },
  );
}

export function getAttempt(attemptId: string): Promise<AttemptView> {
  return request<AttemptView>(
    `${FUNNEL}/attempts/${encodeURIComponent(attemptId)}`,
  );
}

/**
 * Load one submission with everything the decide form needs: frozen
 * snapshot, live readiness, criteria, outcomes, deciders and the caller's
 * rights. Same endpoint as {@link getAttempt}, typed with the 0.10 additions.
 */
export function getDecisionAttempt(
  attemptId: string,
): Promise<DecisionAttemptView> {
  return request<DecisionAttemptView>(
    `${FUNNEL}/attempts/${encodeURIComponent(attemptId)}`,
  );
}

/** The subject and body of the e-mail text for a submission. */
export function getAttemptEmail(attemptId: string): Promise<AttemptEmail> {
  return request<AttemptEmail>(
    `${FUNNEL}/attempts/${encodeURIComponent(attemptId)}/email`,
  );
}

export function listUpForDecision(
  scope: UpForDecisionScope = "mine",
): Promise<UpForDecisionResponse> {
  return request<UpForDecisionResponse>(
    `${FUNNEL}/up-for-decision?scope=${scope}`,
  );
}

export async function listSessions(
  query: SessionQuery = {},
): Promise<DecisionSession[]> {
  const params = new URLSearchParams();
  if (query.team_id) params.set("team_id", query.team_id);
  if (query.open !== undefined) params.set("open", String(query.open));
  const qs = params.toString();
  const res = await request<{ items: DecisionSession[] }>(
    qs ? `${FUNNEL}/sessions?${qs}` : `${FUNNEL}/sessions`,
  );
  return res.items;
}

export function createSession(body: SessionBody): Promise<SessionDetail> {
  return send<SessionDetail>("POST", `${FUNNEL}/sessions`, body);
}

export function getSession(sessionId: string): Promise<SessionDetail> {
  return request<SessionDetail>(
    `${FUNNEL}/sessions/${encodeURIComponent(sessionId)}`,
  );
}

export function patchSession(
  sessionId: string,
  body: SessionPatch,
): Promise<SessionDetail> {
  return send<SessionDetail>(
    "PATCH",
    `${FUNNEL}/sessions/${encodeURIComponent(sessionId)}`,
    body,
  );
}

/** Replace the ordered agenda of a session. */
export function setSessionItems(
  sessionId: string,
  attemptIds: string[],
): Promise<SessionDetail> {
  return send<SessionDetail>(
    "PUT",
    `${FUNNEL}/sessions/${encodeURIComponent(sessionId)}/items`,
    { attempt_ids: attemptIds },
  );
}

export function closeSession(sessionId: string): Promise<SessionDetail> {
  return send<SessionDetail>(
    "POST",
    `${FUNNEL}/sessions/${encodeURIComponent(sessionId)}/close`,
    {},
  );
}
