import { ArrowMarker, Frame, INK, MUTED, PAPER, SOFT } from "./common";

export const lifecycleMeta = {
  title: "A technology moves from Backlog to On Radar to Archive",
  description:
    "Three stages in a row: Backlog, On Radar and Archive. A dashed arrow shows that an archived technology can come back in a later cycle.",
};

const LIFECYCLE = [
  {
    name: "Backlog",
    gloss: "captured, not yet placed",
    color: "var(--color-status-backlog)",
  },
  {
    name: "On Radar",
    gloss: "a dot, with a ring and a segment",
    color: "var(--color-status-on-radar)",
  },
  {
    name: "Archive",
    gloss: "retired, never deleted",
    color: "var(--color-status-archive)",
  },
];

export function Lifecycle() {
  const width = 160;
  const gap = 46;
  const top = 24;
  const height = 52;
  const left = 22;

  return (
    <Frame
      viewBox="0 0 620 158"
      title={lifecycleMeta.title}
      desc={lifecycleMeta.description}
    >
      <defs>
        <ArrowMarker id="life-arrow" color={INK} />
        <ArrowMarker id="life-return" color={SOFT} />
      </defs>

      {LIFECYCLE.map((stage, i) => {
        const x = left + i * (width + gap);
        return (
          <g key={stage.name}>
            <rect
              x={x}
              y={top}
              width={width}
              height={height}
              rx={26}
              fill={PAPER}
              stroke={stage.color}
              strokeWidth={2}
            />
            <text
              x={x + width / 2}
              y={top + 32}
              textAnchor="middle"
              fontSize={16}
              fontWeight={700}
              fill={stage.color}
            >
              {stage.name}
            </text>
            <text
              x={x + width / 2}
              y={top + height + 20}
              textAnchor="middle"
              fontSize={12}
              fill={MUTED}
            >
              {stage.gloss}
            </text>
            {i < LIFECYCLE.length - 1 && (
              <line
                x1={x + width + 10}
                y1={top + height / 2}
                x2={x + width + gap - 8}
                y2={top + height / 2}
                stroke={INK}
                strokeWidth={2}
                markerEnd="url(#life-arrow)"
              />
            )}
          </g>
        );
      })}

      {/* Archive is a resting place, not an ending. */}
      <path
        d="M 514 106 C 514 132, 308 132, 308 108"
        fill="none"
        stroke={SOFT}
        strokeWidth={2}
        strokeDasharray="5,5"
        markerEnd="url(#life-return)"
      />
      <text x={411} y={152} textAnchor="middle" fontSize={12} fill={MUTED}>
        can be brought back in a later cycle
      </text>
    </Frame>
  );
}
