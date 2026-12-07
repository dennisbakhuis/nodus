import type {
  MyWork,
  ProjectAction,
  ProjectListItem,
} from "../../src/funnel/projectTypes";

export function project(
  overrides: Partial<ProjectListItem> = {},
): ProjectListItem {
  return {
    id: "p1",
    identifier: "INN-0001",
    title: "Grid digital twin",
    summary: "A twin of the grid",
    ask: "",
    method_key: "five-phase",
    method_name: "Five-phase funnel",
    method_version: 1,
    track_key: null,
    track_label: null,
    phase_key: "exploration",
    phase_label: "Exploration",
    phase_index: 1,
    phase_group: null,
    status: "active",
    status_reason: null,
    end_state_key: null,
    end_state_label: null,
    division: "Operations",
    business_owner: { person_id: null, name: "Alex Business" },
    maintainer: null,
    owner: { user_id: "u1", name: "Olive Owner" },
    last_reviewed_at: "2026-11-01T10:00:00Z",
    is_stale: false,
    open_action_count: 2,
    technologies: [],
    my_level: null,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-11-02T10:00:00Z",
    archived_at: null,
    paths: {},
    open_attempt: null,
    next_step: {
      phase_position: 2,
      phase_count: 5,
      steps_done: 0,
      steps_total: 0,
      steps_open_before_checkpoint: 0,
      checkpoint: {
        key: "gate",
        label: "Exploration gate",
        rule: "authority_decides",
        deciders: ["Architecture team"],
        has_assessment: false,
      },
    },
    strategic_priorities: [],
    next_decision_date: null,
    next_decision_overdue: false,
    can_record: false,
    ...overrides,
  };
}

export function action(overrides: Partial<ProjectAction> = {}): ProjectAction {
  return {
    id: "a1",
    project_identifier: "INN-0001",
    project_title: "Grid digital twin",
    kind: "follow_up",
    text: "Send the architecture note",
    owner_name: "Me",
    owner_user_id: "u1",
    due_date: "2026-12-10",
    is_overdue: false,
    status: "open",
    source_attempt_id: null,
    created_at: "2026-11-01T10:00:00Z",
    created_by_name: null,
    closed_at: null,
    closed_by_name: null,
    close_note: null,
    ...overrides,
  };
}

export function myWork(overrides: Partial<MyWork> = {}): MyWork {
  const base: MyWork = {
    owned: [],
    editing: [],
    maintaining: [],
    actions: [],
    attention: [],
    counts: {
      owned: 0,
      editing: 0,
      maintaining: 0,
      open_actions: 0,
      overdue_actions: 0,
      attention: 0,
      badge: 0,
    },
  };
  return { ...base, ...overrides };
}
