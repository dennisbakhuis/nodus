import { useState } from "react";
import { Link } from "react-router-dom";
import { submitCheckpoint } from "../api/decisions";
import {
  advanceProject,
  getProject,
  recordCheckpointDecision,
  resumeProject,
} from "../api/funnel";
import { Button } from "../shared/Button";
import { workingDaysLeft } from "./assessmentTypes";
import { stateBannerId } from "./CheckpointStateBanner";
import type { AuthorityState } from "./decisionTypes";
import type { MethodDefinition } from "./methodTypes";
import { assessPath, reviewPath } from "./paths";
import {
  blockersOf,
  endedText,
  holdText,
  joinNames,
  readyText,
  stepsText,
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
import { ProjectDecideDialog } from "./ProjectDecideDialog";
import { ProjectReasonDialog } from "./ProjectReasonDialog";
import { ProjectSubmitDialog } from "./ProjectSubmitDialog";
import {
  pluralise,
  type CheckpointBrief,
  type CheckpointView,
  type CurrentStepView,
  type ProjectDetail,
} from "./projectTypes";
import styles from "./NextStepCard.module.css";

export type NextStepAction =
  | { kind: "steps"; label: string }
  | { kind: "checkpoint"; label: string; checkpoint: CheckpointView }
  | { kind: "assess"; label: string; checkpoint: CheckpointView }
  | { kind: "record"; label: string; checkpoint: CheckpointView }
  | { kind: "submit"; label: string; checkpoint: CheckpointView }
  | { kind: "decide"; label: string; checkpoint: CheckpointView }
  | { kind: "review"; label: string; attemptId: string }
  | { kind: "reply"; label: string; checkpoint: CheckpointView }
  | { kind: "advance"; label: string }
  | { kind: "resume"; label: string };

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
  };
}

function openStep(checkpoint: CheckpointView, now: Date): NextStep {
  const attempt = checkpoint.open_attempt!;
  const reviewing =
    attempt.review_mode === "window" || attempt.review_mode === "decide";
  const submitted = attempt.submitted_at
    ? `Submitted ${formatDate(attempt.submitted_at)}${
        attempt.submitted_by_name ? ` by ${attempt.submitted_by_name}` : ""
      }`
    : null;
  const moreInfo = attempt.authorities.filter((a) => a.status === "more_info");
  if (moreInfo.length > 0) {
    const asked = `${joinNames(moreInfo.map(partyName))} asked for more information about ${checkpoint.label}.`;
    const canReply = checkpoint.can_reply ?? attempt.can_reply ?? false;
    return canReply
      ? step("warning", asked, [submitted], {
          kind: "reply",
          label: "Answer the question",
          checkpoint,
        })
      : step("warning", asked, [
          submitted,
          "Waiting for the project team to answer.",
        ]);
  }
  const canReview = attempt.can_review ?? checkpoint.can_decide;
  if (reviewing && canReview) {
    return step(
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
    );
  }
  if (!reviewing && checkpoint.can_decide) {
    return step(
      "action",
      `${checkpoint.label} is waiting for your decision.`,
      [submitted],
      { kind: "decide", label: "Decide now", checkpoint },
    );
  }
  const pending = attempt.authorities
    .filter((a) => a.status === "pending")
    .map(partyName);
  const awaited = attempt.awaiting?.length ? attempt.awaiting : pending;
  const who = awaited.length > 0 ? awaited : deciderNames(checkpoint);
  if (attempt.review_mode === "window") {
    const due = checkpoint.due_at ?? attempt.due_at ?? null;
    const paused = checkpoint.paused ?? attempt.paused ?? false;
    const clock = paused
      ? "The objection window is paused until the questions are answered."
      : due
        ? windowText(workingDaysLeft(due, now))
        : null;
    return step("waiting", waitingText(checkpoint.label, "window", who, due), [
      submitted,
      clock,
    ]);
  }
  return step("waiting", waitingText(checkpoint.label, "decide", who), [
    submitted,
    attempt.target_date
      ? `Target date ${formatDate(attempt.target_date)}`
      : null,
  ]);
}

function readyStep(
  detail: ProjectDetail,
  checkpoint: CheckpointView,
): NextStep {
  const p = detail.permissions;
  const brief = briefOf(checkpoint);
  const notPassed = checkpoint.state === "not_passed";
  if (hasAssessment(checkpoint)) {
    const assessment = checkpoint.assessment ?? null;
    const canEdit = assessment ? assessment.can_edit : p.can_edit;
    const draft = assessment?.status === "draft";
    if (!canEdit) return step("waiting", readyText(brief, "other"));
    return step(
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
    );
  }
  if (checkpoint.rule === "team_records") {
    return p.can_record_team_checkpoints
      ? step("action", readyText(brief, "team"), [], {
          kind: "record",
          label: "Record the result",
          checkpoint,
        })
      : step("waiting", readyText(brief, "other"));
  }
  if (checkpoint.rule === "authority_decides") {
    return checkpoint.can_submit
      ? step(
          notPassed ? "warning" : "action",
          readyText(brief, "team", notPassed),
          [],
          { kind: "submit", label: "Prepare the submission", checkpoint },
        )
      : step("waiting", readyText(brief, "other"));
  }
  if (isBareWindow(checkpoint) && checkpoint.can_submit) {
    return step(
      notPassed ? "warning" : "action",
      readyText(brief, "team", notPassed),
      [],
      { kind: "submit", label: "Submit for review", checkpoint },
    );
  }
  return p.can_edit
    ? step("action", readyText(brief, "team"), [], {
        kind: "checkpoint",
        label: "Go to the checkpoint",
        checkpoint,
      })
    : step("waiting", readyText(brief, "other"));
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
 *     One sentence, extra lines, and the reader's action when there is one.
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
  if (open) return openStep(open, now);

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

function scrollTo(id: string) {
  const target = document.getElementById(id);
  target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  if (target && !target.hasAttribute("tabindex")) {
    target.setAttribute("tabindex", "-1");
  }
  target?.focus?.({ preventScroll: true });
}

type Props = SectionProps & { definition?: MethodDefinition | null };

type Dialog = "record" | "submit" | "decide" | "resume" | null;

/** The one thing that happens next on this project, and the reader's button for it. */
export function NextStepCard({ detail, apply, definition }: Props) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const next = nextStepFor(detail);
  const action = next.action;
  const id = detail.identifier;
  const close = () => setDialog(null);
  const checkpoint =
    action && "checkpoint" in action ? action.checkpoint : null;

  const button = (() => {
    if (!action) return null;
    switch (action.kind) {
      case "assess":
        return (
          <Link
            className={styles.primaryLink}
            to={assessPath(id, action.checkpoint.key)}
          >
            {action.label}
          </Link>
        );
      case "review":
        return (
          <Link
            className={styles.primaryLink}
            to={reviewPath(id, action.attemptId)}
          >
            {action.label}
          </Link>
        );
      case "steps":
        return (
          <Button onClick={() => scrollTo("project-phase")}>
            {action.label}
          </Button>
        );
      case "checkpoint":
        return (
          <Button
            onClick={() => scrollTo(`checkpoint-${action.checkpoint.key}`)}
          >
            {action.label}
          </Button>
        );
      case "reply":
        return (
          <Button
            onClick={() => scrollTo(stateBannerId(action.checkpoint.key))}
          >
            {action.label}
          </Button>
        );
      case "advance":
        return (
          <Button
            disabled={busy}
            onClick={() => void run(() => apply(advanceProject(id)))}
          >
            {action.label}
          </Button>
        );
      case "record":
      case "submit":
      case "decide":
      case "resume":
        return (
          <Button onClick={() => setDialog(action.kind)}>{action.label}</Button>
        );
    }
  })();

  return (
    <section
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
        <NextDecisionDate detail={detail} apply={apply} />
        {notice && (
          <p role="alert" className={styles.meta}>
            {notice}
          </p>
        )}
        <ErrorNote message={error} />
      </div>
      <div className={styles.side}>
        {button}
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
      {dialog === "decide" && checkpoint && (
        <ProjectDecideDialog
          open
          detail={detail}
          checkpoint={checkpoint}
          definition={definition}
          onSubmit={(body) =>
            apply(recordCheckpointDecision(id, checkpoint.key, body))
          }
          onConflict={(message) => {
            setNotice(message);
            close();
            void apply(getProject(id)).catch(() => undefined);
          }}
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
