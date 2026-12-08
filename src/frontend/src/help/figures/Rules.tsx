import type { CheckpointRule } from "../../funnel/methodTypes";
import {
  Arrow,
  Box,
  Dia,
  Diagram,
  GRID,
  Txt,
  fit,
  type FigureProps,
  type Tone,
} from "./common";

export const RULES: CheckpointRule[] = [
  "auto_if_safe",
  "team_records",
  "authority_decides",
  "objection_window",
];

type Stage = { lines: string[]; tone: Tone }[];

type RuleFlow = { name: string; stages: Stage[]; text: string };

type RuleOptions = { who?: string; days?: number };

const DEFAULT_WHO = "Decision-maker";

function ruleFlow(rule: CheckpointRule, { who, days }: RuleOptions): RuleFlow {
  switch (rule) {
    case "auto_if_safe":
      return {
        name: "Self-assessment",
        stages: [
          [{ lines: ["Team answers", "the questions"], tone: "plain" }],
          [
            { lines: ["None flagged", "passes"], tone: "success" },
            { lines: ["Any flagged", "needs review"], tone: "warning" },
          ],
        ],
        text: "The team answers the questions. If no answer is flagged the checkpoint passes. If any answer is flagged it needs a review.",
      };
    case "team_records":
      return {
        name: "Team checks itself",
        stages: [
          [{ lines: ["Team does", "the checks"], tone: "plain" }],
          [{ lines: ["Team records", "the result"], tone: "info" }],
          [{ lines: ["Checkpoint", "passed"], tone: "success" }],
        ],
        text: "Your team checks this itself: it does the checks, records the result and the checkpoint passes.",
      };
    case "authority_decides":
      return {
        name: who ? `${who} decides` : "Decision-maker decides",
        stages: [
          [{ lines: ["Team submits", "the evidence"], tone: "plain" }],
          [{ lines: [who ?? DEFAULT_WHO, "decides"], tone: "info" }],
          [
            { lines: ["Passed"], tone: "success" },
            { lines: ["Not passed"], tone: "warning" },
          ],
        ],
        text: `The team submits the evidence. ${who ?? "The decision-maker"} decides: passed or not passed.`,
      };
    case "objection_window":
      return {
        name: "Objection window",
        stages: [
          [{ lines: ["Team notifies", "the others"], tone: "plain" }],
          [
            {
              lines: days
                ? [
                    `${days} working ${days === 1 ? "day" : "days"}`,
                    "window runs",
                  ]
                : ["Window runs", "for set days"],
              tone: "info",
            },
          ],
          [
            { lines: ["No objection", "passes"], tone: "success" },
            { lines: ["Objection", "review"], tone: "warning" },
          ],
        ],
        text: `The team notifies the others and the objection window runs${days ? ` for ${days} working ${days === 1 ? "day" : "days"}` : ""}. With no objection the checkpoint passes. An objection needs a review.`,
      };
  }
}

function RuleCard({
  rule,
  x,
  y,
}: {
  rule: CheckpointRule;
  x: number;
  y: number;
}) {
  const flow = ruleFlow(rule, {});
  const width = 190;
  const inner = width - 2 * GRID;
  const rowH = 34;
  const gap = 14;
  const top = y + 38;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={176}
        rx={10}
        fill="var(--neutral-page)"
        stroke="var(--neutral-control-border)"
        strokeWidth={1.5}
      />
      <Dia rule={rule} x={x + 22} y={y + 20} size={20} />
      <Txt x={x + 40} y={y + 24} weight={700} fitWidth={width - 48}>
        {flow.name}
      </Txt>
      {flow.stages.map((stage, row) => {
        const rowY = top + row * (rowH + gap);
        const boxW = stage.length === 1 ? inner : (inner - 6) / 2;
        return (
          <g key={row}>
            {stage.map((box, col) => (
              <Box
                key={col}
                x={x + GRID + col * (boxW + 6)}
                y={rowY}
                w={boxW}
                h={rowH}
                lines={box.lines}
                tone={box.tone}
              />
            ))}
            {row > 0 ? (
              <Arrow
                points={[
                  [x + width / 2, rowY - gap],
                  [x + width / 2, rowY],
                ]}
              />
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

export const checkpointRulesMeta = {
  title: "The four checkpoint rules",
  description:
    "Four cards side by side, one per checkpoint rule. Each shows its diamond and the short path from the team to a result.",
};

/** The four checkpoint rules as four cards in a two by two grid. */
export function CheckpointRules() {
  return (
    <Diagram
      height={368}
      title={checkpointRulesMeta.title}
      desc={checkpointRulesMeta.description}
    >
      <RuleCard rule="auto_if_safe" x={8} y={8} />
      <RuleCard rule="team_records" x={202} y={8} />
      <RuleCard rule="authority_decides" x={8} y={192} />
      <RuleCard rule="objection_window" x={202} y={192} />
    </Diagram>
  );
}

/** Text alternative of the four rules. */
export function checkpointRulesText(): string {
  return RULES.map((rule) => {
    const flow = ruleFlow(rule, {});
    return `${flow.name}: ${flow.text}`;
  }).join(" ");
}

export const checkpointRuleMeta = {
  title: "One checkpoint rule",
  description:
    "The steps of one checkpoint rule from the team to a result, drawn with the diamond of that rule.",
};

function readRule(params: Record<string, string>): CheckpointRule {
  return RULES.includes(params.rule as CheckpointRule)
    ? (params.rule as CheckpointRule)
    : "authority_decides";
}

function readDays(params: Record<string, string>): number | undefined {
  const days = Number.parseInt(params.days ?? "", 10);
  return Number.isFinite(days) && days > 0 ? Math.min(days, 99) : undefined;
}

function readWho(params: Record<string, string>): string | undefined {
  const who = params.who?.trim();
  return who ? who : undefined;
}

/** One rule as a horizontal strip: `rule`, optional `who` and `days`. */
export function CheckpointRuleStrip({ params }: FigureProps) {
  const rule = readRule(params);
  const flow = ruleFlow(rule, { who: readWho(params), days: readDays(params) });
  const count = flow.stages.length;
  const gap = 28;
  const colW = (400 - 2 * GRID - (count - 1) * gap) / count;
  const boxH = 34;
  const top = 44;
  const maxAlt = Math.max(...flow.stages.map((s) => s.length));
  const stackH = maxAlt * boxH + (maxAlt - 1) * 6;
  const mid = top + stackH / 2;
  const centreY = (stage: Stage, k: number) => {
    const h = stage.length * boxH + (stage.length - 1) * 6;
    return mid - h / 2 + k * (boxH + 6) + boxH / 2;
  };
  return (
    <Diagram
      height={top + stackH + GRID * 2}
      title={checkpointRuleMeta.title}
      desc={checkpointRuleMeta.description}
    >
      <Dia rule={rule} x={22} y={22} size={22} />
      <Txt x={42} y={27} weight={700} fitWidth={340}>
        {fit(flow.name, 340)}
      </Txt>
      {flow.stages.map((stage, s) => {
        const x = GRID + s * (colW + gap);
        return (
          <g key={s}>
            {stage.map((box, k) => (
              <Box
                key={k}
                x={x}
                y={centreY(stage, k) - boxH / 2}
                w={colW}
                h={boxH}
                lines={box.lines.map((line) => fit(line, colW - GRID))}
                tone={box.tone}
              />
            ))}
            {s > 0
              ? stage.map((_, k) => {
                  const toY = centreY(stage, k);
                  const fromX = x - gap;
                  return (
                    <Arrow
                      key={k}
                      points={[
                        [fromX, mid],
                        [fromX + gap / 2, mid],
                        [fromX + gap / 2, toY],
                        [x, toY],
                      ]}
                    />
                  );
                })
              : null}
          </g>
        );
      })}
    </Diagram>
  );
}

/** Text alternative of one rule. */
export function checkpointRuleText({ params }: FigureProps): string {
  return ruleFlow(readRule(params), {
    who: readWho(params),
    days: readDays(params),
  }).text;
}
