/**
 * Types of the innovation projects API (`/api/funnel`) and label maps for the
 * enums the interface shows.
 */

import type {
  AuthorityState,
  AttemptView,
  CheckpointAttemptView,
  CheckpointState,
  DecideAs,
} from "./decisionTypes";
import type {
  AuthorityKind,
  CheckpointPosition,
  CheckpointRule,
  DeliverableKind,
  FieldType,
  OutcomeEffect,
  RaciLetter,
} from "./methodTypes";
import type { Proposal } from "./proposalTypes";

export type ProjectStatus =
  | "planned"
  | "active"
  | "on_hold"
  | "stopped"
  | "completed";
export type ProjectEffect = OutcomeEffect;
export type ActionKind = "condition" | "follow_up" | "barrier";
export type ActionStatus = "open" | "done" | "dropped";
export type ActionCloseStatus = "done" | "dropped";
export type DecisionKind = "checkpoint" | "advance";
export type AttemptStatus = "decided";
export type ProjectLevel = "owner" | "editor";
export type RelationKind = "related" | "paired" | "depends_on" | "follows_from";
export type RelationDirection = "outgoing" | "incoming";
export type AttentionReason = "stale" | "no_owner" | "on_hold";
export type ProjectSortField =
  | "identifier"
  | "title"
  | "phase"
  | "status"
  | "created_at"
  | "updated_at"
  | "last_reviewed_at"
  | "due"
  | "next_decision_date";
export type ProjectSort = ProjectSortField | `-${ProjectSortField}`;

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  planned: "Planned",
  active: "Active",
  on_hold: "On hold",
  stopped: "Stopped",
  completed: "Completed",
};

export const ACTION_KIND_LABELS: Record<ActionKind, string> = {
  condition: "Condition",
  follow_up: "Follow-up",
  barrier: "Must resolve",
};

export const PROJECT_EFFECT_LABELS: Record<ProjectEffect, string> = {
  advance: "Advance",
  hold: "Hold",
  return: "Return",
  stop: "Stop",
  complete: "Complete",
  stay: "Stay",
};

export const RELATION_KIND_LABELS: Record<RelationKind, string> = {
  related: "Related to",
  paired: "Paired with",
  depends_on: "Depends on",
  follows_from: "Follows from",
};

export type Person = { user_id: string | null; name: string };

export type BusinessOwner = { person_id: string | null; name: string };

export type BusinessOwnerDecision = { has_account: boolean };

export type TechnologyChip = {
  link_id: string;
  technology_id: string;
  topic_slug: string;
  name: string;
  ring: string | null;
  registry_status: string;
  relevance: string;
  created_at: string;
  created_by_name: string | null;
};

export type PriorityRef = { id: string; name: string };

export type StrategicPriority = {
  id: string;
  key: string;
  name: string;
  description: string;
  sort_order: number;
  archived: boolean;
  project_count: number;
};

export type ProjectPriorityLink = {
  id: string;
  key: string;
  name: string;
  contribution: string;
  archived: boolean;
};

export type PairOption = { key: string; label: string };

export const NO_PRIORITY = "none";
export const CONTRIBUTION_MAX = 500;

export type ProjectListItem = {
  id: string;
  identifier: string;
  title: string;
  summary: string;
  ask: string;
  method_key: string;
  method_name: string;
  method_version: number;
  track_key: string | null;
  track_label: string | null;
  phase_key: string;
  phase_label: string;
  phase_index: number;
  phase_group: string | null;
  status: ProjectStatus;
  status_reason: string | null;
  end_state_key: string | null;
  end_state_label: string | null;
  division: string | null;
  business_owner: BusinessOwner | null;
  maintainer: Person | null;
  owner: Person | null;
  last_reviewed_at: string | null;
  is_stale: boolean;
  open_action_count: number;
  technologies: TechnologyChip[];
  my_level: ProjectLevel | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  paths: Record<string, string>;
  open_attempt: OpenAttemptRef | null;
  next_step: NextStepFacts;
  can_record: boolean;
  strategic_priorities: PriorityRef[];
  next_decision_date: string | null;
  next_decision_overdue: boolean;
};

export type CheckpointBrief = {
  key: string;
  label: string;
  rule: CheckpointRule;
  deciders: string[];
  has_assessment: boolean;
};

export type NextStepFacts = {
  phase_position: number;
  phase_count: number;
  steps_done: number;
  steps_total: number;
  steps_open_before_checkpoint: number;
  checkpoint: CheckpointBrief | null;
};

export type OpenAttemptRef = {
  id: string;
  checkpoint_key: string;
  checkpoint_label: string;
  submitted_at: string | null;
  due_at?: string | null;
  paused?: boolean;
  awaiting?: string[];
  rule: CheckpointRule | null;
  working_days_left: number | null;
};

export type ProjectSummary = ProjectListItem;

export type ProjectOutcome = {
  key: string;
  label: string;
  effect: ProjectEffect;
  target_phase: string | null;
  end_state: string | null;
  requires_rationale: boolean;
  allows_conditions: boolean;
  sets_path: string | null;
};

export type CheckpointAttempt = {
  id: string;
  kind: DecisionKind;
  checkpoint_key: string | null;
  checkpoint_label: string | null;
  attempt_no: number;
  status: AttemptStatus;
  outcome_key: string | null;
  outcome_label: string | null;
  effect: ProjectEffect | null;
  decision_date: string;
  decided_at: string;
  decided_by_name: string | null;
  authority_key: string | null;
  authority_label: string | null;
  on_behalf: string | null;
  rationale: string | null;
  admin_override: boolean;
  supersedes_id: string | null;
  superseded_by_id: string | null;
  phase_before: string | null;
  phase_before_label: string | null;
  phase_after: string | null;
  phase_after_label: string | null;
  status_after: ProjectStatus | null;
  paths_after: Record<string, string>;
  condition_action_ids: string[];
  vote_for: number | null;
  vote_against: number | null;
  veto: boolean;
  session_id: string | null;
  submitted_at: string | null;
  submitted_by_name: string | null;
  recommendation: string | null;
  reviews: AuthorityState[];
};

export type ProjectDecision = CheckpointAttempt;

export type CheckpointAuthority = {
  key: string;
  label: string;
  kind: AuthorityKind;
};

export type CheckpointView = {
  key: string;
  label: string;
  description: string;
  help?: string | null;
  position: CheckpointPosition;
  rule: CheckpointRule;
  wait_days?: number | null;
  authorities: CheckpointAuthority[];
  outcomes: ProjectOutcome[];
  criteria: { key: string; label: string }[];
  form: { fields: string[]; deliverables: string[]; questionnaires: string[] };
  required: boolean;
  editors_record: boolean;
  needs_authority: boolean;
  passed: boolean;
  latest_decision: CheckpointAttempt | null;
  state: CheckpointState;
  open_attempt: CheckpointAttemptView | null;
  deciders: AuthorityState[];
  can_submit: boolean;
  can_withdraw: boolean;
  can_decide: boolean;
  decide_as: DecideAs[];
  decider_after_submit?: boolean;
  excluded_reason: string | null;
  assessment?: CheckpointAssessment | null;
  due_at?: string | null;
  paused?: boolean;
  awaiting?: string[];
  continuing_at_risk?: ContinuingAtRisk | null;
  can_reply?: boolean;
  can_continue_at_risk?: boolean;
  /** Required earlier checkpoints that have not passed; only a phase-end checkpoint has them. */
  blocked_by?: CheckpointRef[];
};

/** A checkpoint named by key and label. */
export type CheckpointRef = { key: string; label: string };

export type ContinuingAtRisk = {
  reason: string;
  by_name: string | null;
  at: string;
};

export type CheckpointAssessment = {
  attempt_id: string | null;
  status: "draft" | "open" | null;
  answered: number;
  total: number;
  flagged: number;
  missing: number;
  can_edit: boolean;
};

export type ProjectAction = {
  id: string;
  project_identifier: string;
  project_title: string;
  kind: ActionKind;
  text: string;
  owner_name: string | null;
  owner_user_id: string | null;
  due_date: string | null;
  is_overdue: boolean;
  status: ActionStatus;
  source_attempt_id: string | null;
  created_at: string;
  created_by_name: string | null;
  closed_at: string | null;
  closed_by_name: string | null;
  close_note: string | null;
};

export type ProjectMethodInfo = {
  key: string;
  name: string;
  version: number;
  version_id: string;
  item_word: string;
  identifier_prefix: string;
  review_period_days: number;
  latest_published_version: number | null;
};

export type ProjectPhaseInfo = {
  key: string;
  label: string;
  group: string | null;
  index: number;
  left_at: string | null;
  end_checkpoint: CheckpointBrief | null;
};

export type PathLabel = {
  group_key: string;
  group_label: string;
  path_key: string;
  path_label: string;
};

export type StepProgress = {
  done: boolean;
  done_at: string | null;
  done_by_name: string | null;
  deliverables: Record<string, string>;
};

export type ProjectEditor = {
  user_id: string;
  name: string;
  granted_by_name: string | null;
  created_at: string;
};

export type ProjectGrants = { owner: Person | null; editors: ProjectEditor[] };

export type ProjectRole = {
  id: string;
  role_key: string;
  role_label: string;
  person_id: string | null;
  user_id: string | null;
  name: string;
  raci: RaciLetter | null;
};

export type ProjectLink = {
  id: string;
  label: string;
  url: string;
  kind: string;
  created_at: string;
  created_by_name: string | null;
};

export type ProjectRelation = {
  id: string;
  kind: RelationKind;
  direction: RelationDirection;
  note: string | null;
  other: {
    identifier: string;
    title: string;
    phase_label: string;
    status: ProjectStatus;
  };
};

export type CurrentStepView = {
  key: string;
  label: string;
  description: string;
  help?: string | null;
  deliverables: { key: string; label: string; kind: DeliverableKind }[];
  fields: string[];
  done: boolean;
  done_at: string | null;
  done_by_name: string | null;
  deliverable_values: Record<string, string>;
};

export type CurrentPhaseView = {
  key: string;
  label: string;
  group: string | null;
  index: number;
  description: string;
  help?: string | null;
  steps: CurrentStepView[];
  checkpoints: CheckpointView[];
  phase_end_checkpoint_key: string | null;
  can_advance_without_checkpoint: boolean;
};

export type ProjectFieldView = {
  key: string;
  label: string;
  type: FieldType | (string & {});
  options: { key: string; label: string }[];
  required_from_phase: string | null;
  help: string;
  missing: boolean;
};

export type RoleAvailable = { key: string; label: string; description: string };

export type ProjectPermissions = {
  can_edit: boolean;
  can_manage_editors: boolean;
  can_transfer_owner: boolean;
  can_archive: boolean;
  can_unarchive: boolean;
  can_hold: boolean;
  can_resume: boolean;
  can_stop: boolean;
  can_reopen: boolean;
  can_advance: boolean;
  can_record_team_checkpoints: boolean;
  can_record_authority_checkpoints: boolean;
  can_correct_phase: boolean;
  is_admin: boolean;
};

export type ProjectDetail = Omit<ProjectListItem, "strategic_priorities"> & {
  method: ProjectMethodInfo;
  phases: ProjectPhaseInfo[];
  paths: Record<string, string>;
  path_labels: PathLabel[];
  field_values: Record<string, unknown>;
  progress: Record<string, StepProgress>;
  stop_reason: string | null;
  lesson_learned: string | null;
  phase_entered_at: string;
  created_by_name: string | null;
  grants: ProjectGrants;
  business_owner_decision?: BusinessOwnerDecision | null;
  roles: ProjectRole[];
  links: ProjectLink[];
  relations: ProjectRelation[];
  actions: ProjectAction[];
  decisions: CheckpointAttempt[];
  current_phase: CurrentPhaseView;
  next_checkpoint: CheckpointView | null;
  fields: ProjectFieldView[];
  roles_available: RoleAvailable[];
  warnings: string[];
  permissions: ProjectPermissions;
  strategic_priorities: ProjectPriorityLink[];
  pair_options: PairOption[];
};

export type ProjectListQuery = {
  method?: string;
  phase?: string[];
  status?: ProjectStatus[];
  track?: string;
  division?: string;
  technology?: string;
  priority?: string[];
  mine?: boolean;
  owner?: string;
  maintainer?: string;
  stale?: boolean;
  q?: string;
  include_archived?: boolean;
  sort?: ProjectSort;
  limit?: number;
  offset?: number;
};

export type ProjectListResponse = { items: ProjectListItem[]; total: number };

export type ProjectCsvExport = { blob: Blob; filename: string };

export type ProjectTechnologyInput = {
  technology_id: string;
  relevance: string;
};

export type CreateProjectBody = {
  title: string;
  summary?: string;
  ask?: string;
  method_key?: string;
  track_key?: string | null;
  division?: string | null;
  business_owner_person_id?: string | null;
  business_owner_name?: string | null;
  maintainer_user_id?: string | null;
  field_values?: Record<string, unknown>;
  technologies?: ProjectTechnologyInput[];
};

export type PatchProjectBody = Partial<{
  title: string;
  summary: string;
  ask: string;
  track_key: string | null;
  division: string | null;
  business_owner_person_id: string | null;
  business_owner_name: string | null;
  maintainer_user_id: string | null;
  field_values: Record<string, unknown>;
  next_decision_date: string | null;
}>;

export type PairProjectBody = { track_key: string; title?: string };

export type AddRoleBody = {
  role_key: string;
  person_id?: string | null;
  user_id?: string | null;
  name?: string | null;
};

export type AddLinkBody = { label: string; url: string; kind?: string };
export type PatchLinkBody = Partial<AddLinkBody>;

export type AddRelationBody = {
  to_identifier: string;
  kind: RelationKind;
  note?: string | null;
};

export type ActionBody = {
  kind: ActionKind;
  text: string;
  owner_name?: string | null;
  owner_user_id?: string | null;
  due_date?: string | null;
};

export type PatchActionBody = Partial<ActionBody> & { status?: "open" };

export type CloseActionBody = { status: ActionCloseStatus; note?: string };

export type StepUpdateBody = {
  done?: boolean;
  deliverables?: Record<string, string | null>;
};

export type DecisionCondition = {
  text: string;
  owner_name?: string | null;
  owner_user_id?: string | null;
  due_date?: string | null;
};

export type RecordDecisionBody = {
  outcome_key: string;
  decision_date?: string;
  rationale?: string | null;
  conditions?: DecisionCondition[];
  stop_reason?: string | null;
  lesson_learned?: string | null;
  authority_key?: string | null;
  on_behalf?: string | null;
  supersedes_id?: string | null;
  attempt_id?: string | null;
  follow_ups?: DecisionCondition[];
  vote_for?: number | null;
  vote_against?: number | null;
  veto?: boolean;
  session_id?: string | null;
};

export type StopProjectBody = {
  reason: string;
  lesson_learned: string;
  end_state_key?: string;
};

export type CorrectPhaseBody = { phase_key: string; reason: string };

export type ProjectEvent = {
  id: string;
  at: string;
  actor_name: string | null;
  kind: string;
  summary: string;
  detail: Record<string, unknown>;
};

export type ProjectEventsPage = { items: ProjectEvent[]; total: number };

export type ProjectEventsQuery = { limit?: number; offset?: number };

export type MyWorkAttention = {
  project: ProjectListItem;
  reasons: AttentionReason[];
};

export type MyWorkCounts = {
  owned: number;
  editing: number;
  maintaining: number;
  open_actions: number;
  overdue_actions: number;
  attention: number;
  badge: number;
  decisions_waiting?: number;
  my_submissions?: number;
  reviews_waiting?: number;
  awaiting_review?: number;
  more_info_asked?: number;
  proposals_to_validate?: number;
  my_open_proposals?: number;
};

export type MyWork = {
  owned: ProjectListItem[];
  editing: ProjectListItem[];
  maintaining: ProjectListItem[];
  actions: ProjectAction[];
  attention: MyWorkAttention[];
  decisions_waiting?: AttemptView[];
  my_submissions?: AttemptView[];
  reviews_waiting?: AttemptView[];
  awaiting_review?: AttemptView[];
  more_info_asked?: AttemptView[];
  my_proposals?: Proposal[];
  counts: MyWorkCounts;
};

export type StatusCounts = Record<ProjectStatus, number>;

export type FunnelSummaryPhase = {
  key: string;
  label: string;
  group: string | null;
  total: number;
  by_status: StatusCounts;
};

export type FunnelSummaryMethod = {
  method_key: string;
  method_name: string;
  item_word: string;
  phases: FunnelSummaryPhase[];
  by_status: StatusCounts;
  total: number;
  stale: number;
};

export type FunnelSummary = { methods: FunnelSummaryMethod[] };

export type LinkedProject = {
  identifier: string;
  title: string;
  phase_label: string;
  status: ProjectStatus;
  relevance: string;
  method_name: string;
  end_state_label: string | null;
};

export type PersonOption = {
  person_id: string;
  name: string;
  department: string | null;
  user_id: string | null;
};

export type FunnelErrorBody = { detail: string | unknown[] };

/**
 * Count with a noun, pluralised.
 *
 * @param count - The number.
 * @param noun - Singular noun.
 * @param plural - Plural form; defaults to the noun with an s.
 */
export function pluralise(
  count: number,
  noun: string,
  plural = `${noun}s`,
): string {
  return `${count} ${count === 1 ? noun : plural}`;
}
