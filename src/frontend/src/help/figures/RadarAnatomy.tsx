import {
  ACCENT,
  ArrowMarker,
  Frame,
  PAPER,
  RINGS,
  SEGMENT,
  SOFT,
  WASH,
  caps,
  onCircle,
} from "./common";

export const radarAnatomyMeta = {
  title: "Anatomy of the radar: segments around, rings outwards",
  description:
    "A half-circle radar. Segments divide it into areas of the business, and four rings from the centre outwards show how committed we are: Invest, Pilot, Explore and Monitor.",
};

/** Upper half-disc of radius `r` about (cx, cy). */
function halfDisc(cx: number, cy: number, r: number): string {
  return `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy} Z`;
}

const RADAR_DOTS = [
  { angle: -68, radius: 44, segment: 0 },
  { angle: -44, radius: 96, segment: 0 },
  { angle: -52, radius: 162, segment: 0 },
  { angle: -14, radius: 72, segment: 1 },
  { angle: -22, radius: 208, segment: 1 },
  { angle: 18, radius: 104, segment: 2 },
  { angle: 34, radius: 166, segment: 2 },
  { angle: 58, radius: 56, segment: 3 },
  { angle: 66, radius: 144, segment: 3 },
  { angle: 76, radius: 218, segment: 3 },
];

export function RadarAnatomy() {
  const cx = 310;
  const cy = 306;
  // Outermost first, so the discs paint back to front.
  const radii = [248, 186, 124, 62];

  return (
    <Frame
      viewBox="0 0 620 344"
      title={radarAnatomyMeta.title}
      desc={radarAnatomyMeta.description}
    >
      <defs>
        <ArrowMarker id="radar-arrow" color={ACCENT} />
      </defs>

      {radii.map((radius, i) => (
        <path
          key={`band-${radius}`}
          d={halfDisc(cx, cy, radius)}
          fill={i % 2 === 0 ? WASH : PAPER}
          stroke={SOFT}
          strokeWidth={1.5}
        />
      ))}

      {[0, 45, 90, 135, 180].map((deg) => {
        const end = onCircle(cx, cy, 248, deg - 90);
        return (
          <line
            key={`spoke-${deg}`}
            x1={cx}
            y1={cy}
            x2={end.x}
            y2={end.y}
            stroke={SOFT}
            strokeWidth={1.5}
          />
        );
      })}

      {RADAR_DOTS.map((dot, i) => {
        const at = onCircle(cx, cy, dot.radius, dot.angle);
        return (
          <circle
            key={`dot-${i}`}
            cx={at.x}
            cy={at.y}
            r={6}
            fill={SEGMENT[dot.segment]}
            stroke={PAPER}
            strokeWidth={1.5}
          />
        );
      })}

      {RINGS.map((ring, i) => {
        // `radii` runs outermost-first while the rings run centre-outwards.
        const outer = radii[radii.length - 1 - i]!;
        const inner = radii[radii.length - i] ?? 0;
        return (
          <g key={ring.name}>
            <line
              x1={cx - outer}
              x2={cx - outer}
              y1={cy}
              y2={cy + 7}
              stroke={SOFT}
              strokeWidth={1.5}
            />
            <text
              x={cx - (outer + inner) / 2}
              y={cy + 24}
              textAnchor="middle"
              fontSize={11}
              fontWeight={700}
              letterSpacing="0.06em"
              fill={ring.color}
            >
              {ring.name}
            </text>
          </g>
        );
      })}

      {/* The whole point of the picture is that position carries the message,
          so both axes get named. */}
      <path
        d="M 30 42 L 30 68 L 150 142"
        fill="none"
        stroke={ACCENT}
        strokeWidth={1.5}
        markerEnd="url(#radar-arrow)"
      />
      <text x={20} y={32} {...caps} fill={ACCENT}>
        SEGMENT — AN AREA OF THE BUSINESS
      </text>

      <path
        d="M 590 42 L 590 68 L 442 156"
        fill="none"
        stroke={ACCENT}
        strokeWidth={1.5}
        markerEnd="url(#radar-arrow)"
      />
      <text x={600} y={32} textAnchor="end" {...caps} fill={ACCENT}>
        RING — HOW COMMITTED WE ARE
      </text>
    </Frame>
  );
}
