import { Button } from "../shared/Button";
import { ErrorNote, SectionCard, formatDate } from "./ProjectCommonSection";
import { isFolded, type ProjectEvents } from "./useProjectEvents";
import type { CheckpointAttempt } from "./projectTypes";
import { TimelineStep } from "./ProjectDecisionsSection";
import styles from "./ProjectPage.module.css";
import lower from "./ProjectLower.module.css";

type Props = { activity: ProjectEvents; decisions: CheckpointAttempt[] };

/** Everything else that happened on the project, collapsed; changes of phase and status sit in the decisions timeline. */
export function ProjectActivitySection({ activity, decisions }: Props) {
  const { events, total, busy, error, more } = activity;
  const rest = events.filter((e) => !isFolded(e, decisions));
  return (
    <SectionCard id="project-activity" title="Activity">
      <details className={styles.disclosure}>
        <summary>All activity</summary>
        {busy && events.length === 0 && (
          <p className={styles.note}>Loading activity…</p>
        )}
        <ErrorNote message={error} />
        {!busy && rest.length === 0 && (
          <p className={styles.note}>No other activity yet.</p>
        )}
        <ol className={lower.timeline} aria-label="Activity">
          {rest.map((ev) => (
            <TimelineStep
              key={ev.id}
              date={formatDate(ev.at)}
              tone="neutral"
              icon="·"
            >
              <span>{ev.summary}</span>
              <p className={lower.muted}>{ev.actor_name ?? "System"}</p>
            </TimelineStep>
          ))}
        </ol>
        {events.length < total && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={more}>
            Show more
          </Button>
        )}
      </details>
    </SectionCard>
  );
}
