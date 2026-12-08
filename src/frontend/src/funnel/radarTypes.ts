/** Types of the radar and funnel integration endpoints. */

import type { ProjectStatus } from "./projectTypes";

export type EvidenceDecision = {
  checkpoint_label: string | null;
  outcome_label: string | null;
  effect: string | null;
  decision_date: string | null;
};

export type EvidenceProject = {
  identifier: string;
  title: string;
  phase_key: string;
  phase_label: string;
  status: ProjectStatus;
  relevance: string;
  last_decision: EvidenceDecision | null;
  stop_reason: string | null;
  lesson_learned: string | null;
};

export type TechnologyEvidence = {
  technology_id: string;
  topic_slug: string;
  name: string;
  summary: string;
  counts: {
    total: number;
    active: number;
    by_status: Partial<Record<ProjectStatus, number>>;
  };
  projects: EvidenceProject[];
};

export type ProjectActivityKind =
  | "started"
  | "phase_changed"
  | "stopped"
  | "completed";

export type ProjectActivityEvent = {
  kind: ProjectActivityKind;
  at: string;
  project_identifier: string;
  project_title: string;
  phase_before_label: string | null;
  phase_after_label: string | null;
  lesson_learned: string | null;
};

export type ProjectActivityItem = {
  technology_id: string;
  topic_slug: string;
  name: string;
  ring: string | null;
  activity: ProjectActivityEvent[];
};

export type CycleProjectActivity = {
  cycle_id: string;
  period: { start: string; end: string | null };
  items: ProjectActivityItem[];
};

export type MismatchReasonKey =
  | "invest_without_active_project"
  | "monitor_with_late_project"
  | "inactive_with_active_projects"
  | "all_projects_stopped";

export type MismatchProject = {
  identifier: string;
  title: string;
  phase_label: string;
  status: ProjectStatus;
};

export type RadarMismatch = {
  technology_id: string;
  topic_slug: string;
  name: string;
  ring: string | null;
  registry_status: string;
  reason_key: MismatchReasonKey;
  reason: string;
  projects: MismatchProject[];
};

export type RadarMismatches = { items: RadarMismatch[]; total: number };

export type ProjectInitiative = {
  initiative_id: string;
  title: string;
  description: string;
  status: string;
  technology_id: string;
  technology_name: string;
  linked_at: string;
  linked_by_name: string | null;
};

export type ConvertInitiativeBody = {
  method_key?: string;
  track_key?: string | null;
  relevance?: string;
  title?: string;
};

export type ConvertInitiativeResult = {
  project: {
    identifier: string;
    title: string;
    phase_key: string;
    phase_label: string;
    status: ProjectStatus;
  };
  initiative_id: string;
};

export type NominateTechnologyBody = {
  name: string;
  summary: string;
  relevance: string;
};

export type InitiativeProjectRef = { identifier: string; title: string };
