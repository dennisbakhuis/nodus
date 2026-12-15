/** Types of the proposals and triage API (`/api/funnel/proposals`). */

export type ProposalStatus =
  | "draft"
  | "submitted"
  | "accepted"
  | "declined"
  | "withdrawn";

export type TriageKind =
  | "proceed"
  | "track"
  | "paired"
  | "method"
  | "stop"
  | "none";

export type TriageResult = {
  kind: TriageKind;
  result_key: string | null;
  label: string | null;
  method_key: string;
  method_name: string | null;
  track_key: string | null;
  track_label: string | null;
  tracks: { key: string; label: string }[];
  advice: string;
  missing: string[];
};

export type FinalResultKind = "proceed" | "track" | "paired";

export type FinalResult = {
  kind: FinalResultKind;
  method_key: string;
  track_key: string | null;
  tracks: string[];
  overridden: boolean;
};

export type ProposalPermissions = {
  can_edit: boolean;
  can_submit: boolean;
  can_delete: boolean;
  can_withdraw: boolean;
  can_resubmit: boolean;
  can_accept: boolean;
  can_decline: boolean;
};

export type ProposalTechnology = {
  technology_id: string;
  name: string;
  topic_slug: string;
  relevance: string;
};

export type Proposal = {
  id: string;
  status: ProposalStatus;
  method_key: string;
  method_name: string;
  title: string;
  summary: string;
  division: string | null;
  business_owner: { person_id: string | null; name: string } | null;
  suggested_track_key: string | null;
  suggested_track_label: string | null;
  intake_answers: Record<string, boolean | null>;
  computed_result: TriageResult | null;
  justification: string | null;
  final_result: FinalResult | null;
  direct: boolean;
  override_reason: string | null;
  proposer: { user_id: string | null; name: string };
  technology: ProposalTechnology | null;
  submitted_at: string | null;
  edited_at: string | null;
  decided_at: string | null;
  decided_by_name: string | null;
  decline_reason: string | null;
  withdraw_reason: string | null;
  project_identifier: string | null;
  second_project_identifier: string | null;
  previous_id: string | null;
  next_id: string | null;
  created_at: string;
  updated_at: string;
  permissions: ProposalPermissions;
};

export type IntakeQuestion = { key: string; text: string; help: string };

export type IntakeMode = "validated" | "direct";

export type IntakeStarter = "reader" | "writer";

export type DivisionField = {
  label: string;
  help: string;
  options: { key: string; label: string }[];
};

export type IntakeMethod = {
  key: string;
  name: string;
  item_word: string;
  mode: IntakeMode;
  who_may_start: IntakeStarter;
  can_start: boolean;
  tracks: { key: string; label: string }[];
  intake: { questions: IntakeQuestion[] } | null;
  /** The method's select field with key `division`, asked at intake in place of free text. */
  division_field?: DivisionField | null;
};

export type ProcessInfo = {
  description: string;
  phases: { key: string; label: string }[];
};

export type IntakeAnswers = Record<string, boolean | null>;

export type ProposalBody = {
  method_key?: string;
  title?: string;
  summary?: string;
  division?: string | null;
  business_owner_person_id?: string | null;
  business_owner_name?: string | null;
  suggested_track_key?: string | null;
  intake_answers?: IntakeAnswers;
  technology_id?: string | null;
  relevance?: string | null;
};

export type ProposalEditBody = ProposalBody & { justification?: string };

export type ResubmitBody = ProposalBody & {
  justification?: string;
  draft?: boolean;
};

export type AcceptBody = {
  kind?: FinalResultKind;
  method_key?: string;
  track_key?: string | null;
  tracks?: string[];
  override_reason?: string | null;
  /** The proposal's updated_at as shown; accepting fails when it changed since. */
  seen_updated_at?: string;
};

export type ProposalListQuery = {
  status?: ProposalStatus;
  mine?: boolean;
  q?: string;
};

export type ProposalList = { items: Proposal[]; total: number };

export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = {
  draft: "Draft",
  submitted: "Waiting for validation",
  accepted: "Accepted",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

/** Plain-words headline of a triage result. */
export function triageHeadline(result: TriageResult): string {
  switch (result.kind) {
    case "proceed":
      return "This fits the process";
    case "track":
      return "This fits the process";
    case "paired":
      return `This will run as two linked projects: ${result.tracks
        .map((t) => t.label)
        .join(" and ")}`;
    case "method":
      return `This belongs in another process: ${
        result.method_name ?? result.method_key
      }`;
    case "stop":
      return "This looks like a regular improvement";
    case "none":
      return "";
  }
}

/** Secondary line of a triage result (suggested track or advice). */
export function triageDetail(result: TriageResult): string {
  if (result.kind === "track" && result.track_label) {
    return `Suggested track: ${result.track_label}`;
  }
  if (result.kind === "stop") return result.advice;
  return "";
}

export type ProposalOutcomeTone = "neutral" | "info" | "success" | "warning";

/**
 * Plain-words result of a proposal, shown first on its card.
 *
 * Parameters
 * ----------
 * proposal
 *     The proposal.
 *
 * Returns
 * -------
 * The tone, the text before any project link and the project identifiers.
 */
export function proposalOutcome(proposal: Proposal): {
  tone: ProposalOutcomeTone;
  text: string;
  projects: string[];
} {
  const projects = [
    proposal.project_identifier,
    proposal.second_project_identifier,
  ].filter((id): id is string => Boolean(id));
  switch (proposal.status) {
    case "accepted":
      return {
        tone: "success",
        text: proposal.direct ? "Started directly as" : "Accepted, became",
        projects,
      };
    case "declined":
      return {
        tone: "warning",
        text: proposal.decline_reason
          ? `Declined: ${proposal.decline_reason}`
          : "Declined",
        projects: [],
      };
    case "submitted":
      return { tone: "info", text: "Waiting for validation", projects: [] };
    case "withdrawn":
      return { tone: "neutral", text: "Withdrawn", projects: [] };
    case "draft":
      return { tone: "neutral", text: "Draft", projects: [] };
  }
}

/**
 * Track of the final result by label, never by key.
 *
 * Parameters
 * ----------
 * final
 *     The final result of an accepted proposal.
 * trackLabels
 *     Labels of the known tracks by key.
 * suggested
 *     Key and label of the suggested track, used when the label is unknown.
 */
export function finalSummary(
  final: FinalResult,
  trackLabels: Record<string, string>,
  suggested: { key: string | null; label: string | null },
): string {
  if (final.kind === "paired") {
    const labels = final.tracks
      .map((key) => trackLabels[key])
      .filter((label): label is string => Boolean(label));
    return labels.length > 0
      ? `Two linked projects: ${labels.join(" and ")}`
      : "Two linked projects";
  }
  const label = final.track_key
    ? (trackLabels[final.track_key] ??
      (suggested.key === final.track_key ? suggested.label : null))
    : null;
  return label ? `Project on track ${label}` : "Project";
}

export type StartLabel = "Start a project" | "Propose a project";

/**
 * Wording of the entry point to the proposal form for the caller.
 *
 * Parameters
 * ----------
 * methods
 *     The intake methods, or null while they are unknown.
 *
 * Returns
 * -------
 * "Start a project" when every method the caller may start has direct
 * intake, "Propose a project" otherwise, while unknown or when no method is
 * published (the form then says so), and null when methods are published
 * but the caller may start a project in none of them.
 */
export function startLabel(methods: IntakeMethod[] | null): StartLabel | null {
  if (methods === null || methods.length === 0) return "Propose a project";
  const startable = methods.filter((m) => m.can_start);
  if (startable.length === 0) return null;
  return startable.every((m) => m.mode === "direct")
    ? "Start a project"
    : "Propose a project";
}

/**
 * Whether the funnel menu needs its "Proposals" entry.
 *
 * Parameters
 * ----------
 * methods
 *     The intake methods, or null while they are unknown.
 * failed
 *     Whether the methods could not be loaded.
 * counts
 *     The caller's proposals that are sent and still open (drafts are not
 *     counted, they are listed under My work), and those waiting for the
 *     caller's validation.
 *
 * Returns
 * -------
 * True when a published method validates proposals, when the caller has a
 * sent proposal that is still open, when one waits for them, or when the
 * methods could not be loaded. False when every method starts projects
 * directly and nothing is open.
 */
export function proposalsViewNeeded(
  methods: IntakeMethod[] | null,
  failed: boolean,
  counts: { sent?: number; proposals_to_validate?: number },
): boolean {
  if (failed) return true;
  if ((counts.sent ?? 0) > 0) return true;
  if ((counts.proposals_to_validate ?? 0) > 0) return true;
  return (methods ?? []).some((m) => m.mode === "validated");
}
