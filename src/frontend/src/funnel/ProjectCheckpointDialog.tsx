import { useState, type FormEvent } from "react";
import { Button } from "../shared/Button";
import { Modal } from "../shared/Modal";
import { Textarea } from "../shared/Textarea";
import {
  ErrorNote,
  nextPhase,
  phaseLabel,
  useAction,
} from "./ProjectCommonSection";
import type { MethodDefinition } from "./methodTypes";
import type {
  CheckpointView,
  DecisionCondition,
  ProjectDetail,
  ProjectOutcome,
  RecordDecisionBody,
} from "./projectTypes";
import styles from "./ProjectPage.module.css";

type Props = {
  open: boolean;
  detail: ProjectDetail;
  checkpoint: CheckpointView;
  definition?: MethodDefinition | null;
  onBehalf?: boolean;
  onSubmit: (body: RecordDecisionBody) => Promise<unknown>;
  onClose: () => void;
};

function pathLabel(
  definition: MethodDefinition | null | undefined,
  key: string,
) {
  for (const group of definition?.path_groups ?? []) {
    const found = group.paths.find((p) => p.key === key);
    if (found) return found.label;
  }
  return key;
}

/**
 * Explain in words what recording an outcome does to the project.
 *
 * @param outcome - The outcome as the server resolved it.
 * @param detail - The project detail, for phase labels.
 * @param checkpoint - The checkpoint the outcome belongs to.
 * @param definition - The pinned method definition, for path labels.
 */
export function describeOutcome(
  outcome: ProjectOutcome,
  detail: ProjectDetail,
  checkpoint: CheckpointView,
  definition?: MethodDefinition | null,
): string {
  const parts: string[] = [];
  switch (outcome.effect) {
    case "advance": {
      const atEnd = checkpoint.position === "phase_end";
      const next = nextPhase(detail);
      parts.push(
        atEnd && next
          ? `moves to ${next.label}`
          : "keeps the project in this phase and marks the checkpoint passed",
      );
      break;
    }
    case "hold":
      parts.push("puts the project on hold");
      break;
    case "return":
      parts.push(
        outcome.target_phase
          ? `returns the project to ${phaseLabel(detail, outcome.target_phase)}`
          : "returns the project to an earlier phase",
      );
      break;
    case "stop":
      parts.push("stops the project");
      break;
    case "complete":
      parts.push("completes the project");
      break;
    default:
      parts.push("leaves the project where it is");
  }
  if (
    outcome.sets_path &&
    outcome.effect !== "stop" &&
    outcome.effect !== "complete"
  ) {
    parts.push(`sets the path to ${pathLabel(definition, outcome.sets_path)}`);
  }
  const text = parts.join(" and ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Record the result of a checkpoint, or an administrative record on behalf of its authority. */
export function ProjectCheckpointDialog({
  open,
  detail,
  checkpoint,
  definition,
  onBehalf = false,
  onSubmit,
  onClose,
}: Props) {
  const [outcomeKey, setOutcomeKey] = useState("");
  const [date, setDate] = useState(today());
  const [rationale, setRationale] = useState("");
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [conditions, setConditions] = useState<DecisionCondition[]>([]);
  const [stopReason, setStopReason] = useState("");
  const [lesson, setLesson] = useState("");
  const [behalfText, setBehalfText] = useState("");
  const [authorityKey, setAuthorityKey] = useState(
    checkpoint.authorities[0]?.key ?? "",
  );
  const { busy, error, run } = useAction();

  const outcome = checkpoint.outcomes.find((o) => o.key === outcomeKey) ?? null;
  const needsStopText = outcome?.effect === "stop";
  const missing: string[] = [];
  if (!outcome) missing.push("an outcome");
  if (outcome?.requires_rationale && !rationale.trim())
    missing.push("a rationale");
  if (needsStopText && !stopReason.trim()) missing.push("a stop reason");
  if (needsStopText && !lesson.trim()) missing.push("a lesson learned");
  if (onBehalf && !behalfText.trim()) missing.push("who it is recorded for");
  if (conditions.some((c) => !c.text.trim())) missing.push("condition text");
  const valid = missing.length === 0 && date !== "";
  const unticked = checkpoint.criteria.filter((c) => !ticked[c.key]).length;

  function updateCondition(index: number, patch: Partial<DecisionCondition>) {
    setConditions((list) =>
      list.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || !outcome) return;
    const body: RecordDecisionBody = {
      outcome_key: outcome.key,
      decision_date: date,
      rationale: rationale.trim() || null,
    };
    if (outcome.allows_conditions && conditions.length > 0) {
      body.conditions = conditions.map((c) => ({
        text: c.text.trim(),
        owner_name: c.owner_name?.trim() || null,
        due_date: c.due_date || null,
      }));
    }
    if (needsStopText) {
      body.stop_reason = stopReason.trim();
      body.lesson_learned = lesson.trim();
    }
    if (onBehalf) {
      body.on_behalf = behalfText.trim();
      if (authorityKey) body.authority_key = authorityKey;
    }
    const ok = await run(() => onSubmit(body));
    if (ok) onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        onBehalf
          ? `Record on behalf: ${checkpoint.label}`
          : `Record result: ${checkpoint.label}`
      }
    >
      <form className={styles.form} onSubmit={submit}>
        {checkpoint.description && (
          <p className={styles.note}>{checkpoint.description}</p>
        )}
        {onBehalf && (
          <>
            <label className={styles.label}>
              Recorded on behalf of (required)
              <input
                className={styles.input}
                value={behalfText}
                placeholder="For example: Decision board, meeting 4 Dec"
                onChange={(e) => setBehalfText(e.target.value)}
              />
            </label>
            {checkpoint.authorities.length > 1 && (
              <label className={styles.label}>
                Authority
                <select
                  className={styles.input}
                  value={authorityKey}
                  onChange={(e) => setAuthorityKey(e.target.value)}
                >
                  {checkpoint.authorities.map((a) => (
                    <option key={a.key} value={a.key}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        {checkpoint.criteria.length > 0 && (
          <fieldset className={styles.outcomes}>
            <legend>Criteria</legend>
            {checkpoint.criteria.map((c) => (
              <label key={c.key} className={styles.outcome}>
                <input
                  type="checkbox"
                  checked={Boolean(ticked[c.key])}
                  onChange={(e) =>
                    setTicked((t) => ({ ...t, [c.key]: e.target.checked }))
                  }
                />
                {c.label}
              </label>
            ))}
            {unticked > 0 && (
              <span className={styles.note}>
                {unticked} of {checkpoint.criteria.length} criteria not ticked.
                You can still record the result.
              </span>
            )}
          </fieldset>
        )}

        <fieldset className={styles.outcomes}>
          <legend>Outcome (required)</legend>
          {checkpoint.outcomes.map((o) => (
            <label key={o.key} className={styles.outcome}>
              <input
                type="radio"
                name="outcome"
                value={o.key}
                checked={outcomeKey === o.key}
                onChange={() => setOutcomeKey(o.key)}
              />
              <span>
                {o.label}
                <span className={styles.effect}>
                  {describeOutcome(o, detail, checkpoint, definition)}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        <label className={styles.label}>
          Decision date
          <input
            type="date"
            className={styles.input}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <Textarea
          label={
            outcome?.requires_rationale ? "Rationale (required)" : "Rationale"
          }
          rows={3}
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
        />
        {needsStopText && (
          <>
            <Textarea
              label="Stop reason (required)"
              rows={2}
              value={stopReason}
              onChange={(e) => setStopReason(e.target.value)}
            />
            <Textarea
              label="Lesson learned (required)"
              rows={2}
              value={lesson}
              onChange={(e) => setLesson(e.target.value)}
            />
          </>
        )}

        {outcome?.allows_conditions && (
          <div className={styles.form}>
            <strong>Conditions</strong>
            <p className={styles.note}>Each condition becomes an action.</p>
            {conditions.map((c, i) => (
              <div key={i} className={styles.row}>
                <input
                  className={styles.input}
                  aria-label={`Condition ${i + 1}`}
                  placeholder="Condition"
                  value={c.text}
                  onChange={(e) => updateCondition(i, { text: e.target.value })}
                  style={{ flex: 2, minWidth: 180 }}
                />
                <input
                  className={styles.input}
                  aria-label={`Owner of condition ${i + 1}`}
                  placeholder="Owner"
                  value={c.owner_name ?? ""}
                  onChange={(e) =>
                    updateCondition(i, { owner_name: e.target.value })
                  }
                  style={{ flex: 1, minWidth: 120 }}
                />
                <input
                  type="date"
                  className={styles.input}
                  aria-label={`Due date of condition ${i + 1}`}
                  value={c.due_date ?? ""}
                  onChange={(e) =>
                    updateCondition(i, { due_date: e.target.value })
                  }
                  style={{ width: 150 }}
                />
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    setConditions((list) => list.filter((_, j) => j !== i))
                  }
                >
                  Remove
                </Button>
              </div>
            ))}
            <div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setConditions((list) => [...list, { text: "" }])}
              >
                Add condition
              </Button>
            </div>
          </div>
        )}

        {missing.length > 0 && outcome && (
          <p className={styles.note}>Still needed: {missing.join(", ")}.</p>
        )}
        <ErrorNote message={error} />
        <div className={styles.row}>
          <Button type="submit" disabled={!valid || busy}>
            {onBehalf ? "Record on behalf" : "Record result"}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}
