import {
  SectionCard,
  formatDate,
  type SectionProps,
} from "./ProjectCommonSection";
import type { CheckpointAttempt } from "./projectTypes";
import styles from "./ProjectPage.module.css";

function DecisionRow({
  decision,
  conditionTexts,
}: {
  decision: CheckpointAttempt;
  conditionTexts: string[];
}) {
  const title =
    decision.kind === "advance"
      ? "Advanced without a checkpoint"
      : (decision.checkpoint_label ?? decision.checkpoint_key ?? "Checkpoint");
  return (
    <li className={styles.item}>
      <div className={styles.grow}>
        <strong>{title}</strong>
        {decision.outcome_label && <span>: {decision.outcome_label}</span>}{" "}
        {decision.admin_override && (
          <span className={styles.chip}>Administrative record</span>
        )}{" "}
        {decision.supersedes_id && (
          <span className={styles.chip}>Supersedes an earlier record</span>
        )}{" "}
        {decision.superseded_by_id && (
          <span className={styles.chip}>Superseded</span>
        )}
        <div className={styles.note}>
          {formatDate(decision.decision_date)}
          {decision.decided_by_name && ` · ${decision.decided_by_name}`}
          {decision.authority_label && ` · ${decision.authority_label}`}
          {decision.on_behalf && ` · on behalf of ${decision.on_behalf}`}
          {decision.phase_before_label &&
            decision.phase_after_label &&
            decision.phase_before !== decision.phase_after &&
            ` · ${decision.phase_before_label} to ${decision.phase_after_label}`}
        </div>
        {decision.rationale && (
          <p style={{ margin: "4px 0 0" }}>{decision.rationale}</p>
        )}
        {conditionTexts.length > 0 && (
          <ul className={styles.list} aria-label="Conditions">
            {conditionTexts.map((t, i) => (
              <li key={i} className={styles.note}>
                Condition: {t}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

/** Checkpoint decisions and phase advances, newest first. */
export function ProjectDecisionsSection({ detail }: SectionProps) {
  const actionsById = new Map(detail.actions.map((a) => [a.id, a.text]));
  return (
    <SectionCard id="project-decisions" title="Decisions">
      {detail.decisions.length === 0 ? (
        <p className={styles.note}>No decisions recorded yet.</p>
      ) : (
        <ul className={styles.list}>
          {detail.decisions.map((d) => (
            <DecisionRow
              key={d.id}
              decision={d}
              conditionTexts={d.condition_action_ids
                .map((id) => actionsById.get(id))
                .filter((t): t is string => Boolean(t))}
            />
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
