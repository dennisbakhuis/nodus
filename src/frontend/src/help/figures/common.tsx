import type { ReactNode } from "react";
import { useId } from "react";
import { groupDepthColor } from "../../tree/treeEncodings";
import type { HelpFigureContextValue } from "../HelpFigureContext";

/** Props every registered figure component receives. */
export type FigureProps = {
  params: Record<string, string>;
  context: HelpFigureContextValue;
};

export const INK = "var(--color-brand-dark-blue)";
export const ACCENT = "var(--color-brand-orange)";
export const SOFT = "var(--color-brand-light-blue)";
export const WASH = "var(--color-brand-near-white)";
export const MUTED = "var(--color-muted-text)";
export const PAPER = "var(--color-white)";

/** Read from the tree's own ramp, so the figures can't drift from the canvas. */
export const LEVEL = [0, 1, 2].map(groupDepthColor);

/** Segment hues, drawn from the `--color-segment-*` tokens. */
export const SEGMENT = [1, 2, 3, 4, 5].map((n) => `var(--color-segment-${n})`);

/** Rings from the centre outwards, as the methodology orders them. */
export const RINGS = [
  { name: "INVEST", color: "var(--color-ring-invest)" },
  { name: "PILOT", color: "var(--color-ring-pilot)" },
  { name: "EXPLORE", color: "var(--color-ring-explore)" },
  { name: "MONITOR", color: "var(--color-ring-monitor)" },
];

/** Shared style for the small capitals that name a part of a figure. */
export const caps = {
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "0.09em",
  fill: MUTED,
} as const;

/**
 * Wraps a figure in a titled, described, responsive SVG.
 *
 * `width: 100%` over a viewBox means one drawing fills the guide's 760px
 * column and shrinks into the 440px help panel with no breakpoints of its own.
 */
export function Frame({
  viewBox,
  title,
  desc,
  maxWidth,
  children,
}: {
  viewBox: string;
  title: string;
  desc: string;
  /** Natural width, for figures drawn small enough that a wider column would
   * blow their type up past the prose around them. */
  maxWidth?: number;
  children: ReactNode;
}) {
  const uid = useId();
  const titleId = `${uid}-title`;
  const descId = `${uid}-desc`;
  return (
    <svg
      viewBox={viewBox}
      role="img"
      aria-labelledby={`${titleId} ${descId}`}
      style={{
        width: "100%",
        maxWidth,
        height: "auto",
        display: "block",
        margin: "var(--space-3) 0",
        fontFamily: "var(--font-family)",
      }}
    >
      <title id={titleId}>{title}</title>
      <desc id={descId}>{desc}</desc>
      {children}
    </svg>
  );
}

/** Arrowhead definition; ids carry a per-figure prefix to stay unique. */
export function ArrowMarker({ id, color }: { id: string; color: string }) {
  return (
    <marker
      id={id}
      viewBox="0 0 10 10"
      refX="8"
      refY="5"
      markerWidth="6"
      markerHeight="6"
      orient="auto-start-reverse"
    >
      <path d="M 0 1 L 9 5 L 0 9 z" fill={color} />
    </marker>
  );
}

/** Point on a circle, measured in degrees clockwise from twelve o'clock. */
export function onCircle(cx: number, cy: number, r: number, deg: number) {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.sin(rad), y: cy - r * Math.cos(rad) };
}
