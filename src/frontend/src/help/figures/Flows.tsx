import {
  Arrow,
  Box,
  Caps,
  Dia,
  Diagram,
  GRID,
  Lane,
  MUTED,
  Pill,
  Txt,
  fit,
  numbered,
  type FigureProps,
} from "./common";

type Meta = { title: string; description: string };

function Note({ y, children }: { y: number; children: string }) {
  return (
    <Txt x={GRID} y={y} fill={MUTED} fitWidth={400 - 2 * GRID}>
      {children}
    </Txt>
  );
}

export const attemptLifecycleMeta: Meta = {
  title: "Life of a submission",
  description:
    "A submission starts as a draft, is submitted with its evidence frozen, and then ends as passed, not passed or withdrawn. A submission that did not pass can be started again.",
};

/** Draft, submitted, then passed, not passed or withdrawn, with the return loop. */
export function AttemptLifecycle() {
  return (
    <Diagram
      height={204}
      title={attemptLifecycleMeta.title}
      desc={attemptLifecycleMeta.description}
    >
      <Box x={8} y={14} w={104} h={36} lines={["Draft", "team prepares"]} />
      <Box
        x={140}
        y={14}
        w={120}
        h={36}
        lines={["Submitted", "evidence frozen"]}
        tone="info"
      />
      <Arrow
        points={[
          [112, 32],
          [140, 32],
        ]}
      />
      <Arrow
        points={[
          [200, 50],
          [200, 110],
        ]}
      />
      <Arrow
        points={[
          [200, 80],
          [100, 80],
          [100, 110],
        ]}
      />
      <Arrow
        points={[
          [200, 80],
          [332, 80],
          [332, 110],
        ]}
      />
      <Box
        x={8}
        y={110}
        w={120}
        h={36}
        tone="warning"
        lines={["Not passed", "decision recorded"]}
      />
      <Box
        x={140}
        y={110}
        w={120}
        h={36}
        tone="success"
        lines={["Passed", "decision recorded"]}
      />
      <Box
        x={272}
        y={110}
        w={120}
        h={36}
        tone="quiet"
        lines={["Withdrawn", "team takes it back"]}
      />
      <Arrow
        kind="return"
        points={[
          [30, 110],
          [30, 50],
        ]}
      />
      <Txt x={36} y={96} fill={MUTED}>
        again
      </Txt>
      <Note y={168}>
        Not passed: the team submits again with its earlier answers.
      </Note>
      <Note y={184}>Only one submission can be open at a time.</Note>
      <Note y={200}>A later decision can replace the latest one.</Note>
    </Diagram>
  );
}

export const attemptLifecycleText = () =>
  numbered([
    "Draft: the team prepares the checkpoint",
    "Submitted: the evidence is frozen",
    "Passed or not passed: a decision is recorded",
    "Withdrawn: the team takes the submission back",
    "After not passed the team submits again, with its earlier answers. Only one submission can be open at a time, and a later decision can replace the latest one",
  ]);

export const objectionWindowMeta: Meta = {
  title: "The objection window in working days",
  description:
    "A timeline of working days after a submission. The clock runs each working day, stops while more information is asked, and the checkpoint passes when the window ends without an objection.",
};

function readDays(params: Record<string, string>): number {
  const days = Number.parseInt(params.days ?? "", 10);
  return Number.isFinite(days) && days > 0 ? Math.min(days, 10) : 5;
}

/** Timeline of the objection window; optional `days`, default 5, at most 10. */
export function ObjectionWindow({ params }: FigureProps) {
  const days = readDays(params);
  const before = days >= 2 ? Math.min(2, days - 1) : 0;
  const units = days + (before > 0 ? 2 : 0);
  const cell = Math.floor(376 / units);
  const left = 12;
  const right = left + units * cell;
  const cells = Array.from({ length: days }, (_, i) => {
    const slot = i < before ? i : i + (before > 0 ? 2 : 0);
    return { day: i + 1, x: left + slot * cell };
  });
  return (
    <Diagram
      height={182}
      title={objectionWindowMeta.title}
      desc={objectionWindowMeta.description}
    >
      <Txt x={left} y={26} weight={700} fitWidth={150}>
        Submitted
      </Txt>
      <Txt x={right} y={26} weight={700} anchor="end" fitWidth={200}>
        Passes if no objection
      </Txt>
      <Arrow
        head={false}
        points={[
          [left, 32],
          [left, 74],
        ]}
      />
      <Arrow
        head={false}
        points={[
          [right, 32],
          [right, 74],
        ]}
      />
      {cells.map((c) => (
        <Box
          key={c.day}
          x={c.x}
          y={42}
          w={cell}
          h={26}
          radius={4}
          tone="info"
          lines={String(c.day)}
        />
      ))}
      {before > 0 ? (
        <Box
          x={left + before * cell}
          y={42}
          w={2 * cell}
          h={26}
          radius={4}
          tone="warning"
          dashed
          lines="paused"
        />
      ) : null}
      <Txt x={left} y={92} weight={700} fitWidth={376}>
        {`Example: ${days} working ${days === 1 ? "day" : "days"}`}
      </Txt>
      <Box x={left} y={104} w={16} h={14} radius={3} tone="info" lines="" />
      <Txt x={left + 24} y={115} fitWidth={340}>
        Working day: the clock runs
      </Txt>
      <Box
        x={left}
        y={124}
        w={16}
        h={14}
        radius={3}
        tone="warning"
        dashed
        lines=""
      />
      <Txt x={left + 24} y={135} fitWidth={340}>
        Paused while the team gives more information
      </Txt>
      <Dia rule="objection_window" x={left + 8} y={152} size={16} />
      <Txt x={left + 24} y={156} fitWidth={340}>
        Passes when the window ends with no objection
      </Txt>
      <Note y={176}>Weekends do not count as working days.</Note>
    </Diagram>
  );
}

export function objectionWindowText({ params }: FigureProps): string {
  const days = readDays(params);
  return numbered([
    "The team submits the checkpoint and the objection window opens",
    `The clock runs for ${days} working ${days === 1 ? "day" : "days"}; weekends do not count`,
    "If more information is asked, the clock pauses until the team has given it",
    "When the window ends without an objection, the checkpoint passes",
  ]);
}

export const projectStatusMeta: Meta = {
  title: "Project status",
  description:
    "The five statuses of a project: planned, active, on hold, stopped and completed, with the moves between them and who may make each move.",
};

/** The five project statuses and the moves between them. */
export function ProjectStatus() {
  return (
    <Diagram
      height={284}
      title={projectStatusMeta.title}
      desc={projectStatusMeta.description}
    >
      <Box x={8} y={100} w={88} h={36} lines="Planned" tone="quiet" bold />
      <Box x={156} y={14} w={88} h={36} lines="On hold" tone="warning" bold />
      <Box x={156} y={100} w={88} h={36} lines="Active" tone="success" bold />
      <Box x={296} y={60} w={88} h={36} lines="Stopped" tone="danger" bold />
      <Box x={296} y={140} w={88} h={36} lines="Completed" tone="info" bold />
      <Arrow
        points={[
          [96, 118],
          [156, 118],
        ]}
      />
      <Txt x={126} y={112} anchor="middle" fill={MUTED}>
        start
      </Txt>
      <Arrow
        points={[
          [184, 100],
          [184, 50],
        ]}
      />
      <Txt x={178} y={80} anchor="end" fill={MUTED}>
        hold
      </Txt>
      <Arrow
        points={[
          [216, 50],
          [216, 100],
        ]}
      />
      <Txt x={222} y={80} fill={MUTED}>
        resume
      </Txt>
      <Arrow
        kind="stop"
        points={[
          [244, 108],
          [270, 108],
          [270, 78],
          [296, 78],
        ]}
      />
      <Arrow
        kind="pass"
        points={[
          [244, 128],
          [262, 128],
          [262, 158],
          [296, 158],
        ]}
      />
      <Arrow
        head={false}
        kind="return"
        points={[
          [384, 158],
          [394, 158],
        ]}
      />
      <Arrow
        kind="return"
        points={[
          [384, 78],
          [394, 78],
          [394, 208],
          [200, 208],
          [200, 136],
        ]}
      />
      <Txt x={297} y={202} anchor="middle" fill={MUTED}>
        reopen
      </Txt>
      <Caps x={GRID} y={238}>
        Who may do what
      </Caps>
      <Note y={254}>
        Hold, resume and stop: a project editor, with a reason.
      </Note>
      <Note y={270}>Complete: an outcome of a checkpoint.</Note>
      <Note y={286}>
        Reopen, into the same phase: a writer or an administrator.
      </Note>
    </Diagram>
  );
}

export const projectStatusText = () =>
  numbered([
    "Planned projects start and become active",
    "Active projects can be put on hold and resumed by a project editor, with a reason",
    "Active projects can be stopped by a project editor, with a reason",
    "Active projects are completed by an outcome of a checkpoint",
    "Stopped and completed projects can be reopened, into the same phase, by a writer or an administrator",
  ]);

export const proposalFlowMeta: Meta = {
  title: "From an idea to a project",
  description:
    "A proposer drafts a proposal, answers the intake questions, sees one of four triage results and submits. A writer validates it: accepted becomes a project, declined goes back for changes, or the proposer withdraws it.",
};

/** Proposal and triage flow in three bands. */
export function ProposalFlow() {
  const triage = [
    ["Fits this", "process"],
    ["Fits another", "process"],
    ["Two linked", "projects"],
    ["Regular", "improvement"],
  ];
  return (
    <Diagram
      height={274}
      title={proposalFlowMeta.title}
      desc={proposalFlowMeta.description}
    >
      <Caps x={GRID} y={14}>
        Proposer
      </Caps>
      <Box x={8} y={22} w={108} h={36} lines={["Draft", "the proposal"]} />
      <Box
        x={146}
        y={22}
        w={108}
        h={36}
        lines={["Answer the", "intake questions"]}
      />
      <Box
        x={284}
        y={22}
        w={108}
        h={36}
        lines={["Triage", "gives a result"]}
        tone="info"
      />
      <Arrow
        points={[
          [116, 40],
          [146, 40],
        ]}
      />
      <Arrow
        points={[
          [254, 40],
          [284, 40],
        ]}
      />
      <Arrow
        points={[
          [338, 58],
          [338, 72],
        ]}
      />
      <Lane x={8} y={72} w={384} h={62} title="Triage result, one of four" />
      {triage.map((lines, i) => (
        <Box
          key={i}
          x={16 + i * 94}
          y={94}
          w={86}
          h={34}
          lines={lines}
          tone="quiet"
        />
      ))}
      <Arrow
        points={[
          [62, 134],
          [62, 160],
        ]}
      />
      <Caps x={GRID} y={152}>
        Submit and validate
      </Caps>
      <Box x={8} y={160} w={108} h={36} lines={["Proposer", "submits"]} />
      <Box
        x={146}
        y={160}
        w={108}
        h={36}
        lines={["Writer", "validates"]}
        tone="info"
      />
      <Arrow
        points={[
          [116, 178],
          [146, 178],
        ]}
      />
      <Arrow
        points={[
          [200, 196],
          [200, 224],
        ]}
      />
      <Arrow
        points={[
          [200, 210],
          [68, 210],
          [68, 224],
        ]}
        kind="pass"
      />
      <Arrow
        points={[
          [200, 210],
          [332, 210],
          [332, 224],
        ]}
        kind="muted"
      />
      <Box
        x={8}
        y={224}
        w={120}
        h={36}
        tone="success"
        lines={["Accepted:", "project created"]}
      />
      <Box
        x={140}
        y={224}
        w={120}
        h={36}
        tone="warning"
        lines={["Declined:", "revise, resubmit"]}
      />
      <Box
        x={272}
        y={224}
        w={120}
        h={36}
        tone="quiet"
        lines={["Withdrawn:", "by the proposer"]}
      />
    </Diagram>
  );
}

export const proposalFlowText = () =>
  numbered([
    "The proposer drafts the proposal and answers the intake questions",
    "Triage gives one of four results: fits this process, fits another process, two linked projects, or a regular improvement",
    "The proposer submits the proposal and a writer validates it",
    "Accepted: a project is created. Declined: it goes back to the proposer to revise and resubmit. Withdrawn: the proposer stops it",
  ]);

export const outcomeEffectsMeta: Meta = {
  title: "What a checkpoint outcome can do",
  description:
    "A checkpoint outcome has one of six effects: advance to the next phase, stay in the phase, put the project on hold, return to an earlier phase, stop it, or complete it.",
};

const EFFECT_ROWS = [
  { effect: "Advance", target: "Next phase", tone: "info", kind: "flow" },
  { effect: "Stay", target: "Same phase", tone: "quiet", kind: "muted" },
  { effect: "Hold", target: "Project on hold", tone: "warning", kind: "flow" },
  { effect: "Return", target: "Earlier phase", tone: "accent", kind: "return" },
  { effect: "Stop", target: "Project stopped", tone: "danger", kind: "stop" },
  {
    effect: "Complete",
    target: "Project completed",
    tone: "success",
    kind: "pass",
  },
] as const;

/** One checkpoint outcome fanning out to its six possible effects. */
export function OutcomeEffects() {
  return (
    <Diagram
      height={226}
      title={outcomeEffectsMeta.title}
      desc={outcomeEffectsMeta.description}
    >
      <Box
        x={8}
        y={84}
        w={104}
        h={60}
        lines={["Checkpoint", "outcome"]}
        tone="ink"
      />
      {EFFECT_ROWS.map((row, i) => {
        const cy = 24 + i * 36;
        return (
          <g key={row.effect}>
            <Arrow
              kind="muted"
              points={[
                [112, 114],
                [132, 114],
                [132, cy],
                [150, cy],
              ]}
            />
            <Pill
              x={150}
              y={cy - 14}
              w={100}
              h={28}
              label={row.effect}
              tone={row.tone}
            />
            <Arrow
              kind={row.kind}
              points={[
                [250, cy],
                [274, cy],
              ]}
            />
            <Box
              x={274}
              y={cy - 14}
              w={118}
              h={28}
              lines={row.target}
              tone="plain"
              dashed={row.effect === "Stay"}
            />
          </g>
        );
      })}
    </Diagram>
  );
}

export const outcomeEffectsText = () =>
  numbered(
    EFFECT_ROWS.map((row) => `${row.effect}: ${row.target.toLowerCase()}`),
  );

export const severalAuthoritiesMeta: Meta = {
  title: "When several decision-makers record a result",
  description:
    "Two or three decision-makers each record one result and the worst result wins, from strongest to weakest: stop, return, hold, stay, advance.",
};

/** Several decision-makers, one record each, the worst result wins. */
export function SeveralAuthorities() {
  const order = [
    { label: "Stop", tone: "danger" },
    { label: "Return", tone: "accent" },
    { label: "Hold", tone: "warning" },
    { label: "Stay", tone: "quiet" },
    { label: "Advance", tone: "success" },
  ] as const;
  return (
    <Diagram
      height={204}
      title={severalAuthoritiesMeta.title}
      desc={severalAuthoritiesMeta.description}
    >
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <Box
            x={8}
            y={8 + i * 44}
            w={124}
            h={36}
            lines={[`Decision-maker ${i + 1}`, "records once"]}
          />
          <Arrow
            points={[
              [132, 26 + i * 44],
              [182, 26 + i * 44],
              [182, 76],
              [232, 76],
            ]}
            kind="muted"
          />
        </g>
      ))}
      <Box
        x={232}
        y={44}
        w={160}
        h={64}
        lines={["The worst result", "wins"]}
        tone="info"
      />
      <Caps x={GRID} y={160}>
        From strongest to weakest
      </Caps>
      {order.map((item, i) => (
        <Pill
          key={item.label}
          x={8 + i * 79}
          y={170}
          w={68}
          label={item.label}
          tone={item.tone}
        />
      ))}
    </Diagram>
  );
}

export const severalAuthoritiesText = () =>
  "When several decision-makers must decide, each records one result. The worst result wins, from strongest to weakest: stop, return, hold, stay, advance.";

export const reviewOutcomesMeta: Meta = {
  title: "What a review outcome does",
  description:
    "The four ways a review can end and what each does: approve passes the checkpoint, approve with conditions passes it and turns conditions into actions, reject means not passed, and more information waits for the team.",
};

/** The four review outcomes and their effects. */
export function ReviewOutcomes() {
  const rows = [
    { left: ["Approve"], right: ["Checkpoint passes"], tone: "success" },
    {
      left: ["Approve", "with conditions"],
      right: ["Passes; each condition", "becomes an action"],
      tone: "success",
    },
    {
      left: ["Reject"],
      right: ["Not passed; the team", "can submit again"],
      tone: "danger",
    },
    {
      left: ["More", "information"],
      right: ["Waits for the team; an", "objection window pauses"],
      tone: "warning",
    },
  ] as const;
  return (
    <Diagram
      height={200}
      title={reviewOutcomesMeta.title}
      desc={reviewOutcomesMeta.description}
    >
      {rows.map((row, i) => (
        <g key={i}>
          <Box
            x={8}
            y={8 + i * 48}
            w={140}
            h={36}
            lines={[...row.left]}
            tone={row.tone}
          />
          <Arrow
            points={[
              [148, 26 + i * 48],
              [176, 26 + i * 48],
            ]}
          />
          <Box x={176} y={8 + i * 48} w={216} h={36} lines={[...row.right]} />
        </g>
      ))}
    </Diagram>
  );
}

export const reviewOutcomesText = () =>
  numbered([
    "Approve: the checkpoint passes",
    "Approve with conditions: it passes and each condition becomes an action",
    "Reject: not passed, and the team can submit again",
    "More information: the review waits for the team, and an objection window pauses",
  ]);

export const methodVersionsMeta: Meta = {
  title: "Process versions and moving projects",
  description:
    "A new draft version is published. A compatible change upgrades projects at once. A breaking change either applies to new projects only or moves projects after removed phases are mapped.",
};

/** Version timeline and the three ways a change reaches projects. */
export function MethodVersions() {
  const columns = [
    {
      x: 8,
      type: ["Compatible", "change"],
      effect: ["Projects upgrade", "at once"],
      kind: "pass",
    },
    {
      x: 142,
      type: ["Breaking change:", "new projects only"],
      effect: ["Existing projects", "stay on version 1"],
      kind: "flow",
    },
    {
      x: 276,
      type: ["Breaking change:", "move projects"],
      effect: ["Removed phases are", "mapped; projects", "then move"],
      kind: "return",
    },
  ] as const;
  return (
    <Diagram
      height={236}
      title={methodVersionsMeta.title}
      desc={methodVersionsMeta.description}
    >
      <Box
        x={8}
        y={8}
        w={112}
        h={36}
        lines={["Version 1", "live"]}
        tone="success"
      />
      <Box x={144} y={8} w={112} h={36} lines={["Version 2", "draft"]} dashed />
      <Box
        x={280}
        y={8}
        w={112}
        h={36}
        lines={["Publish", "version 2"]}
        tone="info"
      />
      <Arrow
        points={[
          [120, 26],
          [144, 26],
        ]}
      />
      <Arrow
        points={[
          [256, 26],
          [280, 26],
        ]}
      />
      {columns.map((col) => {
        const centre = col.x + 60;
        return (
          <g key={col.x}>
            <Arrow
              points={[
                [336, 44],
                [336, 62],
                [centre, 62],
                [centre, 80],
              ]}
              kind="muted"
            />
            <Box
              x={col.x}
              y={80}
              w={120}
              h={36}
              lines={[...col.type]}
              tone="quiet"
            />
            <Arrow
              kind={col.kind}
              points={[
                [centre, 116],
                [centre, 134],
              ]}
            />
            <Box
              x={col.x}
              y={134}
              w={120}
              h={col.effect.length * 14 + 14}
              lines={[...col.effect]}
            />
          </g>
        );
      })}
      <Note y={206}>A project with an open submission waits, then moves.</Note>
      <Note y={222}>
        Open submissions finish on the version they started on.
      </Note>
    </Diagram>
  );
}

export const methodVersionsText = () =>
  numbered([
    "Version 2 starts as a draft and is then published",
    "A compatible change upgrades projects at once",
    "A breaking change for new projects only leaves existing projects on version 1",
    "A breaking change that moves projects maps the removed phases first, then moves them",
    "A project with an open submission waits, and open submissions finish on the version they started on",
  ]);

export function reviewerLabels(
  method: NonNullable<FigureProps["context"]["method"]>,
): string {
  const keys = new Set<string>();
  for (const questionnaire of method.questionnaires ?? []) {
    if (questionnaire.authority) keys.add(questionnaire.authority);
    for (const question of questionnaire.questions ?? []) {
      if (question.authority) keys.add(question.authority);
    }
  }
  const labels = [...keys].map((key) => {
    const authority = (method.authorities ?? []).find((a) => a.key === key);
    return (
      authority?.label ??
      (method.roles ?? []).find((r) => r.key === key)?.label ??
      key
    );
  });
  return labels.join(", ");
}

export const assessmentFlowMeta: Meta = {
  title: "How a self-assessment is checked",
  description:
    "Every answer is either no review needed or flagged. When no answer is flagged the checkpoint passes. When some are flagged they go to the named reviewers, and each review ends in a decision.",
};

/** Safe versus flagged answers; reviewer names come from the process when known. */
export function AssessmentFlow({ context }: FigureProps) {
  const who = context.method ? reviewerLabels(context.method) : "";
  const reviewers = who ? fit(who, 160) : "the named teams";
  return (
    <Diagram
      height={304}
      title={assessmentFlowMeta.title}
      desc={assessmentFlowMeta.description}
    >
      <Box x={100} y={8} w={200} h={30} lines="Answer every question" />
      <Arrow
        points={[
          [200, 38],
          [200, 58],
        ]}
      />
      <Box
        x={100}
        y={58}
        w={200}
        h={44}
        tone="info"
        lines={["Each answer is checked:", "no review needed, or flagged"]}
      />
      <Arrow
        points={[
          [200, 102],
          [200, 120],
          [93, 120],
          [93, 134],
        ]}
        kind="pass"
      />
      <Arrow
        points={[
          [200, 120],
          [307, 120],
          [307, 134],
        ]}
        kind="return"
      />
      <Box
        x={8}
        y={134}
        w={170}
        h={34}
        tone="success"
        lines="No answer flagged"
      />
      <Arrow
        kind="pass"
        points={[
          [93, 168],
          [93, 184],
        ]}
      />
      <Box
        x={8}
        y={184}
        w={170}
        h={44}
        lines={["Passes, after a notice", "if the process asks"]}
      />
      <Box
        x={222}
        y={134}
        w={170}
        h={34}
        tone="warning"
        lines="Some answers flagged"
      />
      <Arrow
        kind="return"
        points={[
          [307, 168],
          [307, 184],
        ]}
      />
      <Box x={222} y={184} w={170} h={44} lines={["Review by", reviewers]} />
      <Arrow
        points={[
          [307, 228],
          [307, 252],
        ]}
      />
      <Box
        x={8}
        y={252}
        w={384}
        h={44}
        tone="quiet"
        lines={[
          "Each review ends in approve, approve with",
          "conditions, reject or ask for more information",
        ]}
      />
    </Diagram>
  );
}

export function assessmentFlowText({ context }: FigureProps): string {
  const who = context.method ? reviewerLabels(context.method) : "";
  return numbered([
    "The team answers every question",
    "Each answer is either no review needed or flagged",
    "When no answer is flagged, the checkpoint passes, after a notice if the process asks for one",
    `When some answers are flagged, they are reviewed by ${who || "the named teams"}`,
    "Each review ends in approve, approve with conditions, reject or ask for more information",
  ]);
}
