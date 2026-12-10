import { ChosenDate } from "./ChosenDate";
import { useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "../api/client";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { Textarea } from "../shared/Textarea";
import { ErrorNote, errorText } from "./ProjectCommonSection";
import type { AuthorityState, DecideAs } from "./decisionTypes";
import { forwardBlockedText, isForward } from "./projectNextStep";
import type {
  CheckpointRef,
  DecisionCondition,
  ProjectOutcome,
  RecordDecisionBody,
} from "./projectTypes";
import styles from "./ProjectPage.module.css";

type Props = {
  attemptId: string;
  sessionId?: string | null;
  outcomes: ProjectOutcome[];
  describe: (outcome: ProjectOutcome) => string;
  authorities: AuthorityState[];
  decideAs: DecideAs[];
  submitLabel: string;
  onSubmit: (body: RecordDecisionBody) => Promise<unknown>;
  onDone?: () => void;
  onConflict?: (message: string) => void;
  extraActions?: ReactNode;
  warning?: string | null;
  /** Required earlier checkpoints that have not passed; outcomes that move on are disabled. */
  blockedBy?: CheckpointRef[];
};

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function toCount(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function ItemRows({
  label,
  items,
  onChange,
}: {
  label: string;
  items: DecisionCondition[];
  onChange: (items: DecisionCondition[]) => void;
}) {
  function update(index: number, patch: Partial<DecisionCondition>) {
    onChange(items.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }
  return (
    <div className={styles.form} style={{ maxWidth: "none" }}>
      <strong>{label}s</strong>
      <p className={styles.note}>
        Each {label.toLowerCase()} becomes an action.
      </p>
      {items.map((c, i) => (
        <div key={i} className={styles.row}>
          <input
            className="nd-input nd-input--md"
            aria-label={`${label} ${i + 1}`}
            placeholder={label}
            value={c.text}
            onChange={(e) => update(i, { text: e.target.value })}
            style={{ flex: 2, minWidth: 180 }}
          />
          <input
            className="nd-input nd-input--md"
            aria-label={`Owner of ${label.toLowerCase()} ${i + 1}`}
            placeholder="Owner"
            value={c.owner_name ?? ""}
            onChange={(e) => update(i, { owner_name: e.target.value })}
            style={{ flex: 1, minWidth: 120 }}
          />
          <input
            type="date"
            className="nd-input nd-input--md"
            aria-label={`Due date of ${label.toLowerCase()} ${i + 1}`}
            value={c.due_date ?? ""}
            onChange={(e) => update(i, { due_date: e.target.value })}
            style={{ width: 150 }}
          />
          <ChosenDate value={c.due_date} />
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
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
          onClick={() => onChange([...items, { text: "" }])}
        >
          <Icon name="plus" size={14} />
          Add {label.toLowerCase()}
        </Button>
      </div>
    </div>
  );
}

function cleanItems(items: DecisionCondition[]): DecisionCondition[] {
  return items.map((c) => ({
    text: c.text.trim(),
    owner_name: c.owner_name?.trim() || null,
    due_date: c.due_date || null,
  }));
}

/** The decision fields shared by the decision dialog and the meeting page. */
export function DecisionForm({
  attemptId,
  sessionId,
  outcomes,
  describe,
  authorities,
  decideAs,
  submitLabel,
  onSubmit,
  onDone,
  onConflict,
  extraActions,
  warning,
  blockedBy = [],
}: Props) {
  const [outcomeKey, setOutcomeKey] = useState("");
  const [date, setDate] = useState(today());
  const [rationale, setRationale] = useState("");
  const [conditions, setConditions] = useState<DecisionCondition[]>([]);
  const [followUps, setFollowUps] = useState<DecisionCondition[]>([]);
  const [stopReason, setStopReason] = useState("");
  const [lesson, setLesson] = useState("");
  const [behalfText, setBehalfText] = useState("");
  const [votesFor, setVotesFor] = useState("");
  const [votesAgainst, setVotesAgainst] = useState("");
  const [veto, setVeto] = useState(false);
  const [authorityKey, setAuthorityKey] = useState(
    decideAs[0]?.authority_key ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const authority = authorities.find((a) => a.key === authorityKey) ?? null;
  const mode = decideAs.find((d) => d.authority_key === authorityKey)?.mode;
  const needsBehalf = mode === "on_behalf" || mode === "admin_override";
  const teamAuthority = authority?.kind === "team";
  const blocked = (o: ProjectOutcome) =>
    blockedBy.length > 0 && isForward(o.effect);
  const outcome =
    outcomes.find((o) => o.key === outcomeKey && !blocked(o)) ?? null;
  const passing = isForward(outcome?.effect);
  const rationaleRequired =
    outcome !== null && (outcome.requires_rationale || !passing);
  const needsStopText = outcome?.effect === "stop";

  const missing: string[] = [];
  if (!outcome) missing.push("an outcome");
  if (rationaleRequired && !rationale.trim()) missing.push("a rationale");
  if (needsStopText && !stopReason.trim()) missing.push("a stop reason");
  if (needsStopText && !lesson.trim()) missing.push("a lesson learned");
  if (needsBehalf && !behalfText.trim()) missing.push("who it is recorded for");
  if (conditions.some((c) => !c.text.trim())) missing.push("condition text");
  if (followUps.some((c) => !c.text.trim())) missing.push("follow-up text");
  const valid = missing.length === 0 && date !== "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || !outcome) return;
    const body: RecordDecisionBody = {
      outcome_key: outcome.key,
      decision_date: date,
      rationale: rationale.trim() || null,
      attempt_id: attemptId,
    };
    if (authorityKey) body.authority_key = authorityKey;
    if (sessionId) body.session_id = sessionId;
    if (outcome.allows_conditions && conditions.length > 0) {
      body.conditions = cleanItems(conditions);
    }
    if (followUps.length > 0) body.follow_ups = cleanItems(followUps);
    if (needsStopText) {
      body.stop_reason = stopReason.trim();
      body.lesson_learned = lesson.trim();
    }
    if (needsBehalf) body.on_behalf = behalfText.trim();
    if (teamAuthority) {
      const forCount = toCount(votesFor);
      const againstCount = toCount(votesAgainst);
      if (forCount !== null) body.vote_for = forCount;
      if (againstCount !== null) body.vote_against = againstCount;
      if (veto) body.veto = true;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(body);
      onDone?.();
    } catch (e) {
      const message = errorText(e);
      setError(message);
      if (e instanceof ApiError && e.status === 409) onConflict?.(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit} aria-label="Decision">
      {warning && <p className={styles.warning}>{warning}</p>}
      {decideAs.length > 1 && (
        <label className={styles.label}>
          Deciding for
          <select
            className="nd-input nd-input--md"
            value={authorityKey}
            onChange={(e) => setAuthorityKey(e.target.value)}
          >
            {decideAs.map((d) => (
              <option key={d.authority_key} value={d.authority_key}>
                {authorities.find((a) => a.key === d.authority_key)?.label ??
                  d.authority_key}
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
            value={behalfText}
            placeholder="For example: Decision board, meeting 4 Dec"
            onChange={(e) => setBehalfText(e.target.value)}
          />
        </label>
      )}
      <fieldset className={styles.outcomes}>
        <legend className="nd-field__label">Outcome (required)</legend>
        {blockedBy.length > 0 && (
          <p className={styles.note}>{forwardBlockedText(blockedBy)}</p>
        )}
        {outcomes.map((o) => (
          <label key={o.key} className={styles.outcome}>
            <input
              type="radio"
              name={`outcome-${attemptId}`}
              value={o.key}
              checked={outcomeKey === o.key && !blocked(o)}
              disabled={blocked(o)}
              onChange={() => setOutcomeKey(o.key)}
            />
            <span>
              {o.label}
              <span className={styles.effect}>{describe(o)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className={styles.label}>
        Decision date
        <input
          type="date"
          className="nd-input nd-input--md"
          style={{ alignSelf: "flex-start", width: 180 }}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      <ChosenDate value={date} />
      <Textarea
        label={rationaleRequired ? "Rationale (required)" : "Rationale"}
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
        <ItemRows
          label="Condition"
          items={conditions}
          onChange={setConditions}
        />
      )}
      <ItemRows label="Follow-up" items={followUps} onChange={setFollowUps} />
      {teamAuthority && (
        <div className={styles.row}>
          <label className={styles.label} style={{ width: 120 }}>
            Votes for
            <input
              type="number"
              min={0}
              className="nd-input nd-input--md"
              value={votesFor}
              onChange={(e) => setVotesFor(e.target.value)}
            />
          </label>
          <label className={styles.label} style={{ width: 120 }}>
            Votes against
            <input
              type="number"
              min={0}
              className="nd-input nd-input--md"
              value={votesAgainst}
              onChange={(e) => setVotesAgainst(e.target.value)}
            />
          </label>
          <label className={styles.outcome}>
            <input
              type="checkbox"
              checked={veto}
              onChange={(e) => setVeto(e.target.checked)}
            />
            Veto used
          </label>
        </div>
      )}
      {missing.length > 0 && outcome && (
        <p className={styles.note}>Still needed: {missing.join(", ")}.</p>
      )}
      <ErrorNote message={error} />
      <div className={styles.row}>
        <Button type="submit" disabled={!valid || busy}>
          {submitLabel}
        </Button>
        {extraActions}
      </div>
    </form>
  );
}
