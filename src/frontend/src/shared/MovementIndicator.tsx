import { type CSSProperties } from "react";
import { Icon, type IconName } from "./Icon";

type Movement =
  | "up"
  | "down"
  | "new"
  | "unchanged"
  | "promoted"
  | "demoted"
  | "removed";

type Props = {
  movement: Movement | string;
  showLabel?: boolean;
  style?: CSSProperties;
};

type IndicatorDef = {
  icon: IconName;
  color: string;
  label: string;
  ariaLabel: string;
};

function indicatorFor(movement: string | null | undefined): IndicatorDef {
  switch ((movement ?? "").toLowerCase()) {
    case "up":
    case "promoted":
      return {
        icon: "arrow-up",
        color: "var(--color-movement-up)",
        label: "Promoted",
        ariaLabel: "Promoted (moved inward)",
      };
    case "down":
    case "demoted":
      return {
        icon: "arrow-down",
        color: "var(--color-movement-down)",
        label: "Demoted",
        ariaLabel: "Demoted (moved outward)",
      };
    case "new":
      return {
        icon: "star",
        color: "var(--color-movement-new)",
        label: "New",
        ariaLabel: "New this cycle",
      };
    case "removed":
      return {
        icon: "close",
        color: "var(--color-danger)",
        label: "Removed",
        ariaLabel: "Removed from radar",
      };
    default:
      return {
        icon: "minus",
        color: "var(--color-movement-unchanged)",
        label: "No change",
        ariaLabel: "No change this cycle",
      };
  }
}

export function MovementIndicator({
  movement,
  showLabel = false,
  style,
}: Props) {
  const { icon, color, label, ariaLabel } = indicatorFor(movement);

  return (
    <span
      aria-label={ariaLabel}
      title={ariaLabel}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "var(--space-1)",
        color: "var(--neutral-ink)",
        fontSize: "var(--font-size-xs)",
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      <Icon name={icon} size={14} style={{ color, strokeWidth: 2 }} />
      {showLabel && <span>{label}</span>}
    </span>
  );
}
