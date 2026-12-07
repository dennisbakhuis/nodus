import {
  Arrow,
  Badge,
  Box,
  Caps,
  Dia,
  Diagram,
  GRID,
  INK,
  Lane,
  MUTED,
  PAPER,
  Pill,
  Placeholder,
  RINGS,
  Txt,
  WireBlock,
  fit,
  numbered,
  type FigureProps,
} from "./common";

type Meta = { title: string; description: string };

export const roleLayersMeta: Meta = {
  title: "Four layers of roles",
  description:
    "Four separate layers decide who can do what: the application role, the access to one project, the roles the process names, and the teams that decide checkpoints.",
};

const ROLE_FALLBACK_PROCESS = ["Responsible", "Accountable", "Informed"];
const ROLE_FALLBACK_TEAMS = [
  "Architecture team",
  "Security team",
  "Decision board",
];

function roleLayers({ context }: FigureProps) {
  const method = context.method;
  const processRoles = (method?.roles ?? []).slice(0, 3).map((r) => r.label);
  const teams = (method?.authorities ?? [])
    .filter((a) => a.kind === "team")
    .slice(0, 3)
    .map((a) => a.label);
  return [
    {
      title: "Application role",
      note: "What you can do anywhere in Nodus",
      items: ["Reader", "Writer", "Admin"],
    },
    {
      title: "Project access",
      note: "What you can do on one project",
      items: ["Owner", "Maintainer", "Editor"],
    },
    {
      title: "Process role",
      note: "Named by the process for each phase",
      items: processRoles.length ? processRoles : ROLE_FALLBACK_PROCESS,
    },
    {
      title: "Team",
      note: "A group of people that decides a checkpoint",
      items: teams.length ? teams : ROLE_FALLBACK_TEAMS,
    },
  ];
}

/** Application role, project access, process role and team as four bands. */
export function RoleLayers(props: FigureProps) {
  const layers = roleLayers(props);
  return (
    <Diagram
      height={8 + layers.length * 80}
      title={roleLayersMeta.title}
      desc={roleLayersMeta.description}
    >
      {layers.map((layer, i) => {
        const y = 8 + i * 80;
        return (
          <g key={layer.title}>
            <Lane x={8} y={y} w={384} h={72} title={layer.title} />
            <Txt x={16} y={y + 32} fill={MUTED} fitWidth={368}>
              {layer.note}
            </Txt>
            {layer.items.map((item, k) => (
              <Pill
                key={item}
                x={16 + k * 122}
                y={y + 42}
                w={114}
                label={fit(item, 106)}
                tone={i === 3 ? "info" : "quiet"}
              />
            ))}
          </g>
        );
      })}
    </Diagram>
  );
}

export function roleLayersText(props: FigureProps): string {
  return numbered(
    roleLayers(props).map(
      (layer) =>
        `${layer.title}: ${layer.note.toLowerCase()}, for example ${layer.items.join(", ")}`,
    ),
  );
}

export const radarLinksMeta: Meta = {
  title: "How projects and the radar are linked",
  description:
    "A project links up to five technologies, each with a reason. The links are evidence for the curator. A project never moves a technology to another ring.",
};

/** Project to technology links, evidence for the curator, never a ring move. */
export function RadarLinks() {
  return (
    <Diagram
      height={232}
      title={radarLinksMeta.title}
      desc={radarLinksMeta.description}
    >
      <Box
        x={8}
        y={20}
        w={96}
        h={60}
        lines={["Project", "links up to 5"]}
        tone="info"
      />
      <Box
        x={156}
        y={20}
        w={96}
        h={60}
        lines={["Technology", "with a reason"]}
      />
      <Box
        x={304}
        y={20}
        w={88}
        h={60}
        lines={["Curator", "reads the", "evidence"]}
        tone="quiet"
      />
      <Arrow
        points={[
          [104, 50],
          [156, 50],
        ]}
      />
      <Txt x={130} y={44} anchor="middle" fill={MUTED}>
        link
      </Txt>
      <Arrow
        kind="muted"
        points={[
          [252, 50],
          [304, 50],
        ]}
      />
      <Txt x={278} y={44} anchor="middle" fill={MUTED}>
        evidence
      </Txt>
      <Arrow
        kind="stop"
        points={[
          [56, 80],
          [56, 148],
        ]}
      />
      <Txt x={66} y={118} fill={MUTED} fitWidth={300}>
        A project never moves a ring
      </Txt>
      <Caps x={GRID} y={140}>
        Rings, from the centre outwards
      </Caps>
      {RINGS.map((ring, i) => (
        <g key={ring.name}>
          <rect
            x={8 + i * 98}
            y={150}
            width={88}
            height={24}
            rx={12}
            fill={PAPER}
            stroke={ring.color}
            strokeWidth={2.5}
          />
          <Txt
            x={8 + i * 98 + 44}
            y={166}
            anchor="middle"
            weight={700}
            fitWidth={80}
          >
            {ring.name.charAt(0) + ring.name.slice(1).toLowerCase()}
          </Txt>
        </g>
      ))}
      <Txt x={GRID} y={202} fill={MUTED} fitWidth={384}>
        Nominating a technology adds it to the backlog.
      </Txt>
      <Txt x={GRID} y={220} fill={MUTED} fitWidth={384}>
        Moving a ring stays with the curator.
      </Txt>
    </Diagram>
  );
}

export const radarLinksText = () =>
  numbered([
    "A project links up to five technologies, each with a reason",
    "The links are evidence that goes one way, to the curator",
    "A project never moves a technology to another ring",
    "Nominating a technology adds it to the backlog; moving a ring stays with the curator",
  ]);

export const decisionSessionMeta: Meta = {
  title: "A decision session",
  description:
    "The agenda is a list on the left with one item open on the right. Choose an outcome, give a rationale and record it to move to the next item. The header shows progress.",
};

/** Agenda on the left, one item on the right, progress at the top. */
export function DecisionSession() {
  const agenda = [
    { label: "1  Done", tone: "quiet" },
    { label: "2  Done", tone: "quiet" },
    { label: "3  Now", tone: "info" },
    { label: "4  Waiting", tone: "plain" },
    { label: "5  Waiting", tone: "plain" },
  ] as const;
  return (
    <Diagram
      height={206}
      title={decisionSessionMeta.title}
      desc={decisionSessionMeta.description}
    >
      <Txt x={8} y={22} weight={700} fitWidth={200}>
        Decision session
      </Txt>
      <Pill x={312} y={6} w={80} label="3 of 7" tone="info" />
      {agenda.map((row, i) => (
        <Box
          key={row.label}
          x={8}
          y={36 + i * 32}
          w={118}
          h={26}
          lines={row.label}
          tone={row.tone}
          heavy={i === 2}
          radius={6}
        />
      ))}
      <Box x={138} y={36} w={254} h={160} lines="" radius={10} />
      <Txt x={150} y={56} weight={700} fitWidth={230}>
        Item being decided
      </Txt>
      <Placeholder x={150} y={66} w={220} />
      <Placeholder x={150} y={80} w={190} />
      <Caps x={150} y={110}>
        Choose an outcome
      </Caps>
      <Pill x={150} y={118} w={72} label="Approve" tone="success" />
      <Pill x={228} y={118} w={72} label="Reject" tone="danger" />
      <Pill x={306} y={118} w={72} label="Hold" tone="warning" />
      <Txt x={150} y={158} fill={MUTED} fitWidth={60}>
        Rationale
      </Txt>
      <Placeholder x={212} y={152} w={166} />
      <Box
        x={254}
        y={166}
        w={128}
        h={24}
        lines="Record and next"
        tone="ink"
        bold
        radius={6}
      />
    </Diagram>
  );
}

export const decisionSessionText = () =>
  numbered([
    "The agenda lists the items on the left; the open item is marked and the header shows progress, for example 3 of 7",
    "Choose an outcome and give a rationale for the open item",
    "Record and next saves the decision and opens the next item",
  ]);

export const myWorkMeta: Meta = {
  title: "My work",
  description:
    "My work has four sections: what is waiting for you, your open actions, your projects, and what is waiting for others.",
};

/** The four sections of the My work inbox. */
export function MyWorkAnatomy() {
  const row = (
    y: number,
    chip: string,
    tone: "warning" | "danger" | "info",
  ) => (
    <g>
      <Placeholder x={24} y={y + 8} w={210} />
      <Pill x={300} y={y} w={76} label={chip} tone={tone} />
    </g>
  );
  return (
    <Diagram
      height={278}
      title={myWorkMeta.title}
      desc={myWorkMeta.description}
    >
      <WireBlock
        x={8}
        y={8}
        w={384}
        h={62}
        n={1}
        label="Waiting for you: submissions you can decide"
      >
        {row(38, "Decide", "warning")}
      </WireBlock>
      <WireBlock
        x={8}
        y={78}
        w={384}
        h={62}
        n={2}
        label="My open actions: overdue ones are marked"
      >
        {row(108, "Overdue", "danger")}
      </WireBlock>
      <WireBlock
        x={8}
        y={148}
        w={384}
        h={68}
        n={3}
        label="Your projects: one card each"
      >
        {[0, 1, 2].map((i) => (
          <g key={i}>
            <rect
              x={20 + i * 122}
              y={178}
              width={108}
              height={30}
              rx={6}
              fill="var(--color-neutral-bg)"
              stroke="var(--color-neutral-border)"
              strokeWidth={1.5}
            />
            <Placeholder x={28 + i * 122} y={186} w={70} />
            <Placeholder x={28 + i * 122} y={197} w={44} h={6} />
          </g>
        ))}
      </WireBlock>
      <WireBlock
        x={8}
        y={224}
        w={384}
        h={46}
        n={4}
        label="Waiting for others: no action for you"
      >
        <Placeholder x={24} y={254} w={210} />
      </WireBlock>
    </Diagram>
  );
}

export const myWorkText = () =>
  numbered([
    "Waiting for you: submissions you can decide",
    "My open actions, with overdue ones marked",
    "Your projects, one card each",
    "Waiting for others: submitted and waiting, with no action for you",
  ]);

export const boardMeta: Meta = {
  title: "Anatomy of a board card",
  description:
    "The funnel board has a column per phase. One card is shown close up with numbered parts, and a compact row for projects that are on hold or stopped.",
};

/** One board card, zoomed in, with numbered parts. */
export function BoardAnatomy() {
  const parts = [
    "Identifier and title; a pause mark when on hold",
    "Next step still to do",
    "Business owner",
    "Chips: track, route and planned",
    "Not checked recently: needs review",
    "Open actions and the link to record a result",
  ];
  return (
    <Diagram height={296} title={boardMeta.title} desc={boardMeta.description}>
      {[1, 3, 5].map((n, i) => (
        <g key={n}>
          <rect
            x={8 + i * 132}
            y={8}
            width={120}
            height={24}
            rx={6}
            fill={`var(--color-funnel-phase-${n})`}
            stroke={`var(--color-funnel-phase-${n})`}
          />
          <Txt
            x={8 + i * 132 + 60}
            y={24}
            anchor="middle"
            weight={700}
            fill={`var(--color-funnel-phase-${n}-text)`}
            fitWidth={110}
          >
            {`Phase ${i + 1}`}
          </Txt>
        </g>
      ))}
      <Caps x={GRID} y={52}>
        One card, close up
      </Caps>
      <rect
        x={8}
        y={60}
        width={384}
        height={170}
        rx={10}
        fill={PAPER}
        stroke={INK}
        strokeWidth={1.5}
      />
      {parts.map((part, i) => (
        <g key={part}>
          <Badge x={26} y={80 + i * 26} n={i + 1} />
          <Txt x={44} y={84 + i * 26} fitWidth={340}>
            {part}
          </Txt>
        </g>
      ))}
      <WireBlock
        x={8}
        y={246}
        w={384}
        h={38}
        n={7}
        label="On hold or stopped: compact row"
        tone="quiet"
      />
    </Diagram>
  );
}

export const boardText = () =>
  numbered([
    "Identifier and title, with a pause mark when the project is on hold",
    "The next step still to do",
    "The business owner",
    "Chips for the track, the route and planned",
    "Not checked recently, which means the project needs review",
    "Open actions and the link to record a result",
    "Projects that are on hold or stopped appear as a compact row",
  ]);

export const projectPageMeta: Meta = {
  title: "Anatomy of a project page",
  description:
    "A wireframe of the project page with nine numbered parts: header, what we need, phase bar, current phase, actions, team, links, decisions and activity.",
};

/** The project page as a wireframe with nine numbered parts. */
export function ProjectPageAnatomy() {
  return (
    <Diagram
      height={294}
      title={projectPageMeta.title}
      desc={projectPageMeta.description}
    >
      <WireBlock
        x={8}
        y={8}
        w={384}
        h={30}
        n={1}
        label="Header: identifier, title, status, track"
      />
      <WireBlock
        x={8}
        y={46}
        w={384}
        h={26}
        n={2}
        label="What we need"
        tone="info"
      />
      <WireBlock
        x={8}
        y={80}
        w={384}
        h={44}
        n={3}
        label="Phase bar: passed, current and next"
      >
        {[1, 2, 3, 4, 5].map((n, i) => (
          <g key={n}>
            <rect
              x={18 + i * 70}
              y={98}
              width={64}
              height={18}
              rx={4}
              fill={`var(--color-funnel-phase-${n})`}
              stroke={
                i === 2
                  ? "var(--color-brand-orange)"
                  : `var(--color-funnel-phase-${n})`
              }
              strokeWidth={i === 2 ? 3 : 1}
            />
            {i === 2 ? (
              <Txt
                x={18 + i * 70 + 32}
                y={111}
                anchor="middle"
                weight={700}
                fill={`var(--color-funnel-phase-${n}-text)`}
              >
                now
              </Txt>
            ) : null}
          </g>
        ))}
      </WireBlock>
      <WireBlock
        x={8}
        y={132}
        w={384}
        h={56}
        n={4}
        label="Current phase: steps, fields, checkpoints"
      >
        <rect
          x={20}
          y={157}
          width={12}
          height={12}
          rx={2}
          fill={PAPER}
          stroke={INK}
          strokeWidth={1.5}
        />
        <Placeholder x={38} y={159} w={150} />
        <Dia rule="authority_decides" x={232} y={163} size={16} />
        <Placeholder x={246} y={159} w={120} />
      </WireBlock>
      {["Actions", "Team", "Links"].map((label, i) => (
        <WireBlock
          key={label}
          x={8 + i * 131}
          y={196}
          w={122}
          h={40}
          n={5 + i}
          label={label}
        >
          <Placeholder x={22 + i * 131} y={224} w={90} h={6} />
        </WireBlock>
      ))}
      {["Decisions", "Activity"].map((label, i) => (
        <WireBlock
          key={label}
          x={8 + i * 196}
          y={244}
          w={188}
          h={40}
          n={8 + i}
          label={label}
        >
          <Placeholder x={22 + i * 196} y={272} w={150} h={6} />
        </WireBlock>
      ))}
    </Diagram>
  );
}

export const projectPageText = () =>
  numbered([
    "Header: identifier, title, status and track",
    "What we need",
    "Phase bar: passed, current and next phases",
    "Current phase: steps, fields and checkpoints",
    "Actions",
    "Team",
    "Links",
    "Decisions",
    "Activity",
  ]);
