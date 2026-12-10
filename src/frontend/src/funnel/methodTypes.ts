/**
 * Types of the method definition document and of the methods API.
 *
 * The definition mirrors `app/schemas/method.py` and `docs/method-format.md`.
 * `help` and `meta.overview` are markdown (no raw HTML; images only as
 * `![Caption](figure:name)`). `editor_note` is plain text that the API sends
 * to admins only.
 */

export type AuthorityKind = "team" | "role";
export type FieldType =
  | "text"
  | "long_text"
  | "number"
  | "date"
  | "select"
  | "multi_select"
  | "url"
  | "boolean";
export type QuestionType = "yes_no" | "choice" | "number" | "text";
export type RaciLetter = "R" | "A" | "C" | "I";
export type DeliverableKind = "link" | "text";
export type CheckpointRule =
  | "auto_if_safe"
  | "team_records"
  | "authority_decides"
  | "objection_window";
export type OutcomeEffect =
  | "advance"
  | "hold"
  | "return"
  | "stop"
  | "complete"
  | "stay";
export type EndStateKind = "stopped" | "completed";

export type MethodMeta = {
  key: string;
  name: string;
  description?: string;
  version_label?: string;
  authors?: string[];
  notes?: string;
  url?: string | null;
  /** Markdown overview of the method, at most 40,000 characters. */
  overview?: string | null;
  /** Plain-text note for editors, at most 4,000 characters; sent to admins only. */
  editor_note?: string | null;
};

export type MethodSettings = {
  item_word?: string;
  identifier_prefix?: string;
  review_period_days?: number;
  allow_editor_approval?: boolean;
};

export type MethodTrack = {
  key: string;
  label: string;
  description?: string;
  /** Markdown help for readers, at most 8,000 characters; absent when empty. */
  help?: string | null;
};

export type MethodRole = {
  key: string;
  label: string;
  description?: string;
  /** Who fills the role per track: track key to a short label; absent when empty. */
  filled_by?: Record<string, string> | null;
};

export type MethodAuthority = {
  key: string;
  label: string;
  description?: string;
  /** Markdown help for readers, at most 8,000 characters; absent when empty. */
  help?: string | null;
  kind: AuthorityKind;
  role_key?: string | null;
};

export type MethodOption = { key: string; label: string };

export type MethodField = {
  key: string;
  label: string;
  type: FieldType;
  options?: MethodOption[];
  required_from_phase?: string | null;
  help?: string;
  /** Example value shown as placeholder, at most 200 characters; absent when empty. */
  example?: string | null;
};

export type NumberRange = { min?: number | null; max?: number | null };

export type MethodQuestion = {
  key: string;
  text: string;
  type: QuestionType;
  options?: MethodOption[];
  safe?: boolean | string[] | NumberRange | null;
  required?: boolean;
  section?: string | null;
  guidance?: string;
  guidance_url?: string | null;
  authority?: string | null;
};

export type MethodQuestionnaire = {
  key: string;
  label: string;
  intro?: string;
  /** Markdown help for readers, at most 8,000 characters; absent when empty. */
  help?: string | null;
  /** Plain-text note for editors, at most 4,000 characters; sent to admins only. */
  editor_note?: string | null;
  sections?: { key: string; label: string; description?: string }[];
  questions?: MethodQuestion[];
  authority?: string | null;
  on_safe?: "pass" | "notify_wait";
  on_flagged?: "decide" | "objection_window";
  wait_days?: number | null;
  always_review?: string[];
};

export type MethodDeliverable = {
  key: string;
  label: string;
  kind?: DeliverableKind;
  description?: string;
  /** Absolute http(s) link to a template for this deliverable; absent when empty. */
  template_url?: string | null;
};

export type MethodPath = {
  key: string;
  label: string;
  description?: string;
  /** Markdown help for readers, at most 8,000 characters; absent when empty. */
  help?: string | null;
};

export type MethodPathGroup = {
  key: string;
  label: string;
  description?: string;
  paths: MethodPath[];
};

export type MethodStep = {
  key: string;
  label: string;
  description?: string;
  /** Markdown help for readers, at most 8,000 characters; absent when empty. */
  help?: string | null;
  /** Plain-text note for editors, at most 4,000 characters; sent to admins only. */
  editor_note?: string | null;
  deliverables?: MethodDeliverable[];
  fields?: string[];
  tracks?: string[] | null;
  paths?: string[] | null;
};

export type CheckpointPosition = "phase_end" | { after_step: string };

export type MethodCriterion = {
  key: string;
  label: string;
  description?: string;
};

export type CheckpointForm = {
  questionnaires?: string[];
  fields?: string[];
  deliverables?: string[];
  criteria?: MethodCriterion[];
};

export type MethodOutcome = {
  key: string;
  label: string;
  description?: string;
  effect: OutcomeEffect;
  target_phase?: string | null;
  end_state?: string | null;
  requires_rationale?: boolean;
  allows_conditions?: boolean;
  sets_path?: string | null;
};

export type MethodCheckpoint = {
  key: string;
  label: string;
  description?: string;
  /** Markdown help for readers, at most 8,000 characters; absent when empty. */
  help?: string | null;
  /** Plain-text note for editors, at most 4,000 characters; sent to admins only. */
  editor_note?: string | null;
  position?: CheckpointPosition;
  form?: CheckpointForm;
  rule: CheckpointRule;
  authorities?: string[];
  wait_days?: number | null;
  outcomes?: MethodOutcome[];
  tracks?: string[] | null;
  paths?: string[] | null;
  required?: boolean;
};

export type MethodPhase = {
  key: string;
  label: string;
  description?: string;
  /** Markdown help for readers, at most 8,000 characters; absent when empty. */
  help?: string | null;
  /** Plain-text note for editors, at most 4,000 characters; sent to admins only. */
  editor_note?: string | null;
  group?: string | null;
  raci?: Record<string, RaciLetter>;
  steps?: MethodStep[];
  checkpoints?: MethodCheckpoint[];
};

export type MethodEndState = {
  key: string;
  label: string;
  description?: string;
  kind: EndStateKind;
};

export type IntakeResultKind =
  | "proceed"
  | "track"
  | "paired"
  | "method"
  | "stop";

export type IntakeQuestion = { key: string; text: string; help?: string };

export type IntakeCondition = { question: string; answer: boolean };

export type IntakeRule = {
  key: string;
  label: string;
  conditions?: IntakeCondition[];
  min_yes?: { count: number; questions?: string[] | null } | null;
  result: string;
};

export type IntakeResult = {
  key: string;
  label: string;
  kind: IntakeResultKind;
  track?: string | null;
  tracks?: string[];
  method?: string | null;
  advice?: string;
};

export type IntakeMode = "validated" | "direct";
export type IntakeStarter = "reader" | "writer";

export type MethodIntake = {
  /** `direct` starts the project on submission; default `validated`. */
  mode?: IntakeMode;
  /** Who may propose or start a project; default `reader`. */
  who_may_start?: IntakeStarter;
  questions?: IntakeQuestion[];
  rules?: IntakeRule[];
  results?: IntakeResult[];
};

export type MethodDefinition = {
  format?: string;
  schema_version: number;
  exported_at?: string | null;
  nodus_version?: string | null;
  meta: MethodMeta;
  settings?: MethodSettings;
  tracks?: MethodTrack[];
  path_groups?: MethodPathGroup[];
  roles?: MethodRole[];
  authorities?: MethodAuthority[];
  fields?: MethodField[];
  questionnaires?: MethodQuestionnaire[];
  phases: MethodPhase[];
  end_states?: MethodEndState[];
  intake?: MethodIntake;
};

export type IssueSeverity = "error" | "warning";

export type Issue = {
  severity: IssueSeverity;
  code: string;
  message: string;
  path: string;
};

export type VersionStatus = "draft" | "published" | "retired";

export type VersionSummary = {
  id: string;
  version: number;
  status: VersionStatus;
  label: string | null;
  change_summary: string | null;
  created_at: string;
  created_by_name: string | null;
  published_at: string | null;
  published_by_name: string | null;
};

export type MethodSummary = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  published_version: VersionSummary | null;
  draft_version: VersionSummary | null;
  version_count: number;
  project_count: number;
  proposal_count?: number;
  archived_at?: string | null;
  projects_by_version?: ProjectsByVersion[];
};

export type MethodDetail = MethodSummary & { versions: VersionSummary[] };

export type VersionDetail = VersionSummary & {
  method_key: string;
  method_name: string;
  definition: MethodDefinition;
  issues: Issue[];
};

export type Binding = {
  authority_key: string;
  label: string;
  kind: AuthorityKind;
  team_id: string | null;
  team_name: string | null;
};

export type BindingInput = { authority_key: string; team_id: string | null };

export type ComparisonChange = {
  kind: string;
  path: string;
  breaking: boolean;
  message: string;
};

export type Comparison = {
  compatible: boolean;
  changes: ComparisonChange[];
};

export type ValidationResult = {
  issues: Issue[];
  method_exists: boolean;
  comparison: Comparison | null;
};

export type SchemaError = { path: string; message: string };

export type ProjectsByVersion = {
  version: number;
  count: number;
  running: number;
};

export type MigrationMapping = {
  phases?: Record<string, string>;
  tracks?: Record<string, string | null>;
  paths?: Record<string, string | null>;
};

export type ProjectRef = {
  identifier: string;
  title: string;
  status: string;
  version: number;
  phase_key: string;
  phase_label: string | null;
  track_key: string | null;
  paths: Record<string, string>;
};

export type MigrationAttempt = {
  checkpoint_key: string | null;
  status: "open" | "draft";
};

export type WaitingRef = ProjectRef & { attempts: MigrationAttempt[] };

export type MigrationNeed = {
  key: string;
  label: string;
  projects: string[];
  group_key?: string;
};

export type MigrationNeeds = {
  phases: MigrationNeed[];
  tracks: MigrationNeed[];
  paths: MigrationNeed[];
};

export type MigrationPreview = {
  method_key: string;
  from_version: number | null;
  to_version: number;
  compatible: boolean;
  changes: ComparisonChange[];
  running_by_version: { version: number; count: number }[];
  candidates: number;
  would_move: string[];
  waiting: WaitingRef[];
  needs: MigrationNeeds;
  fields_set_aside: MigrationNeed[];
  strategy_required: boolean;
};

export type MigrationStrategy = "upgrade" | "new_projects_only" | "migrate";

export type MigrationResult = {
  to_version: number;
  strategy: MigrationStrategy;
  upgraded: string[];
  migrated: string[];
  waiting: string[];
};

export type PublishInput = {
  change_summary?: string;
  strategy?: "new_projects_only" | "migrate";
  mapping?: MigrationMapping;
};

export type PublishResult = VersionDetail & { migration: MigrationResult };

export type MappingIncomplete = {
  detail: string;
  code: "mapping_incomplete";
  missing: MigrationNeeds;
  invalid: string[];
};

export type VersionProjects = {
  version: number;
  status: VersionStatus;
  current: boolean;
  running: number;
  ended: number;
  projects: ProjectRef[];
};
