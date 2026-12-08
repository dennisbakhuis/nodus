import { useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { recordReview } from "../api/assessments";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { Textarea } from "../shared/Textarea";
import type {
  ReviewBody,
  ReviewCondition,
  ReviewResult,
} from "./assessmentTypes";
import type { AttemptView } from "./decisionTypes";
import { ErrorNote, errorText, formatDate } from "./ProjectCommonSection";
import assessmentStyles from "./Assessment.module.css";
import styles from "./ProjectPage.module.css";

type Props = {
  attempt: AttemptView;
  late?: boolean;
  onRecorded: (attempt: AttemptView) => void;
  onConflict?: (message: string) => void;
};

type ResultOption = { result: ReviewResult; label: string; hint: string };

/**
 * The four review results with wording for the kind of review.
 *
 * @param windowMode - True in an objection window, where approving means not objecting.
 */
export function resultOptions(windowMode: boolean): ResultOption[] {
  return windowMode
    ? [
        {
          result: "approve",
          label: "No objection",
          hint: "The checkpoint can pass.",
        },
        {
          result: "approve_with_conditions",
          label: "No objection, with conditions",
          hint: "It can pass; each condition becomes an action.",
        },
        {
          result: "reject",
          label: "Object",
          hint: "The checkpoint does not pass and the team revises.",
        },
        {
          result: "more_info",
          label: "More information needed",
          hint: "Pauses the objection clock until the team replies.",
        },
      ]
    : [
        {
          result: "approve",
          label: "Approve",
          hint: "The checkpoint can pass.",
        },
        {
          result: "approve_with_conditions",
          label: "Approve with conditions",
          hint: "It can pass; each condition becomes an action.",
        },
        {
          result: "reject",
          label: "Reject",
          hint: "The checkpoint does not pass and the team revises.",
        },
        {
          result: "more_info",
          label: "More information needed",
          hint: "Sends your question to the team and holds the review until they reply.",
        },
      ];
}

function isPassing(effect: string): boolean {
  return effect === "advance" || effect === "complete";
}

/** Record the result of a specialist team on a self-assessment attempt. */
export function ReviewForm({
  attempt,
  late = false,
  onRecorded,
  onConflict,
}: Props) {
  const windowMode = attempt.review_mode === "window";
  const reviewAs = attempt.review_as ?? attempt.decide_as;
  const [result, setResult] = useState<ReviewResult | "">(late ? "reject" : "");
  const [rationale, setRationale] = useState("");
  const [conditions, setConditions] = useState<ReviewCondition[]>([]);
  const [stopReason, setStopReason] = useState("");
  const [lesson, setLesson] = useState("");
  const [behalf, setBehalf] = useState("");
  const [authorityKey, setAuthorityKey] = useState(
    reviewAs[0]?.authority_key ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mode = reviewAs.find((d) => d.authority_key === authorityKey)?.mode;
  const needsBehalf = mode === "on_behalf" || mode === "admin_override";
  const rejectOutcome =
    attempt.outcomes.find((o) => !isPassing(o.effect)) ?? null;
  const needsStopText = result === "reject" && rejectOutcome?.effect === "stop";
  const conditionsAllowed =
    attempt.outcomes.length === 0 ||
    attempt.outcomes.some((o) => isPassing(o.effect) && o.allows_conditions);
  const options = late
    ? resultOptions(windowMode)
        .filter((o) => o.result === "reject")
        .map((o) => ({ ...o, label: "Object" }))
    : resultOptions(windowMode).filter(
        (o) => o.result !== "approve_with_conditions" || conditionsAllowed,
      );

  const missing: string[] = [];
  if (!result) missing.push("a result");
  if ((result === "reject" || result === "more_info") && !rationale.trim()) {
    missing.push(result === "reject" ? "a reason" : "your question");
  }
  if (result === "approve_with_conditions") {
    if (conditions.length === 0) missing.push("at least one condition");
    if (conditions.some((c) => !c.text.trim())) missing.push("condition text");
  }
  if (needsStopText && !stopReason.trim()) missing.push("a stop reason");
  if (needsStopText && !lesson.trim()) missing.push("a lesson learned");
  if (needsBehalf && !behalf.trim()) missing.push("who it is recorded for");
  const valid = missing.length === 0;

  function update(index: number, patch: Partial<ReviewCondition>) {
    setConditions((prev) =>
      prev.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || !result) return;
    const body: ReviewBody = {
      result,
      rationale: rationale.trim() || null,
    };
    if (authorityKey) body.authority_key = authorityKey;
    if (result === "approve_with_conditions") {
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
    if (needsBehalf) body.on_behalf = behalf.trim();
    setBusy(true);
    setError(null);
    try {
      onRecorded(await recordReview(attempt.id, body));
    } catch (e) {
      const message = errorText(e);
      setError(message);
      if (e instanceof ApiError && e.status === 409) onConflict?.(message);
    } finally {
      setBusy(false);
    }
  }

  const rationaleLabel =
    result === "more_info"
      ? "Your question for the team (required)"
      : result === "reject"
        ? windowMode
          ? "Reason for the objection (required)"
          : "Reason (required)"
        : "Remarks";

  return (
    <form
      className={styles.form}
      style={{ maxWidth: "none" }}
      onSubmit={submit}
      aria-label="Review"
    >
      {late && (
        <p className={styles.note}>
          This checkpoint has already passed. You can still object: the project
          keeps going, and the team gets an action to resolve your point.
        </p>
      )}
      {reviewAs.length > 1 && (
        <label className={styles.label}>
          Reviewing for
          <select
            className="nd-input nd-input--md"
            value={authorityKey}
            onChange={(e) => setAuthorityKey(e.target.value)}
          >
            {reviewAs.map((d) => (
              <option key={d.authority_key} value={d.authority_key}>
                {attempt.authorities.find((a) => a.key === d.authority_key)
                  ?.label ?? d.authority_key}
              </option>
            ))}
          </select>
        </label>
      )}
      {needsBehalf && (
        <label className={styles.label}>
          Recorded on behalf of (required)
          <input
            className="nd-input nd-input--md"
            value={behalf}
            onChange={(e) => setBehalf(e.target.value)}
          />
        </label>
      )}
      <fieldset className={styles.outcomes}>
        <legend className="nd-field__label">
          {late ? "Late objection" : "Your result (required)"}
        </legend>
        {options.map((o) => (
          <div key={o.result} className={assessmentStyles.outcomeRow}>
            <input
              type="radio"
              id={`result-${attempt.id}-${o.result}`}
              name={`result-${attempt.id}`}
              aria-describedby={
                late ? undefined : `result-${attempt.id}-${o.result}-hint`
              }
              checked={result === o.result}
              onChange={() => setResult(o.result)}
            />
            <span>
              <label htmlFor={`result-${attempt.id}-${o.result}`}>
                {o.label}
              </label>
              {!late && (
                <span
                  id={`result-${attempt.id}-${o.result}-hint`}
                  className={styles.effect}
                >
                  {o.hint}
                </span>
              )}
            </span>
          </div>
        ))}
      </fieldset>
      {result && (
        <Textarea
          label={rationaleLabel}
          rows={3}
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
        />
      )}
      {result === "approve_with_conditions" && (
        <div className={styles.form} style={{ maxWidth: "none" }}>
          <strong>Conditions</strong>
          <p className={styles.note}>Each condition becomes an action.</p>
          {conditions.map((c, i) => (
            <div key={i} className={styles.row}>
              <input
                className="nd-input nd-input--md"
                aria-label={`Condition ${i + 1}`}
                placeholder="Condition"
                value={c.text}
                onChange={(e) => update(i, { text: e.target.value })}
                style={{ flex: 2, minWidth: 180 }}
              />
              <input
                className="nd-input nd-input--md"
                aria-label={`Owner of condition ${i + 1}`}
                placeholder="Owner"
                value={c.owner_name ?? ""}
                onChange={(e) => update(i, { owner_name: e.target.value })}
                style={{ flex: 1, minWidth: 120 }}
              />
              <input
                type="date"
                className="nd-input nd-input--md"
                aria-label={`Due date of condition ${i + 1}`}
                value={c.due_date ?? ""}
                onChange={(e) => update(i, { due_date: e.target.value })}
                style={{ width: 150 }}
              />
              {c.due_date && (
                <span className={assessmentStyles.dueDate}>
                  {formatDate(c.due_date)}
                </span>
              )}
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() =>
                  setConditions((prev) => prev.filter((_, j) => j !== i))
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
              variant="ghost"
              onClick={() => setConditions((prev) => [...prev, { text: "" }])}
            >
              <Icon name="plus" size={14} />
              Add condition
            </Button>
          </div>
        </div>
      )}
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
      {missing.length > 0 && result && (
        <p className={styles.note}>Still needed: {missing.join(", ")}.</p>
      )}
      <ErrorNote message={error} />
      <div className={styles.row}>
        <Button type="submit" disabled={!valid || busy}>
          {late ? "Record late objection" : "Record review"}
        </Button>
      </div>
    </form>
  );
}
