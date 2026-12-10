import { Icon } from "../shared/Icon";
import { formatDate } from "./ProjectCommonSection";
import type { AttemptBase } from "./decisionTypes";
import type { SnapshotFieldExtras } from "./projectTypes";
import { submissionWording } from "./assessmentTypes";
import styles from "./ProjectPage.module.css";
import phaseStyles from "./ProjectPhase.module.css";

/**
 * Show a field value as text.
 *
 * @param value - Any stored field value.
 */
export function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.map(displayValue).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export type ChecklistStep = {
  key: string;
  label: string;
  done: boolean;
  deliverables: { key: string; label: string; value: string | null }[];
};

/** Steps as a tick or open-circle checklist, with each deliverable under its step. */
export function StepChecklist({
  steps,
  label,
}: {
  steps: ChecklistStep[];
  label: string;
}) {
  return (
    <ul className={phaseStyles.checklist} aria-label={label}>
      {steps.map((step) => (
        <li key={step.key}>
          <Icon
            name={step.done ? "check" : "circle"}
            size={14}
            className={step.done ? phaseStyles.tick : phaseStyles.open}
            style={{ alignSelf: "flex-start", marginTop: 3 }}
          />
          <span>
            <span className={phaseStyles.srOnly}>
              {step.done ? "Done: " : "Not done: "}
            </span>
            {step.label}
            {step.deliverables.map((d) => (
              <span
                key={d.key}
                className={styles.note}
                style={{ display: "block" }}
              >
                {d.label}:{" "}
                {d.value ? <Linkish value={d.value} /> : "not provided"}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Linkish({ value }: { value: string }) {
  return /^https?:\/\//.test(value) ? (
    <a href={value} target="_blank" rel="noreferrer">
      {value}
    </a>
  ) : (
    <>{value}</>
  );
}

/**
 * The ask, recommendation and the evidence frozen at submission, read-only.
 * Frozen fields show their display text (option labels) when the server sent one.
 */
export function AttemptEvidence({ attempt }: { attempt: AttemptBase }) {
  const snapshot = attempt.snapshot;
  return (
    <div className={styles.form} style={{ maxWidth: "none" }}>
      <p style={{ margin: 0 }}>
        <strong>{attempt.ask}</strong>
      </p>
      <p className={styles.note}>
        {submissionWording(attempt.attempt_no)
          ? `${submissionWording(attempt.attempt_no)?.replace(/^./, (c) => c.toUpperCase())}`
          : "Submitted"}
        {attempt.submitted_by_name ? ` by ${attempt.submitted_by_name}` : ""}
        {attempt.submitted_at ? ` on ${formatDate(attempt.submitted_at)}` : ""}
        {attempt.target_date
          ? `, target date ${formatDate(attempt.target_date)}`
          : ""}
      </p>
      <section aria-label="Recommendation">
        <strong>Recommendation</strong>
        <p style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}>
          {attempt.recommendation || "No recommendation given."}
        </p>
      </section>
      {attempt.evidence.length > 0 && (
        <section aria-label="Evidence links">
          <strong>Evidence links</strong>
          <ul className={styles.list}>
            {attempt.evidence.map((e) => (
              <li key={e.url}>
                <a href={e.url} target="_blank" rel="noreferrer">
                  {e.label || e.url}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {snapshot && (
        <section aria-label="Frozen evidence">
          <strong>
            {snapshot.phase_label} as submitted on{" "}
            {formatDate(snapshot.taken_at)}
          </strong>
          <StepChecklist steps={snapshot.steps} label="Steps at submission" />
          {snapshot.fields.length > 0 && (
            <dl className={styles.meta} aria-label="Fields at submission">
              {snapshot.fields.map(
                (f: (typeof snapshot.fields)[number] & SnapshotFieldExtras) => (
                  <div key={f.key}>
                    <dt>{f.label}</dt>
                    <dd>{f.display ?? displayValue(f.value)}</dd>
                  </div>
                ),
              )}
            </dl>
          )}
          {snapshot.open_actions.length > 0 && (
            <ul className={styles.list} aria-label="Open actions at submission">
              {snapshot.open_actions.map((a, i) => (
                <li key={i} className={styles.note}>
                  Open {a.kind.replace("_", "-")}: {a.text}
                  {a.owner_name ? ` (${a.owner_name})` : ""}
                  {a.due_date ? `, due ${formatDate(a.due_date)}` : ""}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
