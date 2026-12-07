import {
  ACCENT,
  INK,
  MUTED,
  PAPER,
  SOFT,
  Frame,
  type FigureProps,
} from "./common";

export const processPhasesMeta = {
  title: "The phases of the process",
  description:
    "The phases of the published process in order, with the phase of the current project marked when there is one.",
};

const BOX_WIDTH = 104;
const GAP = 14;

/** Phase labels of the published method, or an empty list. */
export function processPhaseLabels({ context }: FigureProps): string[] {
  return (context.method?.phases ?? []).map((phase) => phase.label);
}

/** Row of the phases of the published process, marking the current one. */
export function ProcessPhases({ context }: FigureProps) {
  const phases = context.method?.phases ?? [];
  const current = context.project?.phaseKey;
  const width = Math.max(
    phases.length * (BOX_WIDTH + GAP) - GAP + 16,
    BOX_WIDTH + 16,
  );

  return (
    <Frame
      viewBox={`0 0 ${width} 76`}
      title={processPhasesMeta.title}
      desc={processPhasesMeta.description}
    >
      {phases.map((phase, i) => {
        const x = 8 + i * (BOX_WIDTH + GAP);
        const active = phase.key === current;
        return (
          <g key={phase.key}>
            <rect
              x={x}
              y={14}
              width={BOX_WIDTH}
              height={48}
              rx={10}
              fill={active ? ACCENT : PAPER}
              stroke={active ? ACCENT : SOFT}
              strokeWidth={2}
            />
            <text
              x={x + BOX_WIDTH / 2}
              y={43}
              textAnchor="middle"
              fontSize={12}
              fontWeight={700}
              fill={active ? PAPER : INK}
            >
              {phase.label.length > 14
                ? `${phase.label.slice(0, 13)}…`
                : phase.label}
            </text>
            <text x={x + 6} y={10} fontSize={9} fill={MUTED}>
              {i + 1}
            </text>
          </g>
        );
      })}
    </Frame>
  );
}
