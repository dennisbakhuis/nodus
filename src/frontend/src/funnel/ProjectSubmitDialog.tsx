import { ChosenDate } from "./ChosenDate";
import { useState, type FormEvent } from "react";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { Modal } from "../shared/Modal";
import { Textarea } from "../shared/Textarea";
import { StepChecklist, displayValue } from "./AttemptEvidence";
import { ErrorNote, useAction } from "./ProjectCommonSection";
import { deciderNames } from "./methodProse";
import { blockersOf, waitsForText } from "./projectNextStep";
import type { EvidenceLink, SubmitBody } from "./decisionTypes";
import {
  pluralise,
  type CheckpointView,
  type ProjectDetail,
  type ReadinessItem,
} from "./projectTypes";
import styles from "./ProjectPage.module.css";

type Props = {
  open: boolean;
  detail: ProjectDetail;
  checkpoint: CheckpointView;
  onSubmit: (body: SubmitBody) => Promise<unknown>;
  onClose: () => void;
};

/**
 * One summary line of what is incomplete in the phase; never blocks a submission.
 *
 * @param detail - The project detail.
 */
export function submissionSummary(detail: ProjectDetail): string {
  const phase = detail.current_phase;
  const done = phase.steps.filter((s) => s.done).length;
  const missingDeliverables = phase.steps.flatMap((s) =>
    s.deliverables.filter((d) => !s.deliverable_values[d.key]),
  ).length;
  const emptyFields = detail.fields.filter((f) => f.missing).length;
  const parts = [`${done} of ${pluralise(phase.steps.length, "step")} done`];
  if (missingDeliverables > 0) {
    parts.push(`${pluralise(missingDeliverables, "deliverable")} missing`);
  }
  if (emptyFields > 0) {
    parts.push(`${pluralise(emptyFields, "field")} still empty`);
  }
  const complete =
    done === phase.steps.length &&
    missingDeliverables === 0 &&
    emptyFields === 0;
  return complete
    ? "Everything in this phase is done."
    : `${parts.join(", ")}. You can still submit.`;
}

/**
 * The deliverable links already on the steps of the phase, as given.
 *
 * @param detail - The project detail.
 */
export function deliverableLinks(detail: ProjectDetail): EvidenceLink[] {
  return detail.current_phase.steps.flatMap((s) =>
    s.deliverables
      .filter((d) => d.kind === "link")
      .map((d) => ({ label: d.label, url: s.deliverable_values[d.key] ?? "" }))
      .filter((link) => /^https?:\/\//i.test(link.url)),
  );
}

/**
 * What the decision rests on, each item marked present or missing.
 *
 * @param items - The counted readiness items of the checkpoint.
 */
export function ReadinessList({ items }: { items: ReadinessItem[] }) {
  return (
    <ul className={styles.marks} aria-label="What the decision rests on">
      {items.map((item) => (
        <li key={`${item.kind}:${item.key}`} data-present={item.present}>
          <Icon
            name={item.present ? "check" : "circle"}
            size={14}
            className={item.present ? styles.markDone : styles.markOpen}
          />
          <span>
            <span className={styles.srOnly}>
              {item.present ? "Present: " : "Missing: "}
            </span>
            {item.label}
            {!item.present && (
              <span className={styles.markMissing} aria-hidden="true">
                {" "}
                missing
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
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
  const review = checkpoint.rule === "objection_window";
  const verb = review ? "Submit for review" : "Submit for decision";
  const phase = detail.current_phase;
  const readiness = checkpoint.readiness ?? null;
  const items = (readiness?.items ?? []).filter((i) => i.present !== null);
  const given = deliverableLinks(detail);
  const filledFields = detail.fields.filter(
    (f) => !f.missing && detail.field_values[f.key] != null,
  );
  const badLink = evidence.some(
    (e) => e.url.trim() !== "" && !/^https?:\/\//i.test(e.url.trim()),
  );
  const blockers = blockersOf(checkpoint);
  const valid =
    recommendation.trim().length > 0 && !badLink && blockers.length === 0;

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
    <Modal open={open} onClose={onClose} title={`${verb}: ${checkpoint.label}`}>
      <form className={styles.form} onSubmit={submit}>
        <p className={styles.note}>
          {review
            ? `${deciderNames(checkpoint)} review${checkpoint.deciders.length > 1 ? "" : "s"} this and can object within the waiting period. `
            : `${deciderNames(checkpoint)} ${checkpoint.deciders.length > 1 ? "decide" : "decides"}. `}
          They see the project as it is at the moment you submit.
        </p>
        {readiness ? (
          <section aria-label="What they will see" className={styles.form}>
            <strong>What the decision rests on</strong>
            {items.length > 0 && <ReadinessList items={items} />}
            {readiness.steps_open > 0 && (
              <p className={styles.note}>
                {pluralise(readiness.steps_open, "step")} of {phase.label} not
                done.
              </p>
            )}
            {!readiness.ready && (
              <p className={styles.note}>You can still submit.</p>
            )}
          </section>
        ) : (
          <section aria-label="What they will see" className={styles.form}>
            <strong>{phase.label} as it stands</strong>
            <StepChecklist
              label="Steps"
              steps={phase.steps.map((s) => ({
                key: s.key,
                label: s.label,
                done: s.done,
                deliverables: s.deliverables.map((d) => ({
                  key: d.key,
                  label: d.label,
                  value: s.deliverable_values[d.key] || null,
                })),
              }))}
            />
            <p className={styles.note}>{submissionSummary(detail)}</p>
            {filledFields.length > 0 && (
              <dl className={styles.meta} aria-label="Fields">
                {filledFields.map((f) => (
                  <div key={f.key}>
                    <dt>{f.label}</dt>
                    <dd>
                      {f.display ?? displayValue(detail.field_values[f.key])}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        )}
        <div className={styles.form}>
          <Textarea
            label={
              review
                ? "Message for the reviewers (required)"
                : "Recommendation (required)"
            }
            rows={4}
            value={recommendation}
            maxLength={4000}
            aria-describedby="recommendation-hint"
            onChange={(e) => setRecommendation(e.target.value)}
          />
          <p id="recommendation-hint" className={styles.hint}>
            {review
              ? "What should the reviewers look at, and why?"
              : "What do you ask them to decide, and why?"}
          </p>
        </div>
        <div className={styles.form}>
          <strong>Evidence links</strong>
          {given.length > 0 && (
            <ul className={styles.list} aria-label="Links already given">
              {given.map((link) => (
                <li key={`${link.label}:${link.url}`}>
                  {link.label}:{" "}
                  <a href={link.url} target="_blank" rel="noreferrer">
                    {link.url}
                  </a>
                </li>
              ))}
            </ul>
          )}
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
              {given.length > 0 ? "Add another link" : "Add evidence link"}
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
        <ChosenDate value={targetDate} />
        {blockers.length > 0 && (
          <p className={styles.warning}>
            {waitsForText(blockers)}. You can submit once{" "}
            {blockers.length > 1 ? "they have" : "it has"} passed.
          </p>
        )}
        <ErrorNote message={error} />
        <div className="nd-dialog__actions">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!valid || busy}>
            {verb}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
