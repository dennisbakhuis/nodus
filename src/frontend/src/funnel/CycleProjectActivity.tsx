import { useEffect, useState } from "react";
import { getCycleProjectActivity } from "../api/funnelRadar";
import { useFunnelAccess } from "../shared/CapabilityRoute";
import type {
  CycleProjectActivity as Activity,
  ProjectActivityEvent,
} from "./radarTypes";
import styles from "./RadarLinks.module.css";

function describe(event: ProjectActivityEvent): string {
  const who = `${event.project_identifier} ${event.project_title}`;
  switch (event.kind) {
    case "started":
      return `${who} started`;
    case "phase_changed":
      return `${who} moved from ${event.phase_before_label ?? "?"} to ${event.phase_after_label ?? "?"}`;
    case "stopped":
      return `${who} stopped${event.lesson_learned ? `. Lesson: ${event.lesson_learned}` : ""}`;
    case "completed":
      return `${who} completed`;
  }
}

/**
 * Project activity inside a closed cycle's window.
 *
 * Renders nothing without funnel access, when the data cannot be read or
 * when no technology had activity.
 */
export function CycleProjectActivity({ cycleId }: { cycleId: string }) {
  const { canView } = useFunnelAccess();
  const [activity, setActivity] = useState<Activity | null>(null);

  useEffect(() => {
    if (!canView) {
      setActivity(null);
      return;
    }
    let cancelled = false;
    getCycleProjectActivity(cycleId)
      .then((result) => {
        if (!cancelled) setActivity(result);
      })
      .catch(() => {
        if (!cancelled) setActivity(null);
      });
    return () => {
      cancelled = true;
    };
  }, [canView, cycleId]);

  if (!canView || !activity || activity.items.length === 0) return null;

  return (
    <section className={styles.activity} aria-label="Project activity">
      <p className={styles.activityTitle}>Project activity</p>
      <ul className={styles.activityList}>
        {activity.items.map((item) => (
          <li key={item.technology_id}>
            <strong>{item.name}</strong>
            {item.ring ? ` (${item.ring})` : ""}
            <ul>
              {item.activity.map((event, index) => (
                <li key={`${event.project_identifier}-${event.kind}-${index}`}>
                  {describe(event)}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
