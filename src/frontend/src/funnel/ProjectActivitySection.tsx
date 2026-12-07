import { useState } from "react";
import { Button } from "../shared/Button";
import {
  ErrorNote,
  SectionCard,
  formatDate,
  useAction,
} from "./ProjectCommonSection";
import type { ProjectEvent } from "./projectTypes";
import { listProjectEvents } from "../api/funnel";
import { TimelineStep } from "./ProjectDecisionsSection";
import styles from "./ProjectPage.module.css";
import lower from "./ProjectLower.module.css";

const PAGE_SIZE = 25;

/** Paged activity log shown as a timeline, fetched the first time the section is opened. */
export function ProjectActivitySection({ identifier }: { identifier: string }) {
  const [events, setEvents] = useState<ProjectEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const { busy, error, run } = useAction();

  async function load(offset: number) {
    await run(async () => {
      const page = await listProjectEvents(identifier, {
        limit: PAGE_SIZE,
        offset,
      });
      setEvents((prev) =>
        offset === 0 ? page.items : [...prev, ...page.items],
      );
      setTotal(page.total);
      setLoaded(true);
    });
  }

  return (
    <SectionCard id="project-activity" title="Activity">
      <details
        onToggle={(e) => {
          if (
            (e.currentTarget as HTMLDetailsElement).open &&
            !loaded &&
            !busy
          ) {
            void load(0);
          }
        }}
      >
        <summary>Show activity</summary>
        {busy && !loaded && <p className={styles.note}>Loading activity…</p>}
        <ErrorNote message={error} />
        {loaded && events.length === 0 && (
          <p className={styles.note}>No activity yet.</p>
        )}
        <ol className={lower.timeline} aria-label="Activity">
          {events.map((ev) => (
            <TimelineStep
              key={ev.id}
              date={formatDate(ev.at)}
              tone={ev.kind.includes("phase") ? "info" : "neutral"}
              icon={ev.kind.includes("phase") ? "→" : "·"}
            >
              <span>{ev.summary}</span>
              <p className={lower.muted}>{ev.actor_name ?? "System"}</p>
            </TimelineStep>
          ))}
        </ol>
        {events.length < total && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => void load(events.length)}
          >
            Show more
          </Button>
        )}
      </details>
    </SectionCard>
  );
}
