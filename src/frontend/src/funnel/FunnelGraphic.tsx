import type { FunnelSummaryMethod } from "./projectTypes";
import styles from "./Board.module.css";

/**
 * Compact funnel picture: one bar per phase, narrowing with its count, then a stopped tail.
 *
 * Parameters
 * ----------
 * summary
 *     Project totals of the process shown on the board.
 */
export function FunnelGraphic({ summary }: { summary: FunnelSummaryMethod }) {
  const max = Math.max(1, ...summary.phases.map((p) => p.total));
  const stopped = summary.by_status.stopped ?? 0;
  const completed = summary.by_status.completed ?? 0;
  const rows = [
    ...summary.phases.map((phase, index) => ({
      key: phase.key,
      label: `${index + 1}. ${phase.label}`,
      count: phase.total,
      tone: styles.barPhase,
    })),
    {
      key: "__stopped",
      label: "Stopped",
      count: stopped,
      tone: styles.barStopped,
    },
    {
      key: "__completed",
      label: "Completed",
      count: completed,
      tone: styles.barCompleted,
    },
  ].filter((row) => row.count > 0 || !row.key.startsWith("__"));
  return (
    <ol className={styles.funnel} aria-label="Projects per phase">
      {rows.map((row) => (
        <li
          key={row.key}
          className={
            row.count > 0
              ? styles.funnelRow
              : `${styles.funnelRow} ${styles.funnelRowEmpty}`
          }
        >
          <span className={styles.funnelLabel}>{row.label}</span>
          <span className={styles.funnelTrack} aria-hidden="true">
            {row.count > 0 && (
              <span
                className={`${styles.funnelBar} ${row.tone}`}
                style={{ width: `${(row.count / max) * 100}%` }}
              />
            )}
          </span>
          <span className={styles.funnelCount}>{row.count}</span>
        </li>
      ))}
    </ol>
  );
}
