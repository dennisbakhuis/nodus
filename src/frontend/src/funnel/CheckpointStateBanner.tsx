import { useState } from "react";
import { readPreference, writePreference } from "../shared/prefsStore";
import { Link } from "react-router-dom";
import { continueAtRisk, replyToMoreInfo } from "../api/assessments";
import { withdrawSubmission } from "../api/decisions";
import { Button } from "../shared/Button";
import { StatusBanner } from "../shared/StatusBanner";
import { Textarea } from "../shared/Textarea";
import { CopyAsEmailButton } from "./CopyAsEmailButton";
import { DeciderList } from "./DeciderList";
import { ObjectionClock } from "./ObjectionClock";
import { ProjectReasonDialog } from "./ProjectReasonDialog";
import {
  ErrorNote,
  formatDate,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import { authorityNames, type AuthorityState } from "./decisionTypes";
import type { CheckpointAttempt, CheckpointView } from "./projectTypes";
import assessmentStyles from "./Assessment.module.css";
import styles from "./CheckpointStateBanner.module.css";
import { assessPath } from "./paths";

const REVIEW_STATUS_TEXT: Record<AuthorityState["status"], string> = {
  pending: "Waiting",
  passed: "Approved",
  not_passed: "Not passed",
  more_info: "More information asked",
};

const REVIEW_STATUS_CLASS: Partial<Record<AuthorityState["status"], string>> = {
  passed: assessmentStyles.chipPassed,
  not_passed: assessmentStyles.chipNotPassed,
  more_info: assessmentStyles.chipMoreInfo,
};

function reviewerLabel(authority: AuthorityState): string {
  return authority.team?.name ?? authority.label;
}

/**
 * Per-team review status as small chips.
 *
 * @param authorities - The reviewing authorities of an attempt.
 */
export function ReviewStatusChips({
  authorities,
}: {
  authorities: AuthorityState[];
}) {
  if (authorities.length === 0) return null;
  return (
    <ul className={assessmentStyles.chips} aria-label="Review status">
      {authorities.map((a) => (
        <li
          key={a.key}
          className={`${assessmentStyles.chip} ${REVIEW_STATUS_CLASS[a.status] ?? ""}`}
        >
          {reviewerLabel(a)}: {REVIEW_STATUS_TEXT[a.status]}
        </li>
      ))}
    </ul>
  );
}

/** Element id of the open-submission banner of a checkpoint. */
export function stateBannerId(checkpointKey: string): string {
  return `checkpoint-state-${checkpointKey}`;
}

function assessmentPath(identifier: string, key: string): string {
  return assessPath(identifier, key);
}

type OpenProps = SectionProps & {
  checkpoint: CheckpointView;
  compact?: boolean;
};

/**
 * The message for the result of a decision, with the way forward for the submitter.
 *
 * @param decision - The latest decision of the project.
 * @returns The banner variant and text, or null when there is nothing to say.
 */
export function decisionBannerText(
  decision: CheckpointAttempt,
): { variant: "success" | "warning" | "error" | "info"; text: string } | null {
  const label = decision.checkpoint_label ?? "Checkpoint";
  const passes =
    decision.effect === "advance" || decision.effect === "complete";
  if (passes && decision.decided_by_name?.startsWith("Automatic:")) {
    return {
      variant: "success",
      text: `Passed automatically: no answer needed review (${label}).`,
    };
  }
  if (passes && decision.decided_by_name?.startsWith("Passed: no objection")) {
    return {
      variant: "success",
      text: `${label}: ${decision.decided_by_name}.`,
    };
  }
  const outcome = decision.outcome_label ?? "recorded";
  const by = decision.authority_label ? ` by ${decision.authority_label}` : "";
  const on = ` on ${formatDate(decision.decision_date)}`;
  switch (decision.effect) {
    case "advance":
    case "complete":
      return {
        variant: "success",
        text: `${label} passed${by}${on}: ${outcome}.${
          decision.phase_after_label &&
          decision.phase_after !== decision.phase_before
            ? ` The project moved to ${decision.phase_after_label}.`
            : ""
        }`,
      };
    case "hold":
      return {
        variant: "warning",
        text: `${label}: ${outcome}${by}${on}. The project is on hold. Resume it when the points raised are dealt with, then submit again.`,
      };
    case "return":
      return {
        variant: "warning",
        text: `${label}: ${outcome}${by}${on}. Back in ${decision.phase_after_label ?? "an earlier phase"}; revise and submit again.`,
      };
    case "stop":
      return {
        variant: "error",
        text: `${label}: ${outcome}${by}${on}. The project was stopped.`,
      };
    case "stay":
      return {
        variant: "info",
        text: `${label}: ${outcome}${by}${on}. The project stays in this phase; address the points and submit again.`,
      };
    default:
      return null;
  }
}

/** The review state of an open self-assessment or objection window: clock, chips, questions, reply and continuing at own risk. */
export function AssessmentDetails({
  detail,
  apply,
  checkpoint,
  compact,
  showDeciders = !compact,
}: SectionProps & {
  checkpoint: CheckpointView;
  compact: boolean;
  showDeciders?: boolean;
}) {
  const attempt = checkpoint.open_attempt;
  const [reply, setReply] = useState("");
  const [atRisk, setAtRisk] = useState(false);
  const { busy, error, run } = useAction();
  if (!attempt) return null;
  const moreInfo = attempt.authorities.filter((a) => a.status === "more_info");
  const risk = checkpoint.continuing_at_risk ?? attempt.continuing_at_risk;
  const key = checkpoint.key;
  return (
    <>
      <ObjectionClock
        dueAt={checkpoint.due_at ?? attempt.due_at}
        remainingDays={attempt.remaining_days}
        paused={checkpoint.paused ?? attempt.paused}
        audience="submitter"
      />
      <ReviewStatusChips authorities={attempt.authorities} />
      {moreInfo.map((a) => (
        <p key={a.key} className={styles.detail}>
          {reviewerLabel(a)} asks: {a.rationale}
        </p>
      ))}
      {risk && (
        <p className={styles.detail}>
          Continuing at own risk since {formatDate(risk.at)}
          {risk.by_name ? ` (${risk.by_name})` : ""}: {risk.reason}
        </p>
      )}
      {showDeciders && !moreInfo.length && checkpoint.deciders.length > 0 && (
        <DeciderList authorities={checkpoint.deciders} showStatus />
      )}
      {!compact && moreInfo.length > 0 && checkpoint.can_reply && (
        <form
          className={styles.actions}
          style={{ flexDirection: "column", alignItems: "stretch" }}
          aria-label="Reply to the reviewers"
          onSubmit={(event) => {
            event.preventDefault();
            if (!reply.trim()) return;
            void run(async () => {
              await apply(
                replyToMoreInfo(detail.identifier, key, { text: reply.trim() }),
              );
              setReply("");
            });
          }}
        >
          <Textarea
            label="Your reply"
            rows={3}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
          />
          <ErrorNote message={error} />
          <div className={styles.actions}>
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              disabled={busy || !reply.trim()}
            >
              Send reply
            </Button>
            <Link to={assessmentPath(detail.identifier, key)}>
              Revise your answers
            </Link>
          </div>
        </form>
      )}
      {!compact && checkpoint.can_continue_at_risk && !risk && (
        <div className={styles.actions}>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setAtRisk(true)}
          >
            Continue at own risk
          </Button>
        </div>
      )}
      {atRisk && (
        <ProjectReasonDialog
          open
          title="Continue at own risk"
          label="Reason"
          confirmLabel="Continue at own risk"
          description="You carry on while the review is open. Nothing else changes, but your choice and your reason are recorded and the reviewers can see them."
          onSubmit={(reason) =>
            apply(continueAtRisk(detail.identifier, key, reason))
          }
          onClose={() => setAtRisk(false)}
        />
      )}
    </>
  );
}

function assessmentTitle(attempt: NonNullable<CheckpointView["open_attempt"]>) {
  const moreInfo = attempt.authorities.filter((a) => a.status === "more_info");
  if (moreInfo.length > 0) {
    return `More information asked by ${moreInfo.map(reviewerLabel).join(", ")}`;
  }
  if (attempt.review_mode === "window") {
    const names = attempt.authorities.map(reviewerLabel).join(", ");
    return `Sent to ${names}; passes on ${formatDate(attempt.due_at)} unless they object`;
  }
  const waiting = attempt.authorities
    .filter((a) => a.status === "pending")
    .map(reviewerLabel);
  const names = attempt.awaiting?.length ? attempt.awaiting : waiting;
  return `Awaiting review by ${names.join(", ")}`;
}

/**
 * Withdraw and Copy as e-mail for an open submission, as secondary buttons.
 * Renders nothing for someone who may do neither.
 */
export function SubmissionActions({
  detail,
  apply,
  checkpoint,
}: SectionProps & { checkpoint: CheckpointView }) {
  const [withdrawing, setWithdrawing] = useState(false);
  const attempt = checkpoint.open_attempt;
  if (!attempt) return null;
  if (!checkpoint.can_withdraw && !detail.permissions.can_edit) return null;
  return (
    <>
      {checkpoint.can_withdraw && (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => setWithdrawing(true)}
        >
          Withdraw
        </Button>
      )}
      <CopyAsEmailButton attemptId={attempt.id} />
      {withdrawing && (
        <ProjectReasonDialog
          open
          title={`Withdraw submission: ${checkpoint.label}`}
          label="Reason"
          confirmLabel="Withdraw submission"
          description="The submission closes without a decision. You can submit again later."
          onSubmit={(reason) =>
            apply(withdrawSubmission(detail.identifier, checkpoint.key, reason))
          }
          onClose={() => setWithdrawing(false)}
        />
      )}
    </>
  );
}

/** The state of one submitted checkpoint, with withdraw and copy as e-mail. */
export function CheckpointStateBanner({
  detail,
  apply,
  checkpoint,
  compact = false,
}: OpenProps) {
  const attempt = checkpoint.open_attempt;
  if (!attempt) return null;
  const reviewing =
    attempt.review_mode === "window" || attempt.review_mode === "decide";
  const recorded = reviewing
    ? []
    : attempt.authorities.filter((a) => a.status !== "pending");
  const canShare = checkpoint.can_withdraw || detail.permissions.can_edit;

  return (
    <div
      id={compact ? undefined : stateBannerId(checkpoint.key)}
      tabIndex={compact ? undefined : -1}
      className={`${styles.banner} ${compact ? styles.compact : ""}`}
      role="status"
      aria-label={`${checkpoint.label} state`}
    >
      <span className={styles.title}>
        {reviewing ? (
          assessmentTitle(attempt)
        ) : (
          <>
            Submitted for decision to {authorityNames(attempt)} on{" "}
            {formatDate(attempt.submitted_at)}
            {attempt.submitted_by_name
              ? ` by ${attempt.submitted_by_name}`
              : ""}
          </>
        )}
      </span>
      {!compact && <p className={styles.detail}>{checkpoint.label}</p>}
      {reviewing && (
        <AssessmentDetails
          detail={detail}
          apply={apply}
          checkpoint={checkpoint}
          compact={compact}
        />
      )}
      {attempt.target_date && (
        <p className={styles.detail}>
          Target date {formatDate(attempt.target_date)}
        </p>
      )}
      {recorded.map((a) => (
        <p key={a.key} className={styles.detail}>
          {a.label}: {a.outcome_label ?? "recorded"}
          {a.decided_by_name ? ` by ${a.decided_by_name}` : ""}
        </p>
      ))}
      {canShare && (
        <div className={styles.actions}>
          <SubmissionActions
            detail={detail}
            apply={apply}
            checkpoint={checkpoint}
          />
        </div>
      )}
    </div>
  );
}

function NotPassedBanner({
  detail,
  decision,
}: {
  detail: SectionProps["detail"];
  decision: CheckpointAttempt;
}) {
  const key = decision.checkpoint_key ?? "";
  const reasons = notPassedReasons(decision);
  return (
    <div className={styles.banner} role="status" aria-label="Not passed">
      <span className={styles.title}>
        {decision.checkpoint_label ?? "Checkpoint"}: Not passed
      </span>
      {reasons.map((reason, i) => (
        <p key={i} className={styles.detail}>
          {reason}
        </p>
      ))}
      <div className={styles.actions}>
        <Link to={assessmentPath(detail.identifier, key)}>
          Revise and resubmit
        </Link>
      </div>
    </div>
  );
}

/**
 * The latest decision worth telling on the project page, when nothing is open.
 *
 * @param detail - The project detail.
 * @returns The decision and whether it is a self-assessment that did not pass, or null.
 */
export function latestResult(
  detail: SectionProps["detail"],
): { decision: CheckpointAttempt; notPassed: boolean } | null {
  const latest = detail.decisions[0];
  if (
    !latest ||
    latest.kind !== "checkpoint" ||
    !latest.submitted_at ||
    latest.superseded_by_id
  ) {
    return null;
  }
  const hasAssessment = detail.current_phase.checkpoints.some(
    (c) => c.key === latest.checkpoint_key && c.form.questionnaires.length > 0,
  );
  const passed = latest.effect === "advance" || latest.effect === "complete";
  return {
    decision: latest,
    notPassed: hasAssessment && !passed && latest.effect !== "stop",
  };
}

/**
 * Why a self-assessment did not pass, one line per reviewer.
 *
 * @param decision - The decision that did not pass.
 */
export function notPassedReasons(decision: CheckpointAttempt): string[] {
  const reasons = decision.reviews
    .filter((r) => r.status === "not_passed" || r.rationale)
    .map(
      (r) => `${r.team?.name ?? r.label}: ${r.rationale ?? "no reason given"}`,
    );
  if (reasons.length === 0 && decision.rationale) return [decision.rationale];
  return reasons;
}

const DISMISSED_KEY = "funnel.dismissedResults";

/**
 * Whether the reader dismissed the result of a decision, and a way to do so.
 *
 * @param identifier - The project identifier.
 * @param decisionId - The decision shown.
 */
export function useDismissedResult(
  identifier: string,
  decisionId: string | null,
): [boolean, () => void] {
  const [dismissed, setDismissed] = useState(() =>
    readPreference<Record<string, string>>(DISMISSED_KEY, {}),
  );
  const dismiss = () => {
    if (!decisionId) return;
    const next = { ...dismissed, [identifier]: decisionId };
    writePreference(DISMISSED_KEY, next);
    setDismissed(next);
  };
  return [decisionId !== null && dismissed[identifier] === decisionId, dismiss];
}

/** All open submissions of the current phase, or the result of the latest decision, which the reader can dismiss. */
export function ProjectStateBanners({ detail, apply }: SectionProps) {
  const open = detail.current_phase.checkpoints.filter((c) => c.open_attempt);
  if (open.length > 0) {
    return (
      <>
        {open.map((checkpoint) => (
          <CheckpointStateBanner
            key={checkpoint.key}
            detail={detail}
            apply={apply}
            checkpoint={checkpoint}
          />
        ))}
      </>
    );
  }
  const result = latestResult(detail);
  if (!result) return null;
  if (result.notPassed) {
    return <NotPassedBanner detail={detail} decision={result.decision} />;
  }
  return (
    <DismissibleResult
      identifier={detail.identifier}
      decision={result.decision}
    />
  );
}

function DismissibleResult({
  identifier,
  decision,
}: {
  identifier: string;
  decision: CheckpointAttempt;
}) {
  const [dismissed, dismiss] = useDismissedResult(identifier, decision.id);
  const banner = decisionBannerText(decision);
  if (!banner || dismissed) return null;
  return (
    <StatusBanner
      variant={banner.variant}
      message={banner.text}
      onDismiss={dismiss}
    />
  );
}
