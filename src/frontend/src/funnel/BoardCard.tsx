import { Link } from "react-router-dom";
import styles from "./Board.module.css";
import type { ProjectListItem } from "./projectTypes";

function pathText(key: string): string {
  const text = key.replace(/[_-]+/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A project card in a board column. */
export function BoardCard({ item }: { item: ProjectListItem }) {
  return (
    <article className={styles.card} data-identifier={item.identifier}>
      <span className={styles.cardId}>{item.identifier}</span>
      <Link to={`/funnel/${item.identifier}`} className={styles.cardTitle}>
        {item.title}
      </Link>
      <div className={styles.cardMeta}>
        <span>{item.business_owner?.name ?? "No business owner"}</span>
        {item.track_label && (
          <span className={styles.chip}>{item.track_label}</span>
        )}
        {item.status === "planned" && (
          <span className={styles.chip}>Planned</span>
        )}
        {Object.values(item.paths ?? {}).map((path) => (
          <span key={path} className={styles.chip}>
            {pathText(path)}
          </span>
        ))}
        {item.open_attempt && (
          <span className={styles.chipWarn}>
            Waiting for decision: {item.open_attempt.checkpoint_label}
          </span>
        )}
        {item.is_stale && <span className={styles.chipWarn}>Needs review</span>}
        {item.open_action_count > 0 && (
          <span>
            {item.open_action_count === 1
              ? "1 open action"
              : `${item.open_action_count} open actions`}
          </span>
        )}
      </div>
      {item.can_record && (
        <Link
          to={{
            pathname: `/funnel/${item.identifier}`,
            hash: "#phase",
          }}
          className={styles.recordButton}
          aria-label={`Record result for ${item.identifier}`}
        >
          Record result
        </Link>
      )}
    </article>
  );
}

/** A compact row for held, stopped and completed projects. */
export function BoardCompactRow({ item }: { item: ProjectListItem }) {
  const reason = item.status_reason ?? item.end_state_label;
  return (
    <div className={styles.compactRow}>
      <span>
        <span className={styles.cardId}>{item.identifier}</span>{" "}
        <Link to={`/funnel/${item.identifier}`} className={styles.cardTitle}>
          {item.title}
        </Link>
      </span>
      {reason && <span className={styles.compactReason}>{reason}</span>}
    </div>
  );
}
