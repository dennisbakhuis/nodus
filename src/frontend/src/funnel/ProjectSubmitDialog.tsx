import { useState, type FormEvent } from "react";
import { Button } from "../shared/Button";
import { Modal } from "../shared/Modal";
import { Textarea } from "../shared/Textarea";
import { displayValue } from "./AttemptEvidence";
import { ErrorNote, useAction } from "./ProjectCommonSection";
import { authorityNames } from "./decisionTypes";
import type { EvidenceLink, SubmitBody } from "./decisionTypes";
import type { CheckpointView, ProjectDetail } from "./projectTypes";
import styles from "./ProjectPage.module.css";

type Props = {
  open: boolean;
  detail: ProjectDetail;
  checkpoint: CheckpointView;
  onSubmit: (body: SubmitBody) => Promise<unknown>;
  onClose: () => void;
};

/**
 * List what is incomplete in the phase, as hints that never block a submission.
 *
 * @param detail - The project detail.
 */
export function submissionWarnings(detail: ProjectDetail): string[] {
  const phase = detail.current_phase;
  const warnings: string[] = [];
  const open = phase.steps.filter((s) => !s.done);
  if (open.length > 0) {
    warnings.push(
      `${open.length} of ${phase.steps.length} steps are not done yet.`,
    );
  }
  const emptySlots = phase.steps.flatMap((s) =>
    s.deliverables.filter((d) => !s.deliverable_values[d.key]),
  );
  if (emptySlots.length > 0) {
    warnings.push(
      `Deliverables not provided: ${emptySlots.map((d) => d.label).join(", ")}.`,
    );
  }
  const missingFields = detail.fields.filter((f) => f.missing);
  if (missingFields.length > 0) {
    warnings.push(
      `Fields still empty: ${missingFields.map((f) => f.label).join(", ")}.`,
    );
  }
  return warnings;
}

/** Submit a checkpoint for a decision by its authority, showing what gets frozen. */
export function ProjectSubmitDialog({
  open,
  detail,
  checkpoint,
  onSubmit,
  onClose,
}: Props) {
  const [recommendation, setRecommendation] = useState("");
  const [evidence, setEvidence] = useState<EvidenceLink[]>([]);
  const [targetDate, setTargetDate] = useState("");
  const { busy, error, run } = useAction();
  const phase = detail.current_phase;
  const warnings = submissionWarnings(detail);
  const filledFields = detail.fields.filter(
    (f) => !f.missing && detail.field_values[f.key] != null,
  );
  const badLink = evidence.some(
    (e) => e.url.trim() !== "" && !/^https?:\/\//i.test(e.url.trim()),
  );
  const valid = recommendation.trim().length > 0 && !badLink;

  function updateLink(index: number, patch: Partial<EvidenceLink>) {
    setEvidence((list) =>
      list.map((e, i) => (i === index ? { ...e, ...patch } : e)),
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const body: SubmitBody = { recommendation: recommendation.trim() };
    const links = evidence
      .filter((e) => e.url.trim())
      .map((e) => ({ label: e.label.trim(), url: e.url.trim() }));
    if (links.length > 0) body.evidence = links;
    if (targetDate) body.target_date = targetDate;
    const ok = await run(() => onSubmit(body));
    if (ok) onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Submit for decision: ${checkpoint.label}`}
    >
      <form className={styles.form} onSubmit={submit}>
        <p className={styles.note}>
          {authorityNames({ authorities: checkpoint.authorities })} will decide.
          What follows is frozen when you submit; later changes to the project
          do not alter what they see.
        </p>
        <section aria-label="What will be frozen" className={styles.form}>
          <strong>{phase.label} as it stands</strong>
          <ul className={styles.list} aria-label="Steps">
            {phase.steps.map((s) => (
              <li key={s.key} className={styles.note}>
                {s.done ? "Done" : "Not done"}: {s.label}
                {s.deliverables.map((d) => (
                  <div key={d.key}>
                    {d.label}: {s.deliverable_values[d.key] || "not provided"}
                  </div>
                ))}
              </li>
            ))}
          </ul>
          {filledFields.length > 0 && (
            <dl className={styles.meta} aria-label="Fields">
              {filledFields.map((f) => (
                <div key={f.key}>
                  <dt>{f.label}</dt>
                  <dd>{displayValue(detail.field_values[f.key])}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
        {warnings.length > 0 && (
          <div className={styles.warnings} aria-label="Gentle warnings">
            {warnings.map((w) => (
              <p key={w} className={styles.warning}>
                {w} You can still submit.
              </p>
            ))}
          </div>
        )}
        <Textarea
          label="Recommendation (required)"
          rows={4}
          value={recommendation}
          maxLength={4000}
          onChange={(e) => setRecommendation(e.target.value)}
        />
        <div className={styles.form}>
          <strong>Evidence links</strong>
          {evidence.map((e, i) => (
            <div key={i} className={styles.row}>
              <input
                className={styles.input}
                aria-label={`Evidence label ${i + 1}`}
                placeholder="Label"
                value={e.label}
                onChange={(ev) => updateLink(i, { label: ev.target.value })}
                style={{ flex: 1, minWidth: 120 }}
              />
              <input
                className={styles.input}
                type="url"
                aria-label={`Evidence link ${i + 1}`}
                placeholder="https://"
                value={e.url}
                onChange={(ev) => updateLink(i, { url: ev.target.value })}
                style={{ flex: 2, minWidth: 180 }}
              />
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() =>
                  setEvidence((list) => list.filter((_, j) => j !== i))
                }
              >
                Remove
              </Button>
            </div>
          ))}
          {badLink && (
            <p className={styles.error}>Links must start with http or https.</p>
          )}
          <div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={evidence.length >= 20}
              onClick={() =>
                setEvidence((list) => [...list, { label: "", url: "" }])
              }
            >
              Add evidence link
            </Button>
          </div>
        </div>
        <label className={styles.label}>
          Target date for the decision (optional)
          <input
            type="date"
            className={styles.input}
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)}
          />
        </label>
        <ErrorNote message={error} />
        <div className={styles.row}>
          <Button type="submit" disabled={!valid || busy}>
            Submit for decision
          </Button>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}
