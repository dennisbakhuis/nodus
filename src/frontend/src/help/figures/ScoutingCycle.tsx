import {
  ACCENT,
  ArrowMarker,
  Frame,
  INK,
  MUTED,
  PAPER,
  SOFT,
  caps,
  onCircle,
} from "./common";

export const scoutingCycleMeta = {
  title: "The six steps of the scouting cycle",
  description:
    "A ring of six numbered steps: Sense, Capture, Assess, Recommend, Communicate and Revisit, repeating every quarter or half year.",
};

const CYCLE_STEPS = [
  "Sense",
  "Capture",
  "Assess",
  "Recommend",
  "Communicate",
  "Revisit",
];

export function ScoutingCycle() {
  const cx = 310;
  const cy = 196;
  const r = 112;
  const step = 360 / CYCLE_STEPS.length;

  return (
    <Frame
      viewBox="0 0 620 400"
      title={scoutingCycleMeta.title}
      desc={scoutingCycleMeta.description}
    >
      <defs>
        <ArrowMarker id="cycle-arrow" color={SOFT} />
      </defs>

      {CYCLE_STEPS.map((_, i) => {
        // A gap either side of each stop keeps the arc clear of its mark.
        const from = onCircle(cx, cy, r, i * step + 14);
        const to = onCircle(cx, cy, r, (i + 1) * step - 14);
        return (
          <path
            key={`arc-${i}`}
            d={`M ${from.x} ${from.y} A ${r} ${r} 0 0 1 ${to.x} ${to.y}`}
            fill="none"
            stroke={SOFT}
            strokeWidth={2}
            markerEnd="url(#cycle-arrow)"
          />
        );
      })}

      <text x={cx} y={cy - 4} textAnchor="middle" {...caps}>
        ONE CYCLE
      </text>
      <text x={cx} y={cy + 16} textAnchor="middle" fontSize={12} fill={MUTED}>
        quarterly or biannual
      </text>

      {CYCLE_STEPS.map((name, i) => {
        const angle = i * step;
        const at = onCircle(cx, cy, r, angle);
        const label = onCircle(cx, cy, r + 44, angle);
        const east = Math.sin((angle * Math.PI) / 180);
        const anchor = east > 0.3 ? "start" : east < -0.3 ? "end" : "middle";
        const first = i === 0;
        return (
          <g key={name}>
            <circle
              cx={at.x}
              cy={at.y}
              r={21}
              fill={first ? ACCENT : PAPER}
              stroke={first ? ACCENT : INK}
              strokeWidth={2}
            />
            <text
              x={at.x}
              y={at.y + 5}
              textAnchor="middle"
              fontSize={14}
              fontWeight={700}
              fill={first ? PAPER : INK}
            >
              {i + 1}
            </text>
            <text
              x={label.x}
              y={label.y + 5}
              textAnchor={anchor}
              fontSize={15}
              fontWeight={700}
              fill={INK}
            >
              {name}
            </text>
          </g>
        );
      })}
    </Frame>
  );
}
