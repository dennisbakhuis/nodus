import { Link } from "react-router-dom";
import { Chip, type ChipTone } from "./Chip";
import { formatDate } from "./ProjectCommonSection";
import type { AttemptView } from "./decisionTypes";
import styles from "./Landing.module.css";
import { projectPath } from "./paths";

/**
 * Path to a project page at the checkpoint of an attempt.
 *
 * @param attempt - The attempt whose checkpoint to open.
 */
export function attemptLink(attempt: AttemptView) {
  return {
    pathname: projectPath(attempt.project.identifier),
    hash: `#checkpoint-${attempt.checkpoint_key}`,
  };
}

/**
 * Name of the party an attempt waits for.
 *
 * @param attempt - The attempt to describe.
 */
export function waitingParty(attempt: {
  authorities: { label: string }[];
}): string {
  const names = attempt.authorities.map((a) => a.label);
  return names.length > 0 ? names.join(", ") : "the decision-maker";
}

type Props = {
  attempt: AttemptView;
  showState?: boolean;
  reason?: { label: string; tone: ChipTone };
  verb?: string;
};

/** One open attempt as a row: project, checkpoint, who submitted when, target date, with an optional reason chip and verb button. */
export function AttemptRow({
  attempt,
  showState = false,
  reason,
  verb,
}: Props) {
  const recorded = attempt.authorities.filter((a) => a.status !== "pending");
  return (
    <li className={styles.row}>
      <span className={styles.rowMain}>
        <span className={styles.id}>{attempt.project.identifier}</span>
        <Link to={attemptLink(attempt)} className={styles.link}>
          {attempt.project.title}
        </Link>
      </span>
      {reason && <Chip tone={reason.tone}>{reason.label}</Chip>}
      <span className={styles.rowDetail}>
        <span>{attempt.checkpoint_label}</span>
        <span>
          Submitted {formatDate(attempt.submitted_at)}
          {attempt.submitted_by_name ? ` by ${attempt.submitted_by_name}` : ""}
        </span>
        {attempt.target_date && (
          <span>Target {formatDate(attempt.target_date)}</span>
        )}
        {showState && (
          <span>
            Waiting for {waitingParty(attempt)}
            {recorded.length > 0 &&
              ` (${recorded
                .map((a) => `${a.label}: ${a.outcome_label ?? "recorded"}`)
                .join(", ")})`}
          </span>
        )}
        {attempt.excluded_reason && !attempt.can_decide && (
          <Chip tone="warning" title={attempt.excluded_reason}>
            Excluded: {attempt.excluded_reason}
          </Chip>
        )}
      </span>
      {verb && (
        <Link
          to={attemptLink(attempt)}
          className={styles.verb}
          aria-label={`${verb}: ${attempt.project.identifier} ${attempt.project.title}`}
        >
          {verb}
        </Link>
      )}
    </li>
  );
}
