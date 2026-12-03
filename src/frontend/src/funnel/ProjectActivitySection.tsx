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
import styles from "./ProjectPage.module.css";

const PAGE_SIZE = 25;

/** Paged activity log, fetched the first time the section is opened. */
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
        <ul className={styles.list} aria-label="Activity">
          {events.map((ev) => (
            <li key={ev.id} className={styles.item}>
              <div className={styles.grow}>{ev.summary}</div>
              <span className={styles.note}>
                {ev.actor_name ?? "System"} · {formatDate(ev.at)}
              </span>
            </li>
          ))}
        </ul>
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
