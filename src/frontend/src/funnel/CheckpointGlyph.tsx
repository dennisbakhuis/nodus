import type { CheckpointRule } from "./methodTypes";

type DiamondProps = {
  rule: CheckpointRule;
  x: number;
  y: number;
  size: number;
  className?: string;
};

/** Diamond for a checkpoint rule, drawn at a position inside an existing SVG. */
export function CheckpointDiamond({
  rule,
  x,
  y,
  size,
  className,
}: DiamondProps) {
  const h = size / 2;
  const pts = (k: number) =>
    `${x},${y - h * k} ${x + h * k},${y} ${x},${y + h * k} ${x - h * k},${y}`;
  switch (rule) {
    case "authority_decides":
      return (
        <polygon
          className={className}
          points={pts(1)}
          fill="var(--data-checkpoint-authority)"
          stroke="var(--data-checkpoint-authority)"
          strokeWidth={2}
        />
      );
    case "team_records":
      return (
        <polygon
          className={className}
          points={pts(1)}
          fill="var(--neutral-page)"
          stroke="var(--data-checkpoint-team)"
          strokeWidth={3}
        />
      );
    case "auto_if_safe":
      return (
        <polygon
          className={className}
          points={pts(1)}
          fill="var(--neutral-page)"
          stroke="var(--data-checkpoint-auto)"
          strokeWidth={2.5}
          strokeDasharray="4 3"
        />
      );
    case "objection_window":
      return (
        <>
          <polygon
            className={className}
            points={pts(1)}
            fill="var(--neutral-page)"
            stroke="var(--data-checkpoint-objection)"
            strokeWidth={2.5}
          />
          <polygon
            points={pts(0.5)}
            fill="none"
            stroke="var(--data-checkpoint-objection)"
            strokeWidth={1.5}
          />
        </>
      );
  }
}

type GlyphProps = {
  rule: CheckpointRule;
  size?: number;
  title?: string;
};

/**
 * Standalone checkpoint diamond.
 *
 * Parameters
 * ----------
 * rule
 *     Checkpoint rule; each rule has its own fill, stroke and dash.
 * size
 *     Width and height in pixels.
 * title
 *     Accessible name. Without it the glyph is hidden from assistive tech.
 */
export function CheckpointGlyph({ rule, size = 16, title }: GlyphProps) {
  const pad = 2;
  const box = size;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${box} ${box}`}
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      aria-label={title}
      data-rule={rule}
      style={{ flex: "none", verticalAlign: "middle" }}
    >
      {title && <title>{title}</title>}
      <CheckpointDiamond
        rule={rule}
        x={box / 2}
        y={box / 2}
        size={box - pad * 2}
      />
    </svg>
  );
}
