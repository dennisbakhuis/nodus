import { Link } from "react-router-dom";
import { ObjectionClock } from "./ObjectionClock";
import { questionCount, workingDaysLeft } from "./assessmentTypes";
import type { AttemptView } from "./decisionTypes";
import { Chip, type ChipTone } from "./Chip";
import { waitingParty } from "./AttemptRow";
import styles from "./Landing.module.css";
import { projectPath, reviewPath } from "./paths";

type Props = {
  items: AttemptView[];
  audience?: "reviewer" | "submitter";
  now?: Date;
  reason?: { label: string; tone: ChipTone };
  verb?: string;
};

const DUE_SOON_DAYS = 2;

/**
 * Sort reviews by due date, those without a due date last, then by submission.
 *
 * @param items - The review attempts to order.
 */
export function sortReviews(items: AttemptView[]): AttemptView[] {
  return [...items].sort((a, b) => {
    if (a.due_at && b.due_at && a.due_at !== b.due_at) {
      return a.due_at.localeCompare(b.due_at);
    }
    if (Boolean(a.due_at) !== Boolean(b.due_at)) return a.due_at ? -1 : 1;
    return (a.submitted_at ?? "").localeCompare(b.submitted_at ?? "");
  });
}

function flaggedForMe(attempt: AttemptView): number {
  const mine = new Set(
    (attempt.review_as ?? attempt.decide_as).map((d) => d.authority_key),
  );
  const flagged = attempt.assessment?.flagged;
  if (flagged && mine.size > 0) {
    return flagged.filter(
      (q) => q.reviewer && mine.has(q.reviewer.authority_key),
    ).length;
  }
  return attempt.flagged_count ?? flagged?.length ?? 0;
}

function dueMark(attempt: AttemptView, now: Date) {
  if (attempt.paused) return null;
  if (!attempt.due_at) return null;
  const days = workingDaysLeft(attempt.due_at, now);
  if (days < 0) return { text: "Overdue", tone: "danger" as const };
  if (days <= DUE_SOON_DAYS)
    return { text: "Due soon", tone: "warning" as const };
  return null;
}

/** Rows of review attempts, as list items for a section: reviews to do, or reviews of my own submissions. */
export function ReviewsList({
  items,
  audience = "reviewer",
  now,
  reason,
  verb,
}: Props) {
  const today = now ?? new Date();
  return (
    <>
      {sortReviews(items).map((attempt) => {
        const mark = dueMark(attempt, today);
        const count = flaggedForMe(attempt);
        const to =
          audience === "reviewer"
            ? reviewPath(attempt.project.identifier, attempt.id)
            : {
                pathname: projectPath(attempt.project.identifier),
                hash: `#checkpoint-${attempt.checkpoint_key}`,
              };
        return (
          <li key={attempt.id} className={styles.row}>
            <span className={styles.rowMain}>
              <span className={styles.id}>{attempt.project.identifier}</span>
              <Link to={to} className={styles.link}>
                {attempt.project.title}
              </Link>
            </span>
            {reason && <Chip tone={reason.tone}>{reason.label}</Chip>}
            <span className={styles.rowDetail}>
              <span>{attempt.checkpoint_label}</span>
              {audience === "reviewer" && count > 0 && (
                <span>{questionCount(count)} for your team</span>
              )}
              {audience === "submitter" && (
                <span>
                  {attempt.authorities.some((a) => a.status === "more_info")
                    ? `More information asked by ${attempt.authorities
                        .filter((a) => a.status === "more_info")
                        .map((a) => a.team?.name ?? a.label)
                        .join(", ")}`
                    : `Waiting for ${
                        attempt.awaiting && attempt.awaiting.length > 0
                          ? attempt.awaiting.join(", ")
                          : waitingParty(attempt)
                      }`}
                </span>
              )}
              {attempt.paused || attempt.due_at ? (
                <ObjectionClock
                  dueAt={attempt.due_at}
                  remainingDays={attempt.remaining_days}
                  paused={attempt.paused}
                  audience={audience}
                  now={today}
                />
              ) : null}
              {mark && <Chip tone={mark.tone}>{mark.text}</Chip>}
            </span>
            {verb && (
              <Link
                to={to}
                className={styles.verb}
                aria-label={`${verb}: ${attempt.project.identifier} ${attempt.project.title}`}
              >
                {verb}
              </Link>
            )}
          </li>
        );
      })}
    </>
  );
}
