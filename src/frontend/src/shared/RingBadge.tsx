import { type CSSProperties } from "react";

type Ring = "Invest" | "Pilot" | "Explore" | "Monitor";

type Props = {
  ring: Ring | string;
  style?: CSSProperties;
};

function ringColor(ring: string): string {
  switch (ring) {
    case "Invest":
      return "var(--color-ring-invest)";
    case "Pilot":
      return "var(--color-ring-pilot)";
    case "Explore":
      return "var(--color-ring-explore)";
    case "Monitor":
      return "var(--color-ring-monitor)";
    default:
      return "var(--data-mark-neutral)";
  }
}

/** A ring as its name behind a dot in the ring colour. */
export function RingBadge({ ring, style }: Props) {
  return (
    <span
      aria-label={`Ring: ${ring}`}
      className="nd-status"
      data-tone="ring"
      style={{ "--mark": ringColor(ring), ...style } as CSSProperties}
    >
      {ring}
    </span>
  );
}
