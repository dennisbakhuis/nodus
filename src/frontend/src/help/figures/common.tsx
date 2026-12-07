import type { ReactNode } from "react";
import { createContext, useContext, useId } from "react";
import { CheckpointDiamond } from "../../funnel/CheckpointGlyph";
import type { CheckpointRule } from "../../funnel/methodTypes";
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

export const DARK = "var(--color-dark-text)";
export const LINE = "var(--color-neutral-border-strong)";

/** Width of the drawing board every new figure is laid out on. */
export const VIEW_W = 400;
/** Outer margin and the base step of the spacing grid. */
export const GRID = 8;
/** Height of one line of 11px text inside a box. */
export const LINE_H = 14;
/** Wider than the real average so a label that passes the guard always fits. */
export const CHAR_W = 6.2;
/** Natural width for the diagram set, so the guide column does not blow type up. */
export const FIGURE_MAX_WIDTH = 520;

export type Tone =
  | "plain"
  | "quiet"
  | "ink"
  | "info"
  | "success"
  | "warning"
  | "danger"
  | "accent";

export const TONES: Record<
  Tone,
  { fill: string; stroke: string; text: string }
> = {
  plain: { fill: PAPER, stroke: LINE, text: DARK },
  quiet: {
    fill: "var(--color-neutral-bg)",
    stroke: "var(--color-neutral-border)",
    text: "var(--color-neutral-text)",
  },
  ink: { fill: INK, stroke: INK, text: PAPER },
  info: {
    fill: "var(--color-info-bg)",
    stroke: "var(--color-info-border)",
    text: "var(--color-info-text)",
  },
  success: {
    fill: "var(--color-success-bg)",
    stroke: "var(--color-success)",
    text: "var(--color-success-text)",
  },
  warning: {
    fill: "var(--color-warning-bg)",
    stroke: "var(--color-warning)",
    text: "var(--color-warning-text)",
  },
  danger: {
    fill: "var(--color-danger-bg)",
    stroke: "var(--color-danger)",
    text: "var(--color-danger-text)",
  },
  accent: { fill: PAPER, stroke: ACCENT, text: DARK },
};

export type ArrowKind = "flow" | "pass" | "return" | "stop" | "muted";

const ARROW_STYLE: Record<ArrowKind, { color: string; dash?: string }> = {
  flow: { color: INK },
  pass: { color: "var(--color-success)" },
  return: { color: ACCENT, dash: "5 3" },
  stop: { color: "var(--color-danger)", dash: "2 3" },
  muted: { color: MUTED },
};

const ArrowContext = createContext("arrow");

/** Shorten a label to what fits in `width` pixels of 11px text. */
export function fit(text: string, width: number): string {
  const max = Math.max(1, Math.floor(width / CHAR_W));
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Break a label into at most `maxLines` lines of `maxChars` characters. */
export function wrapLines(
  text: string,
  maxChars: number,
  maxLines = 2,
): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxChars || !current) {
      current = next;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1]!.slice(0, maxChars - 1)}…`;
    return kept.map((line) => line.slice(0, maxChars));
  }
  return lines.map((line) =>
    line.length > maxChars ? `${line.slice(0, maxChars - 1)}…` : line,
  );
}

/** Figure frame for the diagram set: width capped, arrowheads defined. */
export function Diagram({
  height,
  title,
  desc,
  children,
}: {
  height: number;
  title: string;
  desc: string;
  children: ReactNode;
}) {
  return (
    <Frame
      viewBox={`0 0 ${VIEW_W} ${height}`}
      title={title}
      desc={desc}
      maxWidth={FIGURE_MAX_WIDTH}
    >
      <DiagramDefs>{children}</DiagramDefs>
    </Frame>
  );
}

function DiagramDefs({ children }: { children: ReactNode }) {
  const uid = useId();
  return (
    <ArrowContext.Provider value={uid}>
      <defs>
        {(Object.keys(ARROW_STYLE) as ArrowKind[]).map((kind) => (
          <marker
            key={kind}
            id={`${uid}-${kind}`}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto"
          >
            <path
              d="M 1 1 L 8 5 L 1 9"
              fill="none"
              stroke={ARROW_STYLE[kind].color}
              strokeWidth={1.6}
            />
          </marker>
        ))}
      </defs>
      {children}
    </ArrowContext.Provider>
  );
}

/** Text; always carries an explicit fill so forced colours can recolour it. */
export function Txt({
  x,
  y,
  children,
  size = 11,
  weight = 400,
  anchor = "start",
  fill = DARK,
  fitWidth,
}: {
  x: number;
  y: number;
  children: string;
  size?: number;
  weight?: number;
  anchor?: "start" | "middle" | "end";
  fill?: string;
  fitWidth?: number;
}) {
  return (
    <text
      x={x}
      y={y}
      fontSize={size}
      fontWeight={weight}
      textAnchor={anchor}
      fill={fill}
      data-fit={fitWidth}
    >
      {children}
    </text>
  );
}

/** Small capitals that name a lane or a band. */
export function Caps({
  x,
  y,
  children,
}: {
  x: number;
  y: number;
  children: string;
}) {
  return (
    <text x={x} y={y} {...caps} data-fit={VIEW_W - x - GRID}>
      {children.toUpperCase()}
    </text>
  );
}

/** Rounded box with one to three centred lines of text. */
export function Box({
  x,
  y,
  w,
  h,
  lines,
  tone = "plain",
  dashed = false,
  bold = false,
  heavy = false,
  radius = 8,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string | string[];
  tone?: Tone;
  dashed?: boolean;
  bold?: boolean;
  heavy?: boolean;
  radius?: number;
}) {
  const palette = TONES[tone];
  const rows = Array.isArray(lines) ? lines : [lines];
  const first = y + h / 2 - ((rows.length - 1) * LINE_H) / 2 + 4;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={radius}
        fill={palette.fill}
        stroke={heavy ? ACCENT : palette.stroke}
        strokeWidth={heavy ? 3 : 1.5}
        strokeDasharray={dashed ? "5 3" : undefined}
      />
      {rows.map((row, i) => (
        <Txt
          key={i}
          x={x + w / 2}
          y={first + i * LINE_H}
          anchor="middle"
          weight={bold || (rows.length > 1 && i === 0) ? 700 : 400}
          fill={palette.text}
          fitWidth={w - GRID}
        >
          {row}
        </Txt>
      ))}
    </g>
  );
}

/** Single-line capsule. */
export function Pill({
  x,
  y,
  w,
  label,
  tone = "quiet",
  h = 22,
}: {
  x: number;
  y: number;
  w: number;
  label: string;
  tone?: Tone;
  h?: number;
}) {
  return (
    <Box x={x} y={y} w={w} h={h} lines={label} tone={tone} radius={h / 2} />
  );
}

/** Lane: a quiet container with a small-caps title. */
export function Lane({
  x,
  y,
  w,
  h,
  title,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  title?: string;
}) {
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={10}
        fill={WASH}
        stroke="var(--color-neutral-border)"
        strokeWidth={1.5}
        strokeDasharray="2 3"
      />
      {title ? (
        <Caps x={x + GRID} y={y + 14}>
          {title}
        </Caps>
      ) : null}
    </g>
  );
}

/** Arrow along straight segments; the style also differs by dash, not colour only. */
export function Arrow({
  points,
  kind = "flow",
  head = true,
}: {
  points: [number, number][];
  kind?: ArrowKind;
  head?: boolean;
}) {
  const uid = useContext(ArrowContext);
  const style = ARROW_STYLE[kind];
  return (
    <path
      d={points
        .map(([px, py], i) => `${i === 0 ? "M" : "L"} ${px} ${py}`)
        .join(" ")}
      fill="none"
      stroke={style.color}
      strokeWidth={1.6}
      strokeDasharray={style.dash}
      markerEnd={head ? `url(#${uid}-${kind})` : undefined}
    />
  );
}

/** Checkpoint diamond for a rule, in the shapes the method diagram uses. */
export function Dia({
  rule,
  x,
  y,
  size = 18,
}: {
  rule: CheckpointRule;
  x: number;
  y: number;
  size?: number;
}) {
  return <CheckpointDiamond rule={rule} x={x} y={y} size={size} />;
}

/** Numbered marker used to tie a part of a wireframe to its label. */
export function Badge({ x, y, n }: { x: number; y: number; n: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={9} fill={INK} stroke={INK} />
      <text
        x={x}
        y={y + 4}
        textAnchor="middle"
        fontSize={11}
        fontWeight={700}
        fill={PAPER}
      >
        {n}
      </text>
    </g>
  );
}

/** Greyed bar standing in for content in a wireframe. */
export function Placeholder({
  x,
  y,
  w,
  h = 8,
}: {
  x: number;
  y: number;
  w: number;
  h?: number;
}) {
  return (
    <rect
      x={x}
      y={y}
      width={w}
      height={h}
      rx={h / 2}
      fill="var(--color-neutral-border)"
      stroke="none"
    />
  );
}

/** Numbered wireframe block with its label; children are placed by the caller. */
export function WireBlock({
  x,
  y,
  w,
  h,
  n,
  label,
  tone = "plain",
  children,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  n: number;
  label: string;
  tone?: Tone;
  children?: ReactNode;
}) {
  const palette = TONES[tone];
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={8}
        fill={palette.fill}
        stroke={palette.stroke}
        strokeWidth={1.5}
      />
      <Badge x={x + 14} y={y + 15} n={n} />
      <Txt
        x={x + 30}
        y={y + 19}
        weight={700}
        fill={palette.text}
        fitWidth={w - 38}
      >
        {label}
      </Txt>
      {children}
    </g>
  );
}

/** Join items into a numbered sentence list for a text alternative. */
export function numbered(items: string[]): string {
  return items.map((item, i) => `${i + 1} ${item}`).join(". ") + ".";
}
