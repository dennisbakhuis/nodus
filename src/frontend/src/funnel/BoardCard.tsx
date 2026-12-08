import { Link } from "react-router-dom";
import { Icon } from "../shared/Icon";
import { CheckpointGlyph } from "./CheckpointGlyph";
import { formatDate } from "./ProjectCommonSection";
import { ProjectStatusChip } from "./ProjectStatusChip";
import styles from "./Board.module.css";
import { nextStep } from "./projectNextStep";
import type { ProjectListItem } from "./projectTypes";
import { projectPath } from "./paths";

function pathText(key: string): string {
  const text = key.replace(/[_-]+/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A project card in a board column, with one status line and a button naming the checkpoint. */
export function BoardCard({ item }: { item: ProjectListItem }) {
  const step = nextStep(item);
  const recordLabel = step.checkpointLabel
    ? `Record: ${step.checkpointLabel}`
    : "Record result";
  return (
    <article className={styles.card} data-identifier={item.identifier}>
      <span className={styles.cardId}>{item.identifier}</span>
      <Link to={projectPath(item.identifier)} className={styles.cardTitle}>
        {item.title}
      </Link>
      <p className={`${styles.statusLine} ${styles[step.kind]}`}>
        {step.kind === "hold" ? (
          <Icon name="pause" size={14} />
        ) : (
          <CheckpointGlyph
            rule={
              step.kind === "waiting"
                ? "authority_decides"
                : (step.rule ?? "team_records")
            }
            size={14}
          />
        )}
        <span>
          {step.text}
          {step.clock ? ` ${step.clock}` : ""}
        </span>
      </p>
      {item.next_decision_date && (
        <p className={styles.decisionLine}>
          Decision expected {formatDate(item.next_decision_date)}
        </p>
      )}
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
        {item.is_stale && (
          <span className={styles.chipWarn}>Not checked recently</span>
        )}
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
            pathname: projectPath(item.identifier),
            hash: "#phase",
          }}
          className={styles.recordButton}
          aria-label={`${recordLabel} for ${item.identifier}`}
        >
          {recordLabel}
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
      <span className={styles.compactMain}>
        <span>
          <span className={styles.cardId}>{item.identifier}</span>{" "}
          <Link to={projectPath(item.identifier)} className={styles.cardTitle}>
            {item.title}
          </Link>
        </span>
        <ProjectStatusChip status={item.status} />
      </span>
      {reason && <span className={styles.compactReason}>{reason}</span>}
    </div>
  );
}
