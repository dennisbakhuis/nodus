/** Starting points and presets for new elements. */

import type {
  CheckpointRule,
  MethodCheckpoint,
  MethodDefinition,
  MethodOutcome,
} from "../../funnel/methodTypes";
import { slugify } from "./keys";
import { addCheckpoint, type Added } from "./operations";

export type CheckpointPreset =
  | "decision"
  | "self-check"
  | "self-assessment"
  | "notify-wait";

export const PRESET_LABELS: Record<
  CheckpointPreset,
  { label: string; hint: string; name: string }
> = {
  decision: {
    label: "Decision",
    hint: "An authority decides: go, hold, return or stop.",
    name: "Decision",
  },
  "self-check": {
    label: "Self-check",
    hint: "The team ticks a list of criteria and records the result.",
    name: "Self-check",
  },
  "self-assessment": {
    label: "Self-assessment",
    hint: "Passes by itself when every answer is safe.",
    name: "Self-assessment",
  },
  "notify-wait": {
    label: "Notify and wait",
    hint: "Passes unless someone objects within a number of working days.",
    name: "Notify and wait",
  },
};

/** The method a new process starts from. */
export function newMethodTemplate(): MethodDefinition {
  return {
    schema_version: 1,
    meta: { key: "", name: "New method", description: "" },
    settings: {
      item_word: "project",
      identifier_prefix: "INN",
      review_period_days: 90,
      allow_editor_approval: false,
    },
    tracks: [],
    path_groups: [],
    roles: [{ key: "owner", label: "Owner" }],
    authorities: [
      { key: "owner", label: "Owner", kind: "role", role_key: "owner" },
    ],
    fields: [],
    questionnaires: [],
    phases: [
      {
        key: "explore",
        label: "Explore",
        description: "",
        raci: { owner: "A" },
        steps: [{ key: "describe", label: "Describe the idea" }],
        checkpoints: [],
      },
      {
        key: "deliver",
        label: "Deliver",
        description: "",
        raci: { owner: "A" },
        steps: [{ key: "build", label: "Build and hand over" }],
        checkpoints: [
          {
            key: "delivery-decision",
            label: "Delivery decision",
            position: "phase_end",
            rule: "authority_decides",
            authorities: ["owner"],
            outcomes: [
              {
                key: "done",
                label: "Done",
                effect: "complete",
                end_state: "completed",
              },
              { key: "hold", label: "Hold", effect: "hold" },
              {
                key: "return",
                label: "Return to Explore",
                effect: "return",
                target_phase: "explore",
              },
              {
                key: "stop",
                label: "Stop",
                effect: "stop",
                end_state: "stopped",
                requires_rationale: true,
              },
            ],
          },
        ],
      },
    ],
    end_states: [
      { key: "stopped", label: "Stopped", kind: "stopped" },
      { key: "completed", label: "Completed", kind: "completed" },
    ],
  };
}

function firstEnd(def: MethodDefinition, kind: "stopped" | "completed") {
  return def.end_states?.find((e) => e.kind === kind)?.key ?? null;
}

function passOutcome(
  def: MethodDefinition,
  phaseKey: string,
  label: string,
): MethodOutcome {
  const isLast = def.phases[def.phases.length - 1]?.key === phaseKey;
  const done = firstEnd(def, "completed");
  if (isLast && done) {
    return { key: "pass", label, effect: "complete", end_state: done };
  }
  return { key: "pass", label, effect: "advance" };
}

function stopOutcome(def: MethodDefinition): MethodOutcome {
  return {
    key: "stop",
    label: "Stop",
    effect: "stop",
    end_state: firstEnd(def, "stopped"),
    requires_rationale: true,
  };
}

/** Add a checkpoint at the end of a phase with the outcomes a preset implies. */
export function addCheckpointPreset(
  def: MethodDefinition,
  phaseKey: string,
  preset: CheckpointPreset,
  label?: string,
): Added {
  const name = label ?? PRESET_LABELS[preset].name;
  const index = def.phases.findIndex((p) => p.key === phaseKey);
  const earlier = index > 0 ? def.phases[index - 1] : undefined;
  const firstAuthority = def.authorities?.[0]?.key;
  const base: Partial<MethodCheckpoint> = {
    position: "phase_end",
    form: {},
    required: true,
  };
  let extra: Partial<MethodCheckpoint>;
  const rule = (r: CheckpointRule) => r;
  switch (preset) {
    case "decision": {
      const outcomes: MethodOutcome[] = [
        passOutcome(def, phaseKey, "Go"),
        {
          key: "hold",
          label: "Hold",
          effect: "hold",
          requires_rationale: true,
        },
      ];
      outcomes[0] = { ...outcomes[0]!, key: "go", allows_conditions: true };
      if (earlier) {
        outcomes.push({
          key: "return",
          label: `Return to ${earlier.label}`,
          effect: "return",
          target_phase: earlier.key,
          requires_rationale: true,
        });
      }
      outcomes.push(stopOutcome(def));
      extra = {
        ...base,
        rule: rule("authority_decides"),
        authorities: firstAuthority ? [firstAuthority] : [],
        outcomes,
      };
      break;
    }
    case "self-check":
      extra = {
        ...base,
        rule: rule("team_records"),
        form: {
          criteria: [
            { key: slugify("First criterion"), label: "First criterion" },
          ],
        },
        authorities: [],
        outcomes: [
          passOutcome(def, phaseKey, "Pass"),
          { key: "not-yet", label: "Not yet", effect: "stay" },
        ],
      };
      break;
    case "self-assessment":
      extra = {
        ...base,
        rule: rule("auto_if_safe"),
        form: {
          questionnaires: def.questionnaires?.[0]
            ? [def.questionnaires[0].key]
            : [],
        },
        authorities: [],
        outcomes: [
          passOutcome(def, phaseKey, "Pass"),
          { key: "revise", label: "Revise and resubmit", effect: "stay" },
        ],
      };
      break;
    case "notify-wait":
      extra = {
        ...base,
        rule: rule("objection_window"),
        wait_days: 5,
        authorities: firstAuthority ? [firstAuthority] : [],
        outcomes: [passOutcome(def, phaseKey, "Proceed"), stopOutcome(def)],
      };
      break;
  }
  return addCheckpoint(def, phaseKey, name, extra);
}
