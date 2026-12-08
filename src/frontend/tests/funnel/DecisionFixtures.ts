import type {
  AttemptView,
  AuthorityState,
  CheckpointAttemptView,
  DecisionSession,
  SessionDetail,
} from "../../src/funnel/decisionTypes";
import type {
  CheckpointAttempt,
  CheckpointView,
  ProjectOutcome,
} from "../../src/funnel/projectTypes";
import { boardCheckpoint, makeDetail } from "./ProjectFixtures";
import { project } from "./FunnelPageFixtures";

export function authority(
  overrides: Partial<AuthorityState> = {},
): AuthorityState {
  return {
    key: "board",
    label: "Decision board",
    kind: "team",
    team: { id: "t1", name: "Board team" },
    bound: true,
    members: [
      { user_id: "m1", name: "Mira Member", department: "Strategy" },
      { user_id: "m2", name: "Noor Member", department: null },
    ],
    role_key: null,
    role_holders: [],
    note: null,
    status: "pending",
    outcome_key: null,
    outcome_label: null,
    decided_by_name: null,
    decided_at: null,
    on_behalf: null,
    admin_override: false,
    rationale: null,
    vote_for: null,
    vote_against: null,
    veto: false,
    ...overrides,
  };
}

export const outcomes: ProjectOutcome[] = [
  {
    key: "go",
    label: "Go",
    effect: "advance",
    target_phase: null,
    end_state: null,
    requires_rationale: false,
    allows_conditions: true,
    sets_path: null,
  },
  {
    key: "revise",
    label: "Revise",
    effect: "return",
    target_phase: "idea",
    end_state: null,
    requires_rationale: false,
    allows_conditions: false,
    sets_path: null,
  },
];

const base = {
  id: "att1",
  status: "open" as const,
  checkpoint_key: "board",
  checkpoint_label: "Board decision",
  attempt_no: 1,
  ask: "Decision board: decide on Board decision",
  recommendation: "Go ahead with the pilot",
  evidence: [{ label: "Business case", url: "https://example.org/case" }],
  target_date: "2026-12-10",
  submitted_at: "2026-12-01T09:00:00Z",
  submitted_by_name: "Sam Submitter",
  snapshot: {
    taken_at: "2026-12-01T09:00:00Z",
    phase_key: "demo",
    phase_label: "Demonstration",
    steps: [
      {
        key: "build-demo",
        label: "Build the demo",
        done: true,
        done_at: null,
        done_by_name: null,
        deliverables: [
          {
            key: "report",
            label: "Demo report",
            kind: "link" as const,
            value: "https://example.org/report",
          },
        ],
      },
    ],
    fields: [{ key: "budget", label: "Budget", value: 5 }],
    open_actions: [],
  },
  authorities: [authority()],
  outcomes,
  session_id: null,
  paired_with: [],
  withdrawal: null,
  decision: null,
  can_decide: true,
  decide_as: [{ authority_key: "board", mode: "member" as const }],
  excluded_reason: null,
  can_withdraw: false,
};

export function attemptView(overrides: Partial<AttemptView> = {}): AttemptView {
  return { ...base, project: project(), ...overrides };
}

export function checkpointAttempt(
  overrides: Partial<CheckpointAttemptView> = {},
): CheckpointAttemptView {
  return { ...base, project: null, ...overrides };
}

export function openCheckpoint(
  overrides: Partial<CheckpointView> = {},
): CheckpointView {
  return {
    ...boardCheckpoint,
    outcomes,
    state: "open",
    open_attempt: checkpointAttempt(),
    deciders: [authority()],
    can_submit: false,
    can_withdraw: false,
    can_decide: true,
    decide_as: [{ authority_key: "board", mode: "member" }],
    excluded_reason: null,
    ...overrides,
  };
}

export function decisionSession(
  overrides: Partial<DecisionSession> = {},
): DecisionSession {
  return {
    id: "s1",
    title: "December board",
    held_on: "2026-12-04",
    team: { id: "t1", name: "Board team" },
    notes: null,
    created_by_name: "Mira Member",
    created_at: "2026-12-01T09:00:00Z",
    closed_at: null,
    item_count: 2,
    decided_count: 0,
    can_manage: true,
    ...overrides,
  };
}

export function sessionDetail(
  attempts: AttemptView[],
  overrides: Partial<DecisionSession> = {},
): SessionDetail {
  return {
    ...decisionSession({ item_count: attempts.length, ...overrides }),
    items: attempts.map((attempt, i) => ({ position: i, attempt })),
  };
}

export const baseDecision = makeDetail().decisions[0] as CheckpointAttempt;
