import { workingDaysLeft } from "./assessmentTypes";
import { formatDate } from "./ProjectCommonSection";
import styles from "./ObjectionClock.module.css";

type Props = {
  dueAt: string | null | undefined;
  remainingDays?: number | null;
  paused?: boolean;
  audience?: "submitter" | "reviewer";
  now?: Date;
};

const SOON_DAYS = 2;

/**
 * Working-day text for a number of days left.
 *
 * @param days - Working days left; negative when past.
 */
export function daysLeftText(days: number): string {
  if (days < 0) return "Overdue";
  if (days === 0) return "Last day today";
  return days === 1 ? "1 working day left" : `${days} working days left`;
}

/** Days left in an objection period, in working days, or why the clock stands still. */
export function ObjectionClock({
  dueAt,
  remainingDays = null,
  paused = false,
  audience = "submitter",
  now,
}: Props) {
  if (!dueAt && !paused) return null;
  if (paused) {
    const days =
      remainingDays === null
        ? ""
        : ` (${remainingDays} working ${remainingDays === 1 ? "day" : "days"} left)`;
    return (
      <span className={styles.clock} role="timer" aria-label="Objection clock">
        <span className={`${styles.badge} ${styles.paused}`}>
          {audience === "submitter"
            ? "Paused: waiting for your answer"
            : "Paused: waiting for the team's answer"}
          {days}
        </span>
      </span>
    );
  }
  const days = workingDaysLeft(dueAt as string, now ?? new Date());
  const tone = days < 0 ? styles.overdue : days <= SOON_DAYS ? styles.soon : "";
  return (
    <span className={styles.clock} role="timer" aria-label="Objection clock">
      <span className={`${styles.badge} ${tone}`}>{daysLeftText(days)}</span>
      <span className={styles.date}>until {formatDate(dueAt)}</span>
    </span>
  );
}
