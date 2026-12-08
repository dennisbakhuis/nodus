import type { MethodDefinition } from "./methodTypes";
import type { ProjectOutcome } from "./projectTypes";

export type OutcomeContext = {
  atPhaseEnd: boolean;
  /** `undefined` when the phases of the project are not known. */
  nextPhaseLabel?: string | null;
  phaseLabelOf: (key: string) => string;
  definition?: MethodDefinition | null;
};

/**
 * Resolve a route key to its label in the method definition.
 *
 * @param definition - The pinned method definition, when loaded.
 * @param key - The route key.
 */
export function pathLabel(
  definition: MethodDefinition | null | undefined,
  key: string,
): string {
  for (const group of definition?.path_groups ?? []) {
    const found = group.paths.find((p) => p.key === key);
    if (found) return found.label;
  }
  return key;
}

/**
 * Explain in words what recording an outcome does to the project.
 *
 * @param outcome - The outcome as the server resolved it.
 * @param context - Phase and route wording of the project.
 */
export function describeOutcomeEffect(
  outcome: ProjectOutcome,
  context: OutcomeContext,
): string {
  const parts: string[] = [];
  switch (outcome.effect) {
    case "advance":
      if (context.atPhaseEnd && context.nextPhaseLabel === undefined) {
        parts.push("moves the project to the next phase");
      } else {
        parts.push(
          context.atPhaseEnd && context.nextPhaseLabel
            ? `moves to ${context.nextPhaseLabel}`
            : "keeps the project in this phase and marks the checkpoint passed",
        );
      }
      break;
    case "hold":
      parts.push("puts the project on hold");
      break;
    case "return":
      parts.push(
        outcome.target_phase
          ? `returns the project to ${context.phaseLabelOf(outcome.target_phase)}`
          : "returns the project to an earlier phase",
      );
      break;
    case "stop":
      parts.push("stops the project");
      break;
    case "complete":
      parts.push("completes the project");
      break;
    default:
      parts.push("leaves the project where it is");
  }
  if (
    outcome.sets_path &&
    outcome.effect !== "stop" &&
    outcome.effect !== "complete"
  ) {
    parts.push(
      `sets the route to ${pathLabel(context.definition, outcome.sets_path)}`,
    );
  }
  const text = parts.join(" and ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type OutcomeTone = "success" | "warning" | "danger" | "neutral";

/**
 * Colour family and icon that signal what an outcome did to the project.
 *
 * @param effect - The effect of the recorded outcome, if any.
 * @returns A tone plus a glyph, so colour is never the only signal.
 */
export function outcomeSignal(
  effect: ProjectOutcome["effect"] | null | undefined,
): { tone: OutcomeTone; icon: string } {
  switch (effect) {
    case "advance":
    case "complete":
      return { tone: "success", icon: "✓" };
    case "hold":
      return { tone: "warning", icon: "❚❚" };
    case "return":
      return { tone: "warning", icon: "↩" };
    case "stop":
      return { tone: "danger", icon: "■" };
    default:
      return { tone: "neutral", icon: "○" };
  }
}
