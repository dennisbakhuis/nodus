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
  Snapshot,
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
  /** Steps of the phase that are done, by contents or by hand (the same state the page shows). */
  steps_done: number;
  steps_total: number;
  /** Steps not done up to the next checkpoint (all steps for a phase-end checkpoint). */
  steps_open_before_checkpoint: number;
  checkpoint: CheckpointBrief | null;
  /**
   * True when the steps before the next checkpoint are done and none of the
   * items its decision rests on is missing ("Ready to submit"). Without a
   * next checkpoint: true when every step is done.
   */
  ready?: boolean;
  /** Items of the next checkpoint that are missing ("n of m missing"). */
  missing_count?: number;
  /** Items of the next checkpoint that count (questionnaires and criteria do not). */
  item_count?: number;
  /** The missing items themselves, each with where it lives on the page. */
  missing?: ReadinessItem[];
  /**
   * The oldest open submission and how the caller relates to it; null when
   * nothing waits. Only on the project detail, not on list rows.
   */
  waiting?: WaitingFacts | null;
  /**
   * While something waits: the steps not done and the checkpoints that can
   * be taken up now, none behind an unpassed required checkpoint, in path
   * order. Empty when nothing waits. Only on the project detail.
   */
  meanwhile?: MeanwhileItem[];
};

/**
 * How the caller takes part in an open submission: `decider` decides or
 * reviews in person, `on_behalf` may record for role holders without an
 * account, `admin` can only enter an administrative record, `none` neither.
 */
export type CallerRole = "decider" | "on_behalf" | "admin" | "none";

/** What a project waits for (see `NextStepFacts.waiting`). */
export type WaitingFacts = {
  attempt_id: string;
  checkpoint_key: string;
  checkpoint_label: string;
  rule: CheckpointRule | null;
  /** `decide`, `window` or `pass` for self-assessment attempts; null for a plain submission. */
  review_mode: "decide" | "window" | "pass" | null;
  due_at: string | null;
  paused: boolean;
  working_days_left: number | null;
  /** Display names of who still has to act: bound team, role holders, else the authority label. */
  decider_names: string[];
  caller_role: CallerRole;
  /** Whether the caller can record a result now (in person, on behalf or as admin). */
  can_record: boolean;
  /** Prefill for "Recorded on behalf of": the names behind the authority the caller records for. */
  on_behalf_default: string | null;
};

/** Something the team can do while a submission waits. */
export type MeanwhileItem = {
  kind: "step" | "checkpoint";
  key: string;
  label: string;
  /** `step` finish a step; `assess` fill in the self-assessment; `record` record the result; `submit` submit it. */
  action: "step" | "assess" | "record" | "submit";
};

/**
 * One thing a checkpoint's decision rests on.
 *
 * `present` is null for questionnaires (answered in their own form) and
 * criteria (ticked when the result is recorded); those are never missing and
 * not counted. `reason` is `form` for the checkpoint's own form and
 * `expected_from_phase` for a field expected from the phase a phase-end
 * checkpoint leads into. Where it lives: `step_key` (with `phase_key`) for a
 * deliverable or a field bound to a step, else `field_key` for a field under
 * "Other details".
 */
export type ReadinessItem = {
  kind: "field" | "deliverable" | "questionnaire" | "criterion";
  key: string;
  label: string;
  present: boolean | null;
  reason: "form" | "expected_from_phase";
  phase_key: string;
  step_key: string | null;
  field_key: string | null;
};

/** What a checkpoint's decision rests on, live. Never blocks a submission. */
export type CheckpointReadiness = {
  /** Steps before the checkpoint done and nothing missing. */
  ready: boolean;
  /** Steps not done up to the checkpoint. */
  steps_open: number;
  item_count: number;
  missing_count: number;
  items: ReadinessItem[];
  missing: ReadinessItem[];
};

/** Readiness frozen in a submission's snapshot (without the item lists). */
export type SnapshotReadiness = Pick<
  CheckpointReadiness,
  "ready" | "steps_open" | "item_count" | "missing_count"
>;

/**
 * Which outcome to preselect from the criteria: `passing` (first outcome that
 * advances or completes) when all are ticked, `failing` (first one that does
 * not) otherwise. Recording the passing outcome with criteria unticked needs
 * a rationale.
 */
export type OutcomeHint = { passing: string | null; failing: string | null };

/** A criterion of a checkpoint. */
export type CheckpointCriterion = {
  key: string;
  label: string;
  description?: string;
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
  /** Criteria ticked and left unticked when the result was recorded; null when not sent. */
  criteria?: { ticked: string[]; unticked: string[] } | null;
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
  criteria: CheckpointCriterion[];
  /** Outcome to preselect from the criteria; null without criteria. */
  outcome_hint?: OutcomeHint | null;
  form: { fields: string[]; deliverables: string[]; questionnaires: string[] };
  /** What the decision rests on and what is missing, as the project stands now. */
  readiness?: CheckpointReadiness;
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

/**
 * The stored progress of a step. `done` is the stored tick only; use
 * `CurrentStepView.done` for the state the page shows.
 */
export type StepProgress = {
  done: boolean;
  done_at: string | null;
  done_by_name: string | null;
  deliverables: Record<string, string>;
  /** Stored override; absent on entries written before 0.10 (a ticked one counts as "done"). */
  manual?: StepManualState | null;
  manual_at?: string | null;
  manual_by_name?: string | null;
};

/** How a step counts as done: all bound fields and deliverables filled, or marked by hand. */
export type StepDoneSource = "contents" | "manual";

/** An override of the computed step state: marked done anyway, or un-ticked. */
export type StepManualState = "done" | "not_done";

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

/** A deliverable slot of a step. */
export type StepDeliverable = {
  key: string;
  label: string;
  kind: DeliverableKind;
  description?: string;
  /** Link to a template for the document, if the method gives one. */
  template_url?: string | null;
  /** Whether a value is given. */
  filled?: boolean;
};

/**
 * A step of the current phase.
 *
 * `done` is computed in one place on the server: a step with bound fields or
 * deliverables is done when all are filled, a step with neither when ticked;
 * a stored override (`manual`) wins in both directions. Ticking sends
 * `PUT .../steps/{key}` with `{done: true|false}`: it toggles the shown state
 * and stores an override only where it differs from the contents.
 */
export type CurrentStepView = {
  key: string;
  label: string;
  description: string;
  help?: string | null;
  deliverables: StepDeliverable[];
  /** Keys of the method fields bound to the step, in method order of the step. */
  fields: string[];
  done: boolean;
  /** Set when the step was marked done by hand (override "done"); null otherwise. */
  done_at: string | null;
  done_by_name: string | null;
  deliverable_values: Record<string, string>;
  /** Why the step is done: `contents`, `manual`; null when not done. */
  done_source?: StepDoneSource | null;
  /** The stored override, if any. */
  manual?: StepManualState | null;
  /** Who set the override and when (either direction). */
  manual_at?: string | null;
  manual_by_name?: string | null;
  /** Bound fields still empty. */
  missing_fields?: string[];
  /** Bound fields and deliverables filled, of all bound ones (0 of 0 for a plain step). */
  contents?: { filled: number; total: number };
};

/** State of an item on the phase path: done (step done, checkpoint passed), current, or later. */
export type PathItemState = "done" | "current" | "later";

/**
 * One item of the phase path, in method order: steps in order, a checkpoint
 * right after the step its `position.after_step` names, phase-end checkpoints
 * last. The first item not done (optional checkpoints aside) is `current`.
 * `after_checkpoint` names the nearest required checkpoint before the item
 * that has not passed (null when none, or when the item is done). Greyed is a
 * cue, not a lock. Details live in `steps` and `checkpoints` by `key`.
 */
export type PathItem = {
  kind: "step" | "checkpoint";
  key: string;
  label: string;
  state: PathItemState;
  after_checkpoint: CheckpointRef | null;
  /** A checkpoint with `required: false`. */
  optional: boolean;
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
  /** The phase as one ordered list of steps and checkpoints. */
  path?: PathItem[];
  /**
   * Every field that belongs to the phase, in method order: bound to a step,
   * named by a checkpoint form, expected from this phase on and empty, or
   * expected from the phase a phase-end checkpoint leads into.
   */
  field_keys?: string[];
  /** The fields of `field_keys` bound to no step ("Other details"). */
  other_fields?: string[];
};

export type ProjectFieldView = {
  key: string;
  label: string;
  type: FieldType | (string & {});
  options: { key: string; label: string }[];
  required_from_phase: string | null;
  help: string;
  missing: boolean;
  /** Placeholder text from the method. */
  example?: string | null;
  /** Whether a value is given. */
  filled?: boolean;
  /** The value as text: option labels for choice fields, "Yes"/"No", null when empty. */
  display?: string | null;
};

/** Who fills a role on a track, from the method's `roles[].filled_by`. */
export type RoleFilledBy = {
  track_key: string;
  track_label: string;
  label: string;
};

export type RoleAvailable = {
  key: string;
  label: string;
  description: string;
  /** RACI letter of the role in the current phase, also when nobody holds it. */
  raci?: RaciLetter | null;
  /** The entry for the project's track, or every entry when it has no track; empty when unset. */
  filled_by?: RoleFilledBy[];
};

/** A decision in the record of an ended project. */
export type CompletedDecision = {
  id: string;
  kind: DecisionKind;
  checkpoint_key: string | null;
  checkpoint_label: string | null;
  outcome_key: string | null;
  outcome_label: string | null;
  effect: ProjectEffect | null;
  decision_date: string;
  decided_by_name: string | null;
  authority_label: string | null;
  on_behalf: string | null;
  admin_override: boolean;
  phase_before_label: string | null;
  phase_after_label: string | null;
};

/** A deliverable given on any step of any phase. */
export type CompletedDeliverable = {
  phase_key: string;
  phase_label: string;
  step_key: string;
  step_label: string;
  key: string;
  label: string;
  kind: DeliverableKind;
  value: string;
};

/**
 * The short record of a stopped or completed project: the decisions that
 * stand (not superseded), oldest first, and every deliverable given.
 */
export type CompletedRecord = {
  status: ProjectStatus;
  end_state_key: string | null;
  end_state_label: string | null;
  decisions: CompletedDecision[];
  deliverables: CompletedDeliverable[];
};

/**
 * Something only an administrator can fix about a team authority:
 * `team_not_linked` (no team bound for the method) or `team_without_members`.
 * Sent as `admin_hint` on every `AuthorityState`; show it to admins only.
 */
export type AuthorityAdminHint = "team_not_linked" | "team_without_members";

/** Properties 0.10 adds to `AuthorityState` (decisionTypes.ts). */
export type AuthorityStateExtras = { admin_hint?: AuthorityAdminHint | null };

/** Properties 0.10 adds to a snapshot field (decisionTypes.ts `Snapshot.fields`). */
export type SnapshotFieldExtras = {
  /** The value as text with option labels; filled in for older snapshots too. */
  display?: string | null;
};

/** Properties 0.10 adds to a snapshot (decisionTypes.ts `Snapshot`). */
export type SnapshotExtras = {
  /** Readiness frozen at submission; absent on older snapshots and self-assessments. */
  readiness?: SnapshotReadiness;
  /** Items missing at submission; absent on older snapshots and self-assessments. */
  missing?: ReadinessItem[];
};

/** A snapshot with the 0.10 additions. */
export type SnapshotWithExtras = Snapshot &
  SnapshotExtras & {
    fields: (Snapshot["fields"][number] & SnapshotFieldExtras)[];
    steps: (Snapshot["steps"][number] & {
      done_source?: StepDoneSource | null;
    })[];
  };

/**
 * Properties 0.10 adds to an attempt view (`GET /api/funnel/attempts/{id}`,
 * `open_attempt` on a checkpoint, up-for-decision lists, sessions): what the
 * decide form needs beyond `AttemptBase`.
 */
export type AttemptDecideExtras = {
  rule?: CheckpointRule | null;
  required?: boolean;
  criteria?: CheckpointCriterion[];
  outcome_hint?: OutcomeHint | null;
  /** Required earlier checkpoints not passed (forward outcomes refused); open attempts only. */
  blocked_by?: CheckpointRef[];
  /** Live readiness of an open submission's checkpoint; null when decided or out of phase. */
  readiness?: CheckpointReadiness | null;
  /** `snapshot.missing`, for convenience; null for snapshots without it. */
  missing_at_submission?: ReadinessItem[] | null;
  /** Who still has to act (all deciders once closed), by display name. */
  decider_names?: string[];
  caller_role?: CallerRole;
  /** Prefill for "Recorded on behalf of". */
  on_behalf_default?: string | null;
};

/** Properties 0.10 adds to `AttemptEmail` (decisionTypes.ts). */
export type AttemptEmailExtras = {
  /** Path of the decision page: `/projects/{identifier}/decide/{checkpoint_key}`. */
  decide_path?: string;
};

/** An attempt view as the decision page loads it. */
export type DecisionAttemptView = AttemptView &
  AttemptDecideExtras & { snapshot: SnapshotWithExtras | null };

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
  /** The short record of a stopped or completed project; null while it runs. */
  record?: CompletedRecord | null;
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

/**
 * Body of `PUT /projects/{id}/roles/{assignment_id}`: the same as adding;
 * `role_key` must be the assignment's role. The assignment keeps its place
 * among the holders, so the header Business Owner follows when the first
 * holder is replaced, and an open submission waits for the new holder.
 */
export type ReplaceRoleBody = AddRoleBody;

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
  /**
   * Keys of the criteria ticked. When sent and incomplete, a passing outcome
   * needs a rationale (422 otherwise); leave it out to skip the check.
   */
  criteria_ticked?: string[] | null;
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
