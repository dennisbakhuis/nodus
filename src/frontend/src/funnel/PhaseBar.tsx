import {
  JourneyStepper,
  joinNames,
  type JourneyStepperProps,
} from "./JourneyStepper";
import type { CheckpointView } from "./projectTypes";

/**
 * Who decides a checkpoint, in words.
 *
 * @param checkpoint - The checkpoint view from the project detail.
 */
export function deciderText(checkpoint: CheckpointView): string {
  if (checkpoint.rule === "team_records") return "Your team checks this itself";
  const names = checkpoint.authorities.map((a) => a.label);
  return names.length > 0
    ? `Decided by ${joinNames(names)}`
    : "Decided by the decision-maker";
}

/** All phases of the pinned method version as a journey; see `JourneyStepper`. */
export function PhaseBar(props: JourneyStepperProps) {
  return <JourneyStepper {...props} />;
}
