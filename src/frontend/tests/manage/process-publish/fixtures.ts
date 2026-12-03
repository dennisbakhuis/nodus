import type {
  MethodDefinition,
  MigrationPreview,
  VersionDetail,
} from "../../../src/funnel/methodTypes";

export const targetDefinition = {
  schema_version: 1,
  meta: { key: "m", name: "M" },
  phases: [
    { key: "idea", label: "Idea" },
    { key: "build", label: "Build" },
  ],
  tracks: [{ key: "fast", label: "Fast" }],
  path_groups: [
    {
      key: "scope",
      label: "Scope",
      paths: [{ key: "lean", label: "Lean" }],
    },
  ],
} as unknown as MethodDefinition;

export function versionDetail(
  over: Partial<VersionDetail> = {},
): VersionDetail {
  return {
    id: "v2",
    version: 2,
    status: "draft",
    label: null,
    change_summary: null,
    created_at: "2026-01-01T00:00:00Z",
    created_by_name: null,
    published_at: null,
    published_by_name: null,
    method_key: "m",
    method_name: "M",
    definition: targetDefinition,
    issues: [],
    ...over,
  };
}

export function preview(
  over: Partial<MigrationPreview> = {},
): MigrationPreview {
  return {
    method_key: "m",
    from_version: 1,
    to_version: 2,
    compatible: true,
    changes: [],
    running_by_version: [{ version: 1, count: 3 }],
    candidates: 3,
    would_move: ["INN-1", "INN-2"],
    waiting: [],
    needs: { phases: [], tracks: [], paths: [] },
    fields_set_aside: [],
    strategy_required: false,
    ...over,
  };
}

export function waitingRef(identifier: string) {
  return {
    identifier,
    title: "Waiting one",
    status: "active",
    version: 1,
    phase_key: "old",
    phase_label: "Old",
    track_key: null,
    paths: {},
    attempts: [{ checkpoint_key: "gate", status: "open" as const }],
  };
}

export const breakingPreview = preview({
  compatible: false,
  strategy_required: true,
  changes: [
    {
      kind: "phase_removed",
      path: "phases.old",
      breaking: true,
      message: "Phase Old was removed",
    },
  ],
  waiting: [waitingRef("INN-3")],
  needs: {
    phases: [{ key: "old", label: "Old", projects: ["INN-1", "INN-3"] }],
    tracks: [{ key: "slow", label: "Slow", projects: ["INN-2"] }],
    paths: [
      { key: "heavy", label: "Heavy", group_key: "scope", projects: ["INN-2"] },
    ],
  },
});
