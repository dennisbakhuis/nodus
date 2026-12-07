/**
 * Types of the decisions API (`/api/funnel`): submissions, reviews,
 * the up-for-decision list and decision sessions, with the wording helpers
 * the interface shares.
 */

import type { AnswerValue, ReviewQuestion } from "./assessmentTypes";
import type {
  CheckpointAttempt,
  ProjectListItem,
  ProjectOutcome,
} from "./projectTypes";

export type AuthorityKindName = "team" | "role";
export type ReviewStatus = "pending" | "passed" | "not_passed" | "more_info";
export type CheckpointState = "not_started" | "open" | "passed" | "not_passed";
export type AttemptState = "open" | "decided" | "withdrawn";
export type DecideMode =
  | "member"
  | "role_holder"
  | "on_behalf"
  | "admin_override";

export type AuthorityState = {
  key: string;
  label: string;
  kind: AuthorityKindName;
  team: { id: string; name: string } | null;
  bound: boolean;
  members: { user_id: string; name: string; department: string | null }[];
  role_key: string | null;
  role_holders: { name: string; has_account: boolean }[];
  note: string | null;
  status: ReviewStatus;
  outcome_key: string | null;
  outcome_label: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  on_behalf: string | null;
  admin_override: boolean;
  rationale: string | null;
  vote_for: number | null;
  vote_against: number | null;
  veto: boolean;
};

export type DecideAs = { authority_key: string; mode: DecideMode };

export type SnapshotStep = {
  key: string;
  label: string;
  done: boolean;
  done_at: string | null;
  done_by_name: string | null;
  deliverables: {
    key: string;
    label: string;
    kind: "link" | "text";
    value: string | null;
  }[];
};

export type Snapshot = {
  taken_at: string;
  phase_key: string;
  phase_label: string;
  steps: SnapshotStep[];
  fields: { key: string; label: string; value: unknown }[];
  open_actions: {
    text: string;
    kind: string;
    owner_name: string | null;
    due_date: string | null;
  }[];
};

export type EvidenceLink = { label: string; url: string };

export type ReviewMode = "decide" | "window" | "pass";

export type AttemptReply = {
  text: string;
  by_name: string | null;
  at: string;
  changed: { questionnaire_key: string; question_key: string }[];
};

export type AttemptAssessment = {
  flagged: ReviewQuestion[];
  others: ReviewQuestion[];
  diff: {
    questionnaire_key: string;
    question_key: string;
    text: string;
    before: AnswerValue;
    after: AnswerValue;
  }[];
  previous_attempt_id: string | null;
};

export type AttemptBase = {
  id: string;
  status: AttemptState;
  checkpoint_key: string;
  checkpoint_label: string;
  attempt_no: number;
  ask: string;
  recommendation: string | null;
  evidence: EvidenceLink[];
  target_date: string | null;
  submitted_at: string | null;
  submitted_by_name: string | null;
  snapshot: Snapshot | null;
  authorities: AuthorityState[];
  outcomes: ProjectOutcome[];
  session_id: string | null;
  paired_with: string[];
  withdrawal: {
    reason: string;
    by_name: string | null;
    at: string;
    voided: boolean;
  } | null;
  decision: CheckpointAttempt | null;
  can_decide: boolean;
  decide_as: DecideAs[];
  excluded_reason: string | null;
  can_withdraw: boolean;
  review_mode?: ReviewMode | null;
  due_at?: string | null;
  paused?: boolean;
  paused_at?: string | null;
  remaining_days?: number | null;
  flagged_count?: number;
  awaiting?: string[];
  continuing_at_risk?: {
    reason: string;
    by_name: string | null;
    at: string;
  } | null;
  replies?: AttemptReply[];
  assessment?: AttemptAssessment | null;
  review_as?: DecideAs[];
  can_review?: boolean;
  can_reply?: boolean;
  can_continue_at_risk?: boolean;
  can_object_late?: boolean;
};

export type AttemptView = AttemptBase & { project: ProjectListItem };
export type CheckpointAttemptView = AttemptBase & { project: null };

export type SubmitBody = {
  recommendation: string;
  evidence?: EvidenceLink[];
  target_date?: string | null;
};

export type AttemptEmail = {
  subject: string;
  body: string;
  link_path: string;
};

export type UpForDecisionScope = "mine" | "all";
export type UpForDecisionResponse = { items: AttemptView[]; total: number };

export type DecisionSession = {
  id: string;
  title: string;
  held_on: string;
  team: { id: string; name: string };
  notes: string | null;
  created_by_name: string | null;
  created_at: string;
  closed_at: string | null;
  item_count: number;
  decided_count: number;
  can_manage: boolean;
};

export type SessionItem = { position: number; attempt: AttemptView };
export type SessionDetail = DecisionSession & { items: SessionItem[] };

export type SessionBody = {
  title: string;
  held_on: string;
  team_id: string;
  notes?: string | null;
  attempt_ids?: string[];
};

export type SessionPatch = Partial<{
  title: string;
  held_on: string;
  notes: string | null;
}>;

export type SessionQuery = { team_id?: string; open?: boolean };

export const CHECKPOINT_STATE_LABELS: Record<CheckpointState, string> = {
  not_started: "Not started",
  open: "Waiting for decision",
  passed: "Passed",
  not_passed: "Not passed",
};

/**
 * Names of the deciding parties of an attempt, joined for a sentence, or the
 * generic "the decision-maker" when none is named.
 *
 * @param attempt - The attempt whose authorities are named.
 */
export function authorityNames(attempt: {
  authorities: { label: string }[];
}): string {
  const names = attempt.authorities.map((a) => a.label);
  return names.length > 0 ? names.join(", ") : "the decision-maker";
}
