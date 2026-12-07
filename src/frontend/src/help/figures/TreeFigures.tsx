import {
  INK,
  LEVEL,
  MUTED,
  PAPER,
  SEGMENT,
  SOFT,
  caps,
  Frame,
  onCircle,
} from "./common";

export const treeLayoutsMeta = {
  title: "The same tree drawn as columns and as rings",
  description:
    "One small tree drawn twice: as columns with a lane per generation, and as concentric rings where depth is distance from the centre.",
};

export const treeNodesMeta = {
  title: "The three kinds of node in the group tree",
  description:
    "A dashed square for a label group, a ringed dot for a technology group and a plain dot for a technology.",
};

/** A link in the style d3's `linkHorizontal` draws. */
function hLink(x1: number, y1: number, x2: number, y2: number): string {
  const mid = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
}

const COLUMN_X = [46, 150, 254];
type ColumnNode = { level: number; y: number; parent?: number };
const COLUMN_TREE: ColumnNode[] = [
  { level: 0, y: 118 },
  { level: 1, y: 74, parent: 0 },
  { level: 1, y: 162, parent: 0 },
  { level: 2, y: 50, parent: 1 },
  { level: 2, y: 98, parent: 1 },
  { level: 2, y: 140, parent: 2 },
  { level: 2, y: 184, parent: 2 },
];

const RING_RADIUS = [0, 44, 88];
type RadialNode = { ring: number; angle: number; parent?: number };
// Spread right round the circle: a radial layout that only fills the top half
// reads as a mistake rather than as a layout.
const RADIAL_TREE: RadialNode[] = [
  { ring: 0, angle: 0 },
  { ring: 1, angle: 0, parent: 0 },
  { ring: 1, angle: 120, parent: 0 },
  { ring: 1, angle: 240, parent: 0 },
  { ring: 2, angle: -34, parent: 1 },
  { ring: 2, angle: 34, parent: 1 },
  { ring: 2, angle: 86, parent: 2 },
  { ring: 2, angle: 154, parent: 2 },
  { ring: 2, angle: 206, parent: 3 },
  { ring: 2, angle: 274, parent: 3 },
];

export function TreeLayouts() {
  const rcx = 468;
  const rcy = 118;

  return (
    <Frame
      viewBox="0 0 620 232"
      title={treeLayoutsMeta.title}
      desc={treeLayoutsMeta.description}
    >
      {COLUMN_X.map((x, level) => (
        <g key={`lane-${level}`}>
          <rect
            x={x - 42}
            y={28}
            width={84}
            height={180}
            rx={8}
            fill={SOFT}
            fillOpacity={level % 2 === 0 ? 0.2 : 0.08}
          />
          <line
            x1={x - 30}
            x2={x + 30}
            y1={20}
            y2={20}
            stroke={LEVEL[level]}
            strokeWidth={2}
          />
        </g>
      ))}

      {COLUMN_TREE.map((node, i) => {
        if (node.parent === undefined) return null;
        const parent = COLUMN_TREE[node.parent]!;
        return (
          <path
            key={`clink-${i}`}
            d={hLink(
              COLUMN_X[parent.level]!,
              parent.y,
              COLUMN_X[node.level]!,
              node.y,
            )}
            fill="none"
            stroke={LEVEL[parent.level]}
            strokeWidth={1.75}
            strokeOpacity={0.65}
          />
        );
      })}
      {COLUMN_TREE.map((node, i) => (
        <circle
          key={`cnode-${i}`}
          cx={COLUMN_X[node.level]!}
          cy={node.y}
          r={node.level === 2 ? 5 : 8}
          fill={node.level === 2 ? SEGMENT[i % SEGMENT.length] : PAPER}
          stroke={LEVEL[node.level]}
          strokeWidth={2}
        />
      ))}

      {RING_RADIUS.slice(1).map((radius, i) => (
        <circle
          key={`ring-${radius}`}
          cx={rcx}
          cy={rcy}
          r={radius}
          fill="none"
          stroke={LEVEL[i + 1]}
          strokeWidth={1.5}
          strokeDasharray="3,5"
          strokeOpacity={0.55}
        />
      ))}
      {RADIAL_TREE.map((node, i) => {
        if (node.parent === undefined) return null;
        const parent = RADIAL_TREE[node.parent]!;
        const from = onCircle(
          rcx,
          rcy,
          RING_RADIUS[parent.ring]!,
          parent.angle,
        );
        const to = onCircle(rcx, rcy, RING_RADIUS[node.ring]!, node.angle);
        const bend = `${(from.x + to.x) / 2} ${(from.y + to.y) / 2 - 6}`;
        return (
          <path
            key={`rlink-${i}`}
            d={`M ${from.x} ${from.y} Q ${bend} ${to.x} ${to.y}`}
            fill="none"
            stroke={LEVEL[parent.ring]}
            strokeWidth={1.75}
            strokeOpacity={0.65}
          />
        );
      })}
      {RADIAL_TREE.map((node, i) => {
        const at = onCircle(rcx, rcy, RING_RADIUS[node.ring]!, node.angle);
        return (
          <circle
            key={`rnode-${i}`}
            cx={at.x}
            cy={at.y}
            r={node.ring === 2 ? 5 : 8}
            fill={node.ring === 2 ? SEGMENT[i % SEGMENT.length] : PAPER}
            stroke={LEVEL[node.ring]}
            strokeWidth={2}
          />
        );
      })}

      <text x={150} y={226} textAnchor="middle" {...caps}>
        COLUMNS — A GENERATION PER LANE
      </text>
      <text x={468} y={226} textAnchor="middle" {...caps}>
        RADIAL — DEPTH AS DISTANCE
      </text>
    </Frame>
  );
}

const NODE_KINDS = [
  { name: "Label group", gloss: "an umbrella with no technology behind it" },
  { name: "Technology group", gloss: "a technology that also has children" },
  { name: "Technology", gloss: "a leaf, with nothing filed under it" },
];

export function TreeNodes() {
  return (
    <Frame
      viewBox="0 0 350 146"
      title={treeNodesMeta.title}
      desc={treeNodesMeta.description}
      maxWidth={420}
    >
      {NODE_KINDS.map((kind, i) => {
        const y = 28 + i * 44;
        return (
          <g key={kind.name}>
            {i === 0 && (
              <rect
                x={22}
                y={y - 8}
                width={16}
                height={16}
                fill="none"
                stroke={LEVEL[0]}
                strokeWidth={2}
                strokeDasharray="3,2"
              />
            )}
            {i === 1 && (
              <>
                <circle
                  cx={30}
                  cy={y}
                  r={11.5}
                  fill="none"
                  stroke={LEVEL[1]}
                  strokeWidth={2}
                />
                <circle cx={30} cy={y} r={5.5} fill={SEGMENT[2]} />
              </>
            )}
            {i === 2 && <circle cx={30} cy={y} r={5.5} fill={SEGMENT[1]} />}
            <text x={56} y={y - 2} fontSize={14} fontWeight={700} fill={INK}>
              {kind.name}
            </text>
            <text x={56} y={y + 14} fontSize={12} fill={MUTED}>
              {kind.gloss}
            </text>
          </g>
        );
      })}
    </Frame>
  );
}
