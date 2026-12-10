import { useState, type MouseEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { submitCheckpoint } from "../api/decisions";
import {
  advanceProject,
  recordCheckpointDecision,
  resumeProject,
} from "../api/funnel";
import { Button } from "../shared/Button";
import { workingDaysLeft } from "./assessmentTypes";
import {
  AssessmentDetails,
  SubmissionActions,
  decisionBannerText,
  latestResult,
  notPassedReasons,
  stateBannerId,
  useDismissedResult,
} from "./CheckpointStateBanner";
import type { AuthorityState } from "./decisionTypes";
import type { MethodDefinition } from "./methodTypes";
import { assessPath, decidePath, reviewPath } from "./paths";
import {
  blockersOf,
  checkpointElementId,
  daysLeftText,
  deciderText,
  endedText,
  holdText,
  joinNames,
  missingText,
  readinessTarget,
  readyText,
  stepElementId,
  stepsText,
  waitingForText,
  waitingText,
  waitsForText,
  windowText,
} from "./projectNextStep";
import { NextDecisionDate } from "./NextDecisionDate";
import { ProjectCheckpointDialog } from "./ProjectCheckpointDialog";
import {
  ErrorNote,
  formatDate,
  nextPhase,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import { ProjectReasonDialog } from "./ProjectReasonDialog";
import { ProjectSubmitDialog } from "./ProjectSubmitDialog";
import {
  pluralise,
  type CallerRole,
  type CheckpointBrief,
  type CheckpointView,
  type CompletedRecord,
  type CurrentStepView,
  type MeanwhileItem,
  type ProjectDetail,
  type ReadinessItem,
  type WaitingFacts,
} from "./projectTypes";
import styles from "./NextStepCard.module.css";

type ActionBase =
  | { kind: "steps"; label: string }
  | { kind: "checkpoint"; label: string; checkpoint: CheckpointView }
  | { kind: "assess"; label: string; checkpoint: CheckpointView }
  | { kind: "record"; label: string; checkpoint: CheckpointView }
  | { kind: "submit"; label: string; checkpoint: CheckpointView }
  | { kind: "decide"; label: string; checkpoint: CheckpointView }
  | { kind: "behalf"; label: string; checkpoint: CheckpointView }
  | { kind: "review"; label: string; attemptId: string }
  | { kind: "reply"; label: string; checkpoint: CheckpointView }
  | { kind: "advance"; label: string }
  | { kind: "resume"; label: string };

/** The reader's action; `secondary` while the decision still misses items. */
export type NextStepAction = ActionBase & { secondary?: boolean };

export type NextStepTone =
  | "action"
  | "waiting"
  | "warning"
  | "success"
  | "danger";

export type NextStep = {
  tone: NextStepTone;
  text: string;
  meta: string[];
  action: NextStepAction | null;
  /** True when the project is still moving but the reader has nothing to do. */
  idle: boolean;
  /** Items the next decision rests on that are missing, each linking to where it lives. */
  missing: ReadinessItem[];
  /** The checkpoint whose open submission the card tells about. */
  open: CheckpointView | null;
};

export const IDLE_TEXT = "Nothing for you to do right now";

/**
 * Name a reviewing party: the authority, with the people who hold a role.
 *
 * @param authority - The authority state from an attempt or checkpoint.
 */
export function partyName(authority: AuthorityState): string {
  if (authority.kind === "role" && authority.role_holders.length > 0) {
    return `${authority.label} (${joinNames(authority.role_holders.map((h) => h.name))})`;
  }
  return authority.label;
}

function deciderNames(checkpoint: CheckpointView): string[] {
  return checkpoint.deciders.length > 0
    ? checkpoint.deciders.map(partyName)
    : checkpoint.authorities.map((a) => a.label);
}

function briefOf(checkpoint: CheckpointView): CheckpointBrief {
  return {
    key: checkpoint.key,
    label: checkpoint.label,
    rule: checkpoint.rule,
    deciders: deciderNames(checkpoint),
    has_assessment: hasAssessment(checkpoint),
  };
}

function stepsBefore(
  detail: ProjectDetail,
  checkpoint: CheckpointView | null,
): CurrentStepView[] {
  const steps = detail.current_phase.steps;
  const position = checkpoint?.position;
  if (!position || position === "phase_end") return steps;
  const end = steps.findIndex((s) => s.key === position.after_step);
  return end === -1 ? steps : steps.slice(0, end + 1);
}

function hasAssessment(checkpoint: CheckpointView): boolean {
  return checkpoint.form.questionnaires.length > 0;
}

function isBareWindow(checkpoint: CheckpointView): boolean {
  return checkpoint.rule === "objection_window" && !hasAssessment(checkpoint);
}

function step(
  tone: NextStepTone,
  text: string,
  meta: (string | null | undefined | false)[] = [],
  action: NextStepAction | null = null,
  idle = action === null,
): NextStep {
  return {
    tone,
    text,
    meta: meta.filter((m): m is string => Boolean(m)),
    action,
    idle,
    missing: [],
    open: null,
  };
}

/**
 * How the caller takes part in an open submission, from the server's
 * waiting facts or, without them, from the checkpoint's rights.
 *
 * @param checkpoint - The checkpoint with the open submission.
 * @param waiting - The waiting facts of the project, when they are about it.
 */
export function callerRoleOf(
  checkpoint: CheckpointView,
  waiting: WaitingFacts | null,
): CallerRole {
  if (waiting) return waiting.caller_role;
  if (!checkpoint.can_decide) return "none";
  const modes = checkpoint.decide_as.map((d) => d.mode);
  if (modes.length > 0 && modes.every((m) => m === "admin_override")) {
    return "admin";
  }
  if (modes.length > 0 && modes.every((m) => m === "on_behalf")) {
    return "on_behalf";
  }
  return "decider";
}

function openStep(
  detail: ProjectDetail,
  checkpoint: CheckpointView,
  now: Date,
): NextStep {
  const attempt = checkpoint.open_attempt!;
  const facts = detail.next_step.waiting ?? null;
  const waiting = facts?.checkpoint_key === checkpoint.key ? facts : null;
  const reviewing =
    attempt.review_mode === "window" || attempt.review_mode === "decide";
  const submitted = attempt.submitted_at
    ? `Submitted ${formatDate(attempt.submitted_at)}${
        attempt.submitted_by_name ? ` by ${attempt.submitted_by_name}` : ""
      }`
    : null;
  const target = attempt.target_date
    ? `Target date ${formatDate(attempt.target_date)}`
    : null;
  const opened = (next: NextStep): NextStep => ({ ...next, open: checkpoint });
  const moreInfo = attempt.authorities.filter((a) => a.status === "more_info");
  if (moreInfo.length > 0) {
    const asked = `${joinNames(moreInfo.map(partyName))} asked for more information about ${checkpoint.label}.`;
    const canReply = checkpoint.can_reply ?? attempt.can_reply ?? false;
    return opened(
      canReply
        ? step("warning", asked, [submitted], {
            kind: "reply",
            label: "Answer the question",
            checkpoint,
          })
        : step("warning", asked, [
            submitted,
            "Waiting for the project team to answer.",
          ]),
    );
  }
  const canReview = attempt.can_review ?? checkpoint.can_decide;
  if (reviewing && canReview) {
    return opened(
      step(
        "action",
        `${checkpoint.label} is waiting for your review.`,
        [submitted],
        {
          kind: "review",
          label: hasAssessment(checkpoint)
            ? "Review the self-assessment"
            : "Review the submission",
          attemptId: attempt.id,
        },
      ),
    );
  }
  const pending = attempt.authorities
    .filter((a) => a.status === "pending")
    .map(partyName);
  const awaited = waiting?.decider_names.length
    ? waiting.decider_names
    : attempt.awaiting?.length
      ? attempt.awaiting
      : pending;
  const who = awaited.length > 0 ? awaited : deciderNames(checkpoint);
  if (!reviewing) {
    const role = callerRoleOf(checkpoint, waiting);
    const canRecord = waiting?.can_record ?? checkpoint.can_decide;
    if (role === "decider" && canRecord) {
      return opened(
        step(
          "action",
          `${checkpoint.label} is waiting for your decision.`,
          [submitted, target],
          { kind: "decide", label: "Decide now", checkpoint },
        ),
      );
    }
    if ((role === "on_behalf" || role === "admin") && canRecord) {
      return opened(
        step(
          "action",
          waitingForText(checkpoint.label, who),
          [submitted, target],
          { kind: "behalf", label: "Record on their behalf", checkpoint },
        ),
      );
    }
  }
  if (attempt.review_mode === "window") {
    const due = checkpoint.due_at ?? attempt.due_at ?? null;
    const paused = checkpoint.paused ?? attempt.paused ?? false;
    const clock = paused
      ? "The objection window is paused until the questions are answered."
      : due
        ? windowText(workingDaysLeft(due, now))
        : null;
    return opened(
      step("waiting", waitingText(checkpoint.label, "window", who, due), [
        submitted,
        clock,
      ]),
    );
  }
  const days = waiting?.working_days_left ?? null;
  return opened(
    step("waiting", waitingText(checkpoint.label, "decide", who), [
      submitted,
      target,
      days !== null && !waiting?.paused && daysLeftText(days),
    ]),
  );
}

type Gap = { missing: ReadinessItem[]; count: number; total: number };

function gapOf(detail: ProjectDetail, checkpoint: CheckpointView): Gap | null {
  const live = checkpoint.readiness;
  const facts = detail.next_step;
  const readiness = live
    ? live
    : facts.checkpoint?.key === checkpoint.key && facts.ready !== undefined
      ? {
          ready: facts.ready,
          missing_count: facts.missing_count ?? 0,
          item_count: facts.item_count ?? 0,
          missing: facts.missing ?? [],
        }
      : null;
  if (!readiness || readiness.ready || readiness.missing_count === 0) {
    return null;
  }
  return {
    missing: readiness.missing,
    count: readiness.missing_count,
    total: readiness.item_count,
  };
}

function gapText(
  gap: Gap,
  checkpoint: CheckpointView,
  audience: "team" | "other",
): string {
  if (checkpoint.rule === "team_records") {
    const team = audience === "team" ? "your team" : "the project team";
    return missingText(gap.count, gap.total, team);
  }
  const who = deciderNames(checkpoint);
  return missingText(gap.count, gap.total, deciderText(who), who.length > 1);
}

function readyStep(
  detail: ProjectDetail,
  checkpoint: CheckpointView,
): NextStep {
  const p = detail.permissions;
  const brief = briefOf(checkpoint);
  const notPassed = checkpoint.state === "not_passed";
  const gap = gapOf(detail, checkpoint);
  const withGap = (
    next: NextStep,
    audience: "team" | "other",
    keepText = false,
  ): NextStep => {
    if (!gap) return next;
    return {
      ...next,
      text: keepText ? next.text : gapText(gap, checkpoint, audience),
      tone: next.tone === "action" ? "warning" : next.tone,
      action: next.action ? { ...next.action, secondary: true } : null,
      missing: gap.missing,
    };
  };
  if (hasAssessment(checkpoint)) {
    const assessment = checkpoint.assessment ?? null;
    const canEdit = assessment ? assessment.can_edit : p.can_edit;
    const draft = assessment?.status === "draft";
    if (!canEdit) {
      return withGap(step("waiting", readyText(brief, "other")), "other");
    }
    return withGap(
      step(
        notPassed ? "warning" : "action",
        readyText(brief, "team", notPassed),
        [
          draft &&
            assessment &&
            `${assessment.answered} of ${pluralise(assessment.total, "question")} answered`,
        ],
        {
          kind: "assess",
          label: notPassed
            ? "Revise and resubmit"
            : draft
              ? "Continue the self-assessment"
              : "Start the self-assessment",
          checkpoint,
        },
      ),
      "team",
      notPassed,
    );
  }
  if (checkpoint.rule === "team_records") {
    return p.can_record_team_checkpoints
      ? withGap(
          step("action", readyText(brief, "team"), [], {
            kind: "record",
            label: "Record the result",
            checkpoint,
          }),
          "team",
        )
      : withGap(step("waiting", readyText(brief, "other")), "other");
  }
  if (checkpoint.rule === "authority_decides") {
    return checkpoint.can_submit
      ? withGap(
          step(
            notPassed ? "warning" : "action",
            readyText(brief, "team", notPassed),
            [],
            { kind: "submit", label: "Prepare the submission", checkpoint },
          ),
          "team",
          notPassed,
        )
      : withGap(step("waiting", readyText(brief, "other")), "other");
  }
  if (isBareWindow(checkpoint) && checkpoint.can_submit) {
    return withGap(
      step(
        notPassed ? "warning" : "action",
        readyText(brief, "team", notPassed),
        [],
        { kind: "submit", label: "Submit for review", checkpoint },
      ),
      "team",
      notPassed,
    );
  }
  return p.can_edit
    ? withGap(
        step("action", readyText(brief, "team"), [], {
          kind: "checkpoint",
          label: "Go to the checkpoint",
          checkpoint,
        }),
        "team",
      )
    : withGap(step("waiting", readyText(brief, "other")), "other");
}

/**
 * The checkpoint the team works towards next.
 *
 * An optional checkpoint is never the next step while a required one is left,
 * and a phase-end checkpoint that waits for a required earlier one gives way
 * to that checkpoint.
 *
 * @param detail - The project detail.
 */
export function upcomingCheckpoint(
  detail: ProjectDetail,
): CheckpointView | null {
  const checkpoints = detail.current_phase.checkpoints;
  let next = detail.next_checkpoint;
  if (next && !next.required) {
    next = checkpoints.find((c) => !c.passed && c.required) ?? next;
  }
  const blocker = next ? blockersOf(next)[0] : undefined;
  if (blocker) {
    next = checkpoints.find((c) => c.key === blocker.key) ?? next;
  }
  return next;
}

/**
 * Work out the one next step of a project for the reader.
 *
 * Parameters
 * ----------
 * detail
 *     The project detail as the API returns it, with the reader's permissions.
 * now
 *     The current time, for the days left in an objection window.
 *
 * Returns
 * -------
 * NextStep
 *     One sentence, extra lines, the missing items, and the reader's action
 *     when there is one.
 */
export function nextStepFor(detail: ProjectDetail, now = new Date()): NextStep {
  const p = detail.permissions;
  if (detail.archived_at) {
    return step(
      "waiting",
      "This project is archived and read-only.",
      [],
      null,
      false,
    );
  }
  if (detail.status === "stopped") {
    return step(
      "danger",
      endedText("stopped", null, detail.stop_reason),
      [detail.lesson_learned && `Lesson learned: ${detail.lesson_learned}`],
      null,
      false,
    );
  }
  if (detail.status === "completed") {
    return step(
      "success",
      endedText("completed", detail.end_state_label),
      [],
      null,
      false,
    );
  }
  if (detail.status === "on_hold") {
    const text = holdText(detail.status_reason);
    return p.can_resume
      ? step(
          "warning",
          text,
          ["Resume it when the points raised are dealt with."],
          {
            kind: "resume",
            label: "Resume the project",
          },
        )
      : step("warning", text, [
          "The project team resumes it when the points raised are dealt with.",
        ]);
  }

  const phase = detail.current_phase;
  const next = upcomingCheckpoint(detail);
  const open =
    (next?.open_attempt ? next : null) ??
    phase.checkpoints.find((c) => c.open_attempt) ??
    null;
  if (open) return openStep(detail, open, now);

  const todo = stepsBefore(detail, next).filter((s) => !s.done);
  const following = nextPhase(detail);
  if (todo.length > 0) {
    const brief = next ? briefOf(next) : null;
    const text = (audience: "team" | "other") =>
      stepsText(todo.length, brief, following?.label ?? null, audience);
    if (p.can_edit) {
      return step("action", text("team"), [], {
        kind: "steps",
        label: "Go to the steps",
      });
    }
    return step("waiting", text("other"));
  }
  if (next && blockersOf(next).length > 0) {
    return step("waiting", `${next.label}: ${waitsForText(blockersOf(next))}.`);
  }
  if (next) return readyStep(detail, next);

  if (!following) {
    return step(
      "waiting",
      "This is the last phase; no checkpoint is left in this process.",
    );
  }
  if (phase.can_advance_without_checkpoint && p.can_advance) {
    return step(
      "action",
      `This phase has no checkpoint. When the work is done, move the project to ${following.label}.`,
      [],
      { kind: "advance", label: `Move to ${following.label}` },
    );
  }
  return step(
    "waiting",
    `This phase has no checkpoint. An editor moves the project to ${following.label} when the work is done.`,
  );
}

/**
 * Scroll an element of the page into view and give it focus.
 *
 * @param id - The element id.
 */
export function scrollTo(id: string) {
  const target = document.getElementById(id);
  target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  if (target && !target.hasAttribute("tabindex")) {
    target.setAttribute("tabindex", "-1");
  }
  target?.focus?.({ preventScroll: true });
}

/**
 * Go to an element of the project page: set the URL hash, so a collapsed item
 * opens, and scroll to it.
 *
 * @returns A function that takes the element id.
 */
export function useJump(): (target: string) => void {
  const navigate = useNavigate();
  return (target: string) => {
    navigate({ hash: `#${target}` }, { replace: true });
    scrollTo(target);
  };
}

/** A link to an element of the project page; see {@link useJump}. */
export function JumpLink({
  target,
  children,
}: {
  target: string;
  children: ReactNode;
}) {
  const go = useJump();
  function jump(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    go(target);
  }
  return (
    <a href={`#${target}`} onClick={jump}>
      {children}
    </a>
  );
}

function MeanwhileLink({
  identifier,
  item,
}: {
  identifier: string;
  item: MeanwhileItem;
}) {
  if (item.kind === "step") {
    return <JumpLink target={stepElementId(item.key)}>{item.label}</JumpLink>;
  }
  if (item.action === "assess") {
    return <Link to={assessPath(identifier, item.key)}>{item.label}</Link>;
  }
  return (
    <JumpLink target={checkpointElementId(item.key)}>{item.label}</JumpLink>
  );
}

function LatestResultLine({ detail }: { detail: ProjectDetail }) {
  const result = latestResult(detail);
  const [dismissed, dismiss] = useDismissedResult(
    detail.identifier,
    result?.decision.id ?? null,
  );
  if (!result) return null;
  if (result.notPassed) {
    const reasons = notPassedReasons(result.decision);
    if (reasons.length === 0) return null;
    return (
      <ul className={styles.lines} aria-label="Why it did not pass">
        {reasons.map((reason, i) => (
          <li key={i}>{reason}</li>
        ))}
      </ul>
    );
  }
  const banner = decisionBannerText(result.decision);
  if (!banner || dismissed) return null;
  return (
    <p className={styles.result} data-variant={banner.variant}>
      <span>{banner.text}</span>
      <Button size="xs" variant="ghost" onClick={dismiss}>
        Dismiss
      </Button>
    </p>
  );
}

type Props = SectionProps & { definition?: MethodDefinition | null };

type Dialog = "record" | "submit" | "resume" | null;

/** The one thing that happens next on this project, and the reader's button for it. */
export function NextStepCard({ detail, apply, definition }: Props) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const { busy, error, run } = useAction();
  const jump = useJump();
  const next = nextStepFor(detail);
  const action = next.action;
  const id = detail.identifier;
  const close = () => setDialog(null);
  const checkpoint =
    action && "checkpoint" in action ? action.checkpoint : null;
  const variant = action?.secondary ? "secondary" : "primary";
  const linkClass = action?.secondary
    ? styles.secondaryLink
    : styles.primaryLink;
  const open = next.open;
  const meanwhile = detail.permissions.can_edit
    ? (detail.next_step.meanwhile ?? [])
    : [];
  const reviewing =
    open?.open_attempt?.review_mode === "window" ||
    open?.open_attempt?.review_mode === "decide";
  const others = detail.current_phase.checkpoints.filter(
    (c) => c.open_attempt && c.key !== open?.key,
  );

  const button = (() => {
    if (!action) return null;
    switch (action.kind) {
      case "assess":
        return (
          <Link
            className={linkClass}
            to={assessPath(id, action.checkpoint.key)}
          >
            {action.label}
          </Link>
        );
      case "review":
        return (
          <Link className={linkClass} to={reviewPath(id, action.attemptId)}>
            {action.label}
          </Link>
        );
      case "decide":
      case "behalf":
        return (
          <Link
            className={linkClass}
            to={decidePath(id, action.checkpoint.key)}
          >
            {action.label}
          </Link>
        );
      case "steps":
        return (
          <Button variant={variant} onClick={() => scrollTo("project-phase")}>
            {action.label}
          </Button>
        );
      case "checkpoint":
        return (
          <Button
            variant={variant}
            onClick={() => jump(checkpointElementId(action.checkpoint.key))}
          >
            {action.label}
          </Button>
        );
      case "reply":
        return (
          <Button
            variant={variant}
            onClick={() => scrollTo(stateBannerId(action.checkpoint.key))}
          >
            {action.label}
          </Button>
        );
      case "advance":
        return (
          <Button
            variant={variant}
            disabled={busy}
            onClick={() => void run(() => apply(advanceProject(id)))}
          >
            {action.label}
          </Button>
        );
      case "record":
      case "submit":
      case "resume":
        return (
          <Button variant={variant} onClick={() => setDialog(action.kind)}>
            {action.label}
          </Button>
        );
    }
  })();

  return (
    <section
      id={open ? stateBannerId(open.key) : undefined}
      tabIndex={open ? -1 : undefined}
      className={styles.card}
      data-tone={next.tone}
      aria-labelledby="project-next-step"
    >
      <div className={styles.body}>
        <h2 id="project-next-step" className={styles.eyebrow}>
          Next step
        </h2>
        <p className={styles.text}>{next.text}</p>
        {next.meta.length > 0 && (
          <p className={styles.meta}>
            {next.meta.map((part) => (
              <span key={part} className={styles.metaPart}>
                {part}
              </span>
            ))}
          </p>
        )}
        {next.missing.length > 0 && (
          <p className={styles.missing}>
            <span>Missing:</span>
            <span className={styles.missingList}>
              {next.missing.map((item) => (
                <JumpLink
                  key={`${item.kind}:${item.key}`}
                  target={readinessTarget(item)}
                >
                  {item.label}
                </JumpLink>
              ))}
            </span>
          </p>
        )}
        {open && reviewing && (
          <div className={styles.review}>
            <AssessmentDetails
              detail={detail}
              apply={apply}
              checkpoint={open}
              compact={false}
              showDeciders={false}
            />
          </div>
        )}
        {!open && <LatestResultLine detail={detail} />}
        {meanwhile.length > 0 && (
          <div className={styles.meanwhile}>
            <h3 className={styles.meanwhileTitle}>Meanwhile</h3>
            <ul className={styles.lines}>
              {meanwhile.map((item) => (
                <li key={`${item.kind}:${item.key}`}>
                  <MeanwhileLink identifier={id} item={item} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {others.map((other) => (
          <OtherOpen
            key={other.key}
            detail={detail}
            apply={apply}
            checkpoint={other}
          />
        ))}
        <NextDecisionDate detail={detail} apply={apply} />
        <ErrorNote message={error} />
      </div>
      <div className={styles.side}>
        {button}
        {open && (
          <SubmissionActions detail={detail} apply={apply} checkpoint={open} />
        )}
        {!button && next.idle && (
          <span className={styles.idle}>{IDLE_TEXT}</span>
        )}
      </div>

      {dialog === "record" && checkpoint && (
        <ProjectCheckpointDialog
          open
          detail={detail}
          checkpoint={checkpoint}
          definition={definition}
          onSubmit={(body) =>
            apply(recordCheckpointDecision(id, checkpoint.key, body))
          }
          onClose={close}
        />
      )}
      {dialog === "submit" && checkpoint && (
        <ProjectSubmitDialog
          open
          detail={detail}
          checkpoint={checkpoint}
          onSubmit={(body) => apply(submitCheckpoint(id, checkpoint.key, body))}
          onClose={close}
        />
      )}
      <ProjectReasonDialog
        open={dialog === "resume"}
        title="Resume project"
        label="Note"
        required={false}
        confirmLabel="Resume"
        onSubmit={(note) => apply(resumeProject(id, note || undefined))}
        onClose={close}
      />
    </section>
  );
}

function OtherOpen({
  detail,
  apply,
  checkpoint,
}: SectionProps & { checkpoint: CheckpointView }) {
  const attempt = checkpoint.open_attempt!;
  return (
    <div
      id={stateBannerId(checkpoint.key)}
      tabIndex={-1}
      className={styles.other}
    >
      <span>
        Also waiting: {checkpoint.label}
        {attempt.submitted_at
          ? `, submitted ${formatDate(attempt.submitted_at)}`
          : ""}
      </span>
      <SubmissionActions
        detail={detail}
        apply={apply}
        checkpoint={checkpoint}
      />
    </div>
  );
}

/**
 * The deliverables of an ended project grouped by phase, in the order given.
 *
 * @param record - The record of the project.
 */
export function documentsByPhase(
  record: CompletedRecord,
): { phase: string; items: CompletedRecord["deliverables"] }[] {
  const groups: { phase: string; items: CompletedRecord["deliverables"] }[] =
    [];
  for (const item of record.deliverables) {
    const last = groups[groups.length - 1];
    if (last && last.phase === item.phase_label) last.items.push(item);
    else groups.push({ phase: item.phase_label, items: [item] });
  }
  return groups;
}

/** The short record of a completed or stopped project, in place of the next step. */
export function ProjectRecord({ detail }: { detail: ProjectDetail }) {
  const record = detail.record;
  if (!record) return null;
  const stopped = record.status === "stopped";
  const groups = documentsByPhase(record);
  return (
    <section
      className={`${styles.card} ${styles.record}`}
      data-tone={stopped ? "danger" : "success"}
      aria-labelledby="project-record"
    >
      <div className={styles.body}>
        <h2 id="project-record" className={styles.eyebrow}>
          {stopped ? "Stopped" : "Completed"}
        </h2>
        <p className={styles.text}>
          {stopped
            ? endedText("stopped", record.end_state_label, detail.stop_reason)
            : endedText("completed", record.end_state_label)}
        </p>
        {detail.summary && <p className={styles.summary}>{detail.summary}</p>}
        {stopped && detail.lesson_learned && (
          <p className={styles.meta}>Lesson learned: {detail.lesson_learned}</p>
        )}
        {record.decisions.length > 0 && (
          <div className={styles.recordPart}>
            <h3 className={styles.meanwhileTitle}>Decisions</h3>
            <ol className={styles.lines} aria-label="Decisions">
              {record.decisions.map((d) => (
                <li key={d.id}>
                  <span className={styles.date}>
                    {formatDate(d.decision_date)}
                  </span>{" "}
                  {d.checkpoint_label ??
                    (d.kind === "advance" ? "Moved on" : "Decision")}
                  {d.outcome_label ? `: ${d.outcome_label}` : ""}
                  {d.authority_label || d.on_behalf
                    ? ` (${d.authority_label ?? d.on_behalf})`
                    : ""}
                </li>
              ))}
            </ol>
          </div>
        )}
        {groups.length > 0 && (
          <div className={styles.recordPart}>
            <h3 className={styles.meanwhileTitle}>Documents</h3>
            {groups.map((group) => (
              <div key={group.phase}>
                <h4 className={styles.phaseTitle}>{group.phase}</h4>
                <ul className={styles.lines} aria-label={group.phase}>
                  {group.items.map((item) => (
                    <li key={`${item.step_key}:${item.key}`}>
                      {/^https?:\/\//.test(item.value) ? (
                        <a href={item.value} target="_blank" rel="noreferrer">
                          {item.label}
                        </a>
                      ) : (
                        <>
                          {item.label}: {item.value}
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
