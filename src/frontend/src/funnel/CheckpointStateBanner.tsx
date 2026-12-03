import { useState } from "react";
import { withdrawSubmission } from "../api/decisions";
import { Button } from "../shared/Button";
import { StatusBanner } from "../shared/StatusBanner";
import { CopyAsEmailButton } from "./CopyAsEmailButton";
import { ProjectReasonDialog } from "./ProjectReasonDialog";
import { formatDate, type SectionProps } from "./ProjectCommonSection";
import { authorityNames } from "./decisionTypes";
import type { CheckpointAttempt, CheckpointView } from "./projectTypes";
import styles from "./CheckpointStateBanner.module.css";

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

/** The state of one submitted checkpoint, with withdraw and copy as e-mail. */
export function CheckpointStateBanner({
  detail,
  apply,
  checkpoint,
  compact = false,
}: OpenProps) {
  const [withdrawing, setWithdrawing] = useState(false);
  const attempt = checkpoint.open_attempt;
  if (!attempt) return null;
  const recorded = attempt.authorities.filter((a) => a.status !== "pending");
  const canShare = checkpoint.can_withdraw || detail.permissions.can_edit;

  return (
    <div
      className={`${styles.banner} ${compact ? styles.compact : ""}`}
      role="status"
      aria-label={`${checkpoint.label} state`}
    >
      <span className={styles.title}>
        Submitted for decision to {authorityNames(attempt)} on{" "}
        {formatDate(attempt.submitted_at)}
        {attempt.submitted_by_name ? ` by ${attempt.submitted_by_name}` : ""}
      </span>
      {!compact && <p className={styles.detail}>{checkpoint.label}</p>}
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
        </div>
      )}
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
    </div>
  );
}

/** All open submissions of the current phase, or the result of the latest decision. */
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
  const latest = detail.decisions[0];
  if (
    !latest ||
    latest.kind !== "checkpoint" ||
    !latest.submitted_at ||
    latest.superseded_by_id
  ) {
    return null;
  }
  const banner = decisionBannerText(latest);
  return banner ? (
    <StatusBanner variant={banner.variant} message={banner.text} />
  ) : null;
}
