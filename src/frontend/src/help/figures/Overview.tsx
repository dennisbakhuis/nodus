import { Diagram, Placeholder, WireBlock, numbered } from "./common";

type Meta = { title: string; description: string };

export const overviewMeta: Meta = {
  title: "Anatomy of the portfolio overview",
  description:
    "The overview is a stack of blocks: total tiles, where projects are per phase, how projects move, projects by division and strategic priority, and the decisions expected.",
};

const PARTS = [
  "Totals: active, on hold, planned, stopped, completed, open decisions, not checked recently",
  "Where projects are: a bar per phase, with the median days and the longest waiting project",
  "How projects move: per phase, how many moved on and how many stopped",
  "By division and by strategic priority, stacked by phase",
  "Decisions expected, with an Overdue chip when the date has passed",
];

/** The portfolio overview as a wireframe with five numbered blocks. */
export function PortfolioOverviewAnatomy() {
  return (
    <Diagram
      height={240}
      title={overviewMeta.title}
      desc={overviewMeta.description}
    >
      <WireBlock x={8} y={8} w={384} h={34} n={1} label="Totals">
        {[0, 1, 2, 3, 4].map((i) => (
          <rect
            key={i}
            x={150 + i * 46}
            y={16}
            width={38}
            height={20}
            rx={4}
            fill="var(--color-neutral-bg)"
            stroke="var(--color-neutral-border)"
          />
        ))}
      </WireBlock>
      <WireBlock x={8} y={50} w={384} h={66} n={2} label="Where projects are">
        {[1, 2, 3, 4, 5].map((n, i) => (
          <rect
            key={n}
            x={18}
            y={72 + i * 8}
            width={200 - i * 30}
            height={6}
            rx={3}
            fill={`var(--color-funnel-phase-${n})`}
            stroke={`var(--color-funnel-phase-${n})`}
          />
        ))}
        <Placeholder x={240} y={76} w={140} />
        <Placeholder x={240} y={92} w={100} />
      </WireBlock>
      <WireBlock x={8} y={124} w={188} h={54} n={3} label="How projects move">
        <Placeholder x={20} y={152} w={160} />
        <Placeholder x={20} y={164} w={110} />
      </WireBlock>
      <WireBlock x={204} y={124} w={188} h={54} n={4} label="By division">
        <Placeholder x={216} y={152} w={160} />
        <Placeholder x={216} y={164} w={120} />
      </WireBlock>
      <WireBlock
        x={8}
        y={186}
        w={384}
        h={44}
        n={5}
        label="Decisions expected"
        tone="info"
      >
        <Placeholder x={20} y={212} w={220} />
      </WireBlock>
    </Diagram>
  );
}

export const overviewText = () => numbered(PARTS);
