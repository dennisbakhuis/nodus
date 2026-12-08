import type {
  CheckpointRule,
  MethodDefinition,
  MethodPhase,
} from "../../funnel/methodTypes";
import {
  WhoDecides,
  checkpointParties,
  decisionRows,
} from "../../funnel/WhoDecides";
import {
  ACCENT,
  Arrow,
  Box,
  Dia,
  Diagram,
  GRID,
  INK,
  MUTED,
  PAPER,
  Pill,
  Txt,
  fit,
  numbered,
  wrapLines,
  type FigureProps,
} from "./common";

type Meta = { title: string; description: string };

const RULE_SHORT: Record<CheckpointRule, string> = {
  authority_decides: "Decision-maker decides",
  team_records: "Team checks itself",
  auto_if_safe: "Self-assessment",
  objection_window: "Objection window",
};

type JourneyCheckpoint = { label: string; rule: CheckpointRule; who: string };
type JourneyPhase = {
  key: string;
  label: string;
  checkpoints: JourneyCheckpoint[];
};

const FALLBACK_PHASES: JourneyPhase[] = [
  "Idea",
  "Explore",
  "Develop",
  "Pilot",
  "Implement",
].map((label, i, all) => ({
  key: label.toLowerCase(),
  label,
  checkpoints:
    i < all.length - 1
      ? [
          {
            label: "Checkpoint",
            rule: "authority_decides",
            who: "Decision-maker",
          },
        ]
      : [],
}));

function partyNames(
  method: MethodDefinition,
  checkpoint: Parameters<typeof checkpointParties>[1],
): string {
  return checkpointParties(method, checkpoint)
    .map((party) => party.label)
    .join(", ");
}

function journeyPhases(method: MethodDefinition | undefined): JourneyPhase[] {
  if (!method || method.phases.length === 0) return FALLBACK_PHASES;
  return method.phases.map((phase) => ({
    key: phase.key,
    label: phase.label,
    checkpoints: (phase.checkpoints ?? []).map((cp) => ({
      label: cp.label,
      rule: cp.rule,
      who: partyNames(method, cp),
    })),
  }));
}

function endStates(method: MethodDefinition | undefined) {
  const states = (method?.end_states ?? []).map((s) => ({
    label: s.label,
    tone: s.kind === "completed" ? ("success" as const) : ("danger" as const),
  }));
  return states.length
    ? states.slice(0, 2)
    : [
        { label: "Completed", tone: "success" as const },
        { label: "Stopped", tone: "danger" as const },
      ];
}

export const projectJourneyMeta: Meta = {
  title: "The journey from idea to implementation",
  description:
    "The phases of the process in order, each with its checkpoints, who decides them, and the two ways a project can end.",
};

const PHASE_ROW_MIN = 40;
const CHECKPOINT_ROW = 30;
const ROW_GAP = 12;

/** Every phase with its checkpoints; generic five phases without a process. */
export function ProjectJourney({ context }: FigureProps) {
  const phases = journeyPhases(context.method);
  const current = context.project?.phaseKey;
  const ends = endStates(context.method);
  const used = [
    ...new Set(phases.flatMap((p) => p.checkpoints.map((c) => c.rule))),
  ];
  let y = GRID;
  const rows = phases.map((phase) => {
    const h = Math.max(
      PHASE_ROW_MIN,
      phase.checkpoints.length * CHECKPOINT_ROW + 8,
    );
    const row = { phase, y, h };
    y += h + ROW_GAP;
    return row;
  });
  const endY = y;
  const legendY = endY + 22 + 18;
  const height = legendY + Math.ceil(used.length / 2) * 22 + GRID;
  return (
    <Diagram
      height={height}
      title={projectJourneyMeta.title}
      desc={projectJourneyMeta.description}
    >
      {rows.map(({ phase, y: top, h }, i) => {
        const shade = (i % 5) + 1;
        const isCurrent = phase.key === current;
        return (
          <g key={phase.key}>
            <rect
              x={8}
              y={top}
              width={190}
              height={h}
              rx={8}
              fill={`var(--color-funnel-phase-${shade})`}
              stroke={isCurrent ? ACCENT : `var(--color-funnel-phase-${shade})`}
              strokeWidth={isCurrent ? 3 : 1}
            />
            <Txt
              x={20}
              y={top + h / 2 + (isCurrent ? -2 : 4)}
              weight={700}
              fill={`var(--color-funnel-phase-${shade}-text)`}
              fitWidth={166}
            >
              {fit(`${i + 1}  ${phase.label}`, 166)}
            </Txt>
            {isCurrent ? (
              <Txt
                x={20}
                y={top + h / 2 + 13}
                fill={`var(--color-funnel-phase-${shade}-text)`}
                fitWidth={166}
              >
                You are here
              </Txt>
            ) : null}
            {phase.checkpoints.map((cp, k) => {
              const cy = top + 4 + k * CHECKPOINT_ROW + CHECKPOINT_ROW / 2;
              return (
                <g key={`${cp.label}-${k}`}>
                  <Dia rule={cp.rule} x={224} y={cy} size={18} />
                  <Txt x={242} y={cy - 2} weight={700} fitWidth={150}>
                    {fit(cp.label, 150)}
                  </Txt>
                  <Txt x={242} y={cy + 11} fill={MUTED} fitWidth={150}>
                    {fit(cp.who, 150)}
                  </Txt>
                </g>
              );
            })}
            <Arrow
              points={[
                [103, top + h],
                [103, top + h + ROW_GAP],
              ]}
            />
          </g>
        );
      })}
      {ends.map((end, i) => (
        <Pill
          key={end.label}
          x={8 + i * 196}
          y={endY}
          w={188}
          h={22}
          label={fit(end.label, 180)}
          tone={end.tone}
        />
      ))}
      {used.map((rule, i) => {
        const rowY = legendY + Math.floor(i / 2) * 22;
        return (
          <g key={rule}>
            <Dia rule={rule} x={18 + (i % 2) * 196} y={rowY + 8} size={16} />
            <Txt x={32 + (i % 2) * 196} y={rowY + 12} fitWidth={160}>
              {RULE_SHORT[rule]}
            </Txt>
          </g>
        );
      })}
    </Diagram>
  );
}

export function projectJourneyText({ context }: FigureProps): string {
  const phases = journeyPhases(context.method);
  const parts = phases.map((phase) => {
    const cps = phase.checkpoints.map((c) => `${c.label} (${c.who})`);
    return cps.length
      ? `${phase.label}, checkpoints: ${cps.join("; ")}`
      : phase.label;
  });
  const ends = endStates(context.method).map((e) => e.label);
  return `${numbered(parts)} A project can end as ${ends.join(" or ")}.`;
}

type StripItem =
  | { kind: "step"; label: string; deliverables: number }
  | { kind: "checkpoint"; label: string; rule: CheckpointRule; who: string };

const FALLBACK_STRIP: { label: string; items: StripItem[] } = {
  label: "A phase",
  items: [
    { kind: "step", label: "First step", deliverables: 0 },
    { kind: "step", label: "Second step", deliverables: 1 },
    {
      kind: "checkpoint",
      label: "Checkpoint",
      rule: "authority_decides",
      who: "Decision-maker",
    },
  ],
};

function pickPhase(
  method: MethodDefinition,
  params: Record<string, string>,
  currentKey: string | undefined,
): MethodPhase {
  const wanted = params.phase ?? currentKey;
  return method.phases.find((p) => p.key === wanted) ?? method.phases[0]!;
}

function stripOf(props: FigureProps): { label: string; items: StripItem[] } {
  const method = props.context.method;
  if (!method || method.phases.length === 0) return FALLBACK_STRIP;
  const phase = pickPhase(
    method,
    props.params,
    props.context.project?.phaseKey,
  );
  const checkpoints = phase.checkpoints ?? [];
  const toItem = (cp: (typeof checkpoints)[number]): StripItem => ({
    kind: "checkpoint",
    label: cp.label,
    rule: cp.rule,
    who: partyNames(method, cp),
  });
  const placed = new Set<string>();
  const items: StripItem[] = [];
  for (const step of phase.steps ?? []) {
    items.push({
      kind: "step",
      label: step.label,
      deliverables: (step.deliverables ?? []).length,
    });
    for (const cp of checkpoints) {
      const pos = cp.position;
      if (typeof pos === "object" && pos.after_step === step.key) {
        items.push(toItem(cp));
        placed.add(cp.key);
      }
    }
  }
  for (const cp of checkpoints) {
    if (!placed.has(cp.key)) items.push(toItem(cp));
  }
  return { label: phase.label, items };
}

function deliverableText(count: number): string {
  return `${count} ${count === 1 ? "deliverable" : "deliverables"}`;
}

export const phaseStripMeta: Meta = {
  title: "One phase in detail",
  description:
    "The steps of one phase in order, with its checkpoints at their position and the number of deliverables per step.",
};

/** One phase: steps in order, checkpoints where they happen. Optional `phase` key. */
export function PhaseStrip(props: FigureProps) {
  const { label, items } = stripOf(props);
  let y = 40;
  const placed = items.map((item) => {
    const h = item.kind === "step" ? 32 : 36;
    const row = { item, y, h };
    y += h;
    return row;
  });
  return (
    <Diagram
      height={y + GRID}
      title={phaseStripMeta.title}
      desc={phaseStripMeta.description}
    >
      <Txt x={8} y={20} weight={700} fitWidth={380}>
        {fit(label, 380)}
      </Txt>
      <Arrow
        head={false}
        kind="muted"
        points={[
          [24, 36],
          [24, y],
        ]}
      />
      {placed.map(({ item, y: top, h }, i) => {
        const cy = top + h / 2;
        if (item.kind === "step") {
          return (
            <g key={i}>
              <circle cx={24} cy={cy} r={5} fill={INK} stroke={INK} />
              <Box
                x={44}
                y={top + 3}
                w={236}
                h={h - 6}
                lines={fit(item.label, 228)}
                radius={6}
              />
              {item.deliverables > 0 ? (
                <Txt x={290} y={cy + 4} fill={MUTED} fitWidth={100}>
                  {deliverableText(item.deliverables)}
                </Txt>
              ) : null}
            </g>
          );
        }
        return (
          <g key={i}>
            <rect
              x={12}
              y={cy - 13}
              width={24}
              height={26}
              fill={PAPER}
              stroke="none"
            />
            <Dia rule={item.rule} x={24} y={cy} size={20} />
            <Txt x={44} y={cy - 2} weight={700} fitWidth={340}>
              {fit(item.label, 340)}
            </Txt>
            <Txt x={44} y={cy + 12} fill={MUTED} fitWidth={340}>
              {fit(item.who, 340)}
            </Txt>
          </g>
        );
      })}
    </Diagram>
  );
}

export function phaseStripText(props: FigureProps): string {
  const { label, items } = stripOf(props);
  const parts = items.map((item) =>
    item.kind === "step"
      ? `Step: ${item.label}${item.deliverables ? `, ${deliverableText(item.deliverables)}` : ""}`
      : `Checkpoint: ${item.label}, ${RULE_SHORT[item.rule].toLowerCase()} (${item.who})`,
  );
  return `${label}: ${numbered(parts)}`;
}

export const routesMeta: Meta = {
  title: "Routes through the process",
  description:
    "One checkpoint outcome chooses a route. The steps of the other routes are skipped, and the routes join again afterwards.",
};

function routesOf({ params, context }: FigureProps) {
  const groups = context.method?.path_groups ?? [];
  const group = groups.find((g) => g.key === params.group) ?? groups[0];
  if (!group || group.paths.length === 0) {
    return {
      label: "Routes",
      paths: ["Route A", "Route B", "Route C"].map((label) => ({
        key: label,
        label,
      })),
      chosen: undefined as string | undefined,
    };
  }
  return {
    label: group.label,
    paths: group.paths.map((p) => ({ key: p.key, label: p.label })),
    chosen: context.project?.paths?.[group.key],
  };
}

/** A checkpoint outcome fanning into routes that join again. */
export function Routes(props: FigureProps) {
  const { label, paths, chosen } = routesOf(props);
  const shown =
    paths.length > 4
      ? [
          ...paths.slice(0, 3),
          { key: "__more__", label: `${paths.length - 3} more` },
        ]
      : paths;
  const n = shown.length;
  const w = (384 - (n - 1) * 8) / n;
  const chars = Math.max(6, Math.floor((w - 8) / 6.2));
  return (
    <Diagram
      height={214}
      title={routesMeta.title}
      desc={routesMeta.description}
    >
      <Box
        x={80}
        y={8}
        w={240}
        h={36}
        lines={["Checkpoint outcome", "chooses the route"]}
        tone="ink"
      />
      {shown.map((path, i) => {
        const x = 8 + i * (w + 8);
        const cx = x + w / 2;
        const isChosen = chosen !== undefined && path.key === chosen;
        const skipped = chosen !== undefined && !isChosen;
        const lines = wrapLines(path.label, chars, 2);
        if (isChosen) lines.push(fit("your route", w - 8));
        return (
          <g key={path.key}>
            <Arrow
              points={[
                [200, 44],
                [200, 60],
                [cx, 60],
                [cx, 76],
              ]}
            />
            <Box
              x={x}
              y={76}
              w={w}
              h={56}
              lines={lines}
              tone={skipped ? "quiet" : "info"}
              dashed={skipped}
              heavy={isChosen}
            />
            <Arrow
              points={[
                [cx, 132],
                [cx, 148],
                [200, 148],
                [200, 164],
              ]}
              kind={skipped ? "muted" : "flow"}
            />
          </g>
        );
      })}
      <Box
        x={80}
        y={164}
        w={240}
        h={30}
        lines="The routes join again"
        tone="quiet"
      />
      <Txt x={GRID} y={210} fill={MUTED} fitWidth={384}>
        {fit(`Route group: ${label}`, 384)}
      </Txt>
    </Diagram>
  );
}

export function routesText(props: FigureProps): string {
  const { label, paths, chosen } = routesOf(props);
  const names = paths.map((p) => p.label).join(", ");
  const own = paths.find((p) => p.key === chosen);
  return `A checkpoint outcome chooses a route from ${label}: ${names}. The steps of the other routes are skipped and the routes join again afterwards.${own ? ` This project is on ${own.label}.` : ""}`;
}

export const whoDecidesMeta: Meta = {
  title: "Who decides in each phase",
  description:
    "A table with a row per decision-maker and a column per phase, showing which checkpoints each decides.",
};

/** Thin wrapper around the who-decides table. */
export function WhoDecidesFigure({ context }: FigureProps) {
  if (!context.method) return null;
  return (
    <WhoDecides
      definition={context.method}
      currentPhaseKey={context.project?.phaseKey}
    />
  );
}

export function whoDecidesText({ context }: FigureProps): string {
  const method = context.method;
  if (!method) return "";
  const phaseLabel = new Map(method.phases.map((p) => [p.key, p.label]));
  return decisionRows(method)
    .map((row) => {
      const cells = [...row.cells.entries()].map(
        ([phase, list]) =>
          `${phaseLabel.get(phase) ?? phase}: ${list.map((c) => c.label).join(", ")}`,
      );
      return `${row.party.label} decides ${cells.join("; ")}.`;
    })
    .join(" ");
}
