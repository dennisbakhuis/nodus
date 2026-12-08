import { workingDaysLeft } from "./assessmentTypes";
import { formatDate } from "./ProjectCommonSection";
import styles from "./ObjectionClock.module.css";

type Props = {
  startAt?: string | null;
  dueAt: string | null | undefined;
  remainingDays?: number | null;
  paused?: boolean;
  audience?: "submitter" | "reviewer";
  now?: Date;
};

const SOON_DAYS = 2;
const MAX_SEGMENTS = 30;

function startOfDay(value: string): Date {
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function Timeline({
  startAt,
  dueAt,
  remaining,
}: {
  startAt: string;
  dueAt: string;
  remaining: number;
}) {
  const span = workingDaysLeft(dueAt, startOfDay(startAt));
  const total = Math.min(Math.max(span, remaining, 0), MAX_SEGMENTS);
  if (total < 1) return null;
  const left = Math.min(Math.max(remaining, 0), total);
  const elapsed = total - left;
  return (
    <span
      className={styles.timeline}
      role="img"
      aria-label={`${elapsed} of ${total} working days of the objection window have passed`}
    >
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={`${styles.segment} ${index < elapsed ? styles.segmentElapsed : ""}`}
        />
      ))}
    </span>
  );
}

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

/** Days left in an objection window, in working days, or why the clock stands still. */
export function ObjectionClock({
  startAt = null,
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
        <span className={`nd-status ${styles.badge}`} data-tone="neutral">
          {audience === "submitter"
            ? "Paused: waiting for your answer"
            : "Paused: waiting for the team's answer"}
          {days}
        </span>
        {startAt && dueAt && remainingDays !== null && (
          <Timeline startAt={startAt} dueAt={dueAt} remaining={remainingDays} />
        )}
      </span>
    );
  }
  const days = workingDaysLeft(dueAt as string, now ?? new Date());
  const tone = days < 0 ? "danger" : days <= SOON_DAYS ? "warning" : "info";
  return (
    <span className={styles.clock} role="timer" aria-label="Objection clock">
      <span className={`nd-status ${styles.badge}`} data-tone={tone}>
        {daysLeftText(days)}
      </span>
      <span className={styles.date}>until {formatDate(dueAt)}</span>
      {startAt && (
        <Timeline startAt={startAt} dueAt={dueAt as string} remaining={days} />
      )}
    </span>
  );
}
