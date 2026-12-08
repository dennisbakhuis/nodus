import { Frame, INK, MUTED, PAPER, WASH } from "./common";

export const rolesMeta = {
  title:
    "Each role contains the one before it, from Public reader out to Admin",
  description:
    "Four nested boxes: Public reader inside Reader inside Writer inside Admin. Each outer role can do everything the inner ones can.",
};

const ROLES = [
  { name: "Admin", adds: "+ users, visibility, settings, backups, API keys" },
  { name: "Writer", adds: "+ add & edit, cycles, groups, people, imports" },
  { name: "Reader", adds: "+ the full radar and every technology detail" },
  { name: "Public reader", adds: "the radar, public fields only" },
];

export function Roles() {
  const inset = 28;

  return (
    <Frame
      viewBox="0 0 620 224"
      title={rolesMeta.title}
      desc={rolesMeta.description}
    >
      {ROLES.map((role, i) => {
        const x = 8 + i * inset;
        const y = 8 + i * inset;
        const width = 604 - i * inset * 2;
        const height = 202 - i * inset * 2;
        const innermost = i === ROLES.length - 1;
        return (
          <g key={role.name}>
            <rect
              x={x}
              y={y}
              width={width}
              height={height}
              rx={12}
              fill={innermost ? WASH : PAPER}
              stroke={INK}
              strokeWidth={1.5}
              strokeOpacity={0.3 + i * 0.2}
            />
            <text
              x={x + 16}
              y={y + 22}
              fontSize={14}
              fontWeight={700}
              fill={INK}
            >
              {role.name}
            </text>
            <text
              x={x + width - 16}
              y={y + 22}
              textAnchor="end"
              fontSize={12}
              fill={MUTED}
            >
              {role.adds}
            </text>
          </g>
        );
      })}
    </Frame>
  );
}
