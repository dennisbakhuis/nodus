import type {
  RadarMismatch,
  TechnologyEvidence,
} from "../../src/funnel/radarTypes";

export const evidence: TechnologyEvidence = {
  technology_id: "t1",
  topic_slug: "digital-twin",
  name: "Digital twin",
  summary: "3 linked projects: 1 in Demonstration, 1 on hold, 1 stopped",
  counts: {
    total: 3,
    active: 2,
    by_status: { active: 1, on_hold: 1, stopped: 1 },
  },
  projects: [
    {
      identifier: "INN-0001",
      title: "Grid twin",
      phase_key: "demo",
      phase_label: "Demonstration",
      status: "active",
      relevance: "Core enabler",
      last_decision: {
        checkpoint_label: "Board decision",
        outcome_label: "Go",
        effect: "advance",
        decision_date: "2026-10-01",
      },
      stop_reason: null,
      lesson_learned: null,
    },
    {
      identifier: "INN-0002",
      title: "Substation twin",
      phase_key: "explore",
      phase_label: "Exploration",
      status: "on_hold",
      relevance: "Second site",
      last_decision: null,
      stop_reason: null,
      lesson_learned: null,
    },
    {
      identifier: "INN-0003",
      title: "Cable twin",
      phase_key: "explore",
      phase_label: "Exploration",
      status: "stopped",
      relevance: "Cables",
      last_decision: null,
      stop_reason: "No data",
      lesson_learned: "Sensor data was too sparse",
    },
  ],
};

export const mismatch: RadarMismatch = {
  technology_id: "t1",
  topic_slug: "digital-twin",
  name: "Digital twin",
  ring: "Invest",
  registry_status: "On Radar",
  reason_key: "invest_without_active_project",
  reason: "The ring is Invest but no project is active.",
  projects: [
    {
      identifier: "INN-0003",
      title: "Cable twin",
      phase_label: "Exploration",
      status: "stopped",
    },
  ],
};

export function funnelAccessMock(state: { canView: boolean }) {
  return {
    useFunnelAccess: () => ({
      enabled: state.canView,
      canView: state.canView,
      tabLabel: "Projects",
      isLoading: false,
    }),
  };
}
