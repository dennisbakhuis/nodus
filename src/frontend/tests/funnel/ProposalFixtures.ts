import type {
  IntakeMethod,
  Proposal,
  TriageResult,
} from "../../src/funnel/proposalTypes";

export function triage(overrides: Partial<TriageResult> = {}): TriageResult {
  return {
    kind: "proceed",
    result_key: null,
    label: null,
    method_key: "five-phase",
    method_name: "Five-phase funnel",
    track_key: null,
    track_label: null,
    tracks: [],
    advice: "",
    missing: [],
    ...overrides,
  };
}

export function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: "pr1",
    status: "submitted",
    method_key: "five-phase",
    method_name: "Five-phase funnel",
    title: "Digital twin of the grid",
    summary: "Model the grid",
    division: "Operations",
    business_owner: { person_id: null, name: "Alex Business" },
    suggested_track_key: null,
    suggested_track_label: null,
    intake_answers: { novel: true },
    computed_result: triage(),
    justification: null,
    final_result: null,
    direct: false,
    override_reason: null,
    proposer: { user_id: "u2", name: "Pat Proposer" },
    technology: null,
    submitted_at: "2026-11-10T09:00:00Z",
    edited_at: null,
    decided_at: null,
    decided_by_name: null,
    decline_reason: null,
    withdraw_reason: null,
    project_identifier: null,
    second_project_identifier: null,
    previous_id: null,
    next_id: null,
    created_at: "2026-11-09T09:00:00Z",
    updated_at: "2026-11-10T09:00:00Z",
    permissions: {
      can_edit: false,
      can_submit: false,
      can_delete: false,
      can_withdraw: false,
      can_resubmit: false,
      can_accept: false,
      can_decline: false,
    },
    ...overrides,
  };
}

export const INTAKE_METHODS: IntakeMethod[] = [
  {
    key: "five-phase",
    name: "Five-phase funnel",
    item_word: "project",
    mode: "validated",
    who_may_start: "reader",
    can_start: true,
    tracks: [
      { key: "tech", label: "Technical services" },
      { key: "biz", label: "Business services" },
    ],
    intake: {
      questions: [
        {
          key: "novel",
          text: "Is the approach new to the organisation?",
          help: "Not used here before.",
        },
        {
          key: "uncertain",
          text: "Is the outcome uncertain?",
          help: "",
        },
      ],
    },
  },
];
