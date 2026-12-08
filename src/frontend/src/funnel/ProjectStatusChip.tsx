import { Chip, type ChipTone } from "./Chip";
import { PROJECT_STATUS_LABELS, type ProjectStatus } from "./projectTypes";

const TONES: Record<ProjectStatus, ChipTone> = {
  planned: "neutral",
  active: "info",
  on_hold: "warning",
  stopped: "danger",
  completed: "success",
};

/** Status chip: planned neutral, active blue, on hold amber, stopped red, completed green. */
export function ProjectStatusChip({ status }: { status: ProjectStatus }) {
  return (
    <span data-status={status} style={{ display: "inline-flex" }}>
      <Chip tone={TONES[status]}>{PROJECT_STATUS_LABELS[status]}</Chip>
    </span>
  );
}
