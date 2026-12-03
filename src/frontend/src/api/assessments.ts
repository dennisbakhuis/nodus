/** Self-assessment and review API (`/api/funnel`). */

import { request } from "./client";
import type {
  AnswersBody,
  AssessmentSubmitBody,
  AssessmentView,
  ReplyBody,
  ReviewBody,
  ReviewsWaitingScope,
} from "../funnel/assessmentTypes";
import type { AttemptView } from "../funnel/decisionTypes";
import type { ProjectDetail } from "../funnel/projectTypes";

const FUNNEL = "/funnel";

function assessmentPath(identifier: string, key: string): string {
  return `${FUNNEL}/projects/${encodeURIComponent(identifier)}/checkpoints/${encodeURIComponent(key)}`;
}

function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** The self-assessment of a checkpoint: the draft, the open attempt or a prefilled new form. */
export function getAssessment(
  identifier: string,
  key: string,
): Promise<AssessmentView> {
  return request<AssessmentView>(
    `${assessmentPath(identifier, key)}/assessment`,
  );
}

/** Create the draft (or return the existing one). */
export function startAssessment(
  identifier: string,
  key: string,
): Promise<AssessmentView> {
  return send<AssessmentView>(
    "POST",
    `${assessmentPath(identifier, key)}/assessment/start`,
  );
}

/** Autosave changed answers and notes; the response carries the live evaluation. */
export function saveAssessment(
  identifier: string,
  key: string,
  body: AnswersBody,
): Promise<AssessmentView> {
  return send<AssessmentView>(
    "PUT",
    `${assessmentPath(identifier, key)}/assessment`,
    body,
  );
}

/** Discard the draft. */
export function discardAssessment(
  identifier: string,
  key: string,
): Promise<AssessmentView> {
  return send<AssessmentView>(
    "DELETE",
    `${assessmentPath(identifier, key)}/assessment`,
  );
}

/** Submit the draft. */
export function submitAssessment(
  identifier: string,
  key: string,
  body: AssessmentSubmitBody = {},
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "POST",
    `${assessmentPath(identifier, key)}/assessment/submit`,
    body,
  );
}

/** Answer a reviewer's request for more information. */
export function replyToMoreInfo(
  identifier: string,
  key: string,
  body: ReplyBody,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "POST",
    `${assessmentPath(identifier, key)}/assessment/reply`,
    body,
  );
}

/** Record that the team continues while the review is open. */
export function continueAtRisk(
  identifier: string,
  key: string,
  reason: string,
): Promise<ProjectDetail> {
  return send<ProjectDetail>(
    "POST",
    `${assessmentPath(identifier, key)}/continue-at-risk`,
    { reason },
  );
}

/** Record the review of one authority on an attempt. */
export function recordReview(
  attemptId: string,
  body: ReviewBody,
): Promise<AttemptView> {
  return send<AttemptView>(
    "POST",
    `${FUNNEL}/attempts/${encodeURIComponent(attemptId)}/reviews`,
    body,
  );
}

export async function listReviewsWaiting(
  scope: ReviewsWaitingScope = "mine",
): Promise<AttemptView[]> {
  const res = await request<{ items: AttemptView[] }>(
    `${FUNNEL}/reviews-waiting?scope=${scope}`,
  );
  return res.items;
}
