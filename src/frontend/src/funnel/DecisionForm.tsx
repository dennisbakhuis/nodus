import { ChosenDate } from "./ChosenDate";
import { useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "../api/client";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { Textarea } from "../shared/Textarea";
import { ErrorNote, errorText } from "./ProjectCommonSection";
import type { AuthorityState, DecideAs } from "./decisionTypes";
import { forwardBlockedText, isForward, joinNames } from "./projectNextStep";
import type {
  CheckpointCriterion,
  CheckpointRef,
  DecisionCondition,
  OutcomeHint,
  ProjectOutcome,
  ReadinessItem,
  RecordDecisionBody,
} from "./projectTypes";
import styles from "./ProjectPage.module.css";

/** An authority as the form needs it: key, label and whether it is a team. */
export type FormAuthority = Pick<AuthorityState, "key" | "label" | "kind">;

export type DecisionFormProps = {
  /** The open submission decided; left out for a result recorded without one. */
  attemptId?: string | null;
  sessionId?: string | null;
  outcomes: ProjectOutcome[];
  describe: (outcome: ProjectOutcome) => string;
  authorities: FormAuthority[];
  decideAs: DecideAs[];
  submitLabel: string;
  onSubmit: (body: RecordDecisionBody) => Promise<unknown>;
  onDone?: () => void;
  onConflict?: (message: string) => void;
  extraActions?: ReactNode;
  warning?: string | null;
  /** Required earlier checkpoints that have not passed; outcomes that move on are disabled. */
  blockedBy?: CheckpointRef[];
  /** Criteria to tick; their keys are sent as `criteria_ticked`. */
  criteria?: CheckpointCriterion[];
  /** Ask a rationale for a passing outcome with criteria left unticked (self-checks). */
  explainUnticked?: boolean;
  /** Outcome to preselect: `passing` when every criterion is ticked, `failing` otherwise. */
  outcomeHint?: OutcomeHint | null;
  /** Items the decision rests on that were not provided, shown first. */
  missing?: ReadinessItem[] | null;
  /** Prefill of "Recorded on behalf of" for someone who records for the deciders. */
  onBehalfDefault?: string | null;
  /** Ask who it is recorded for even when no authority is chosen. */
  requireBehalf?: boolean;
  /** Label of the on-behalf input, without "(required)". */
  behalfLabel?: string;
  behalfPlaceholder?: string;
  /** Label of the choice between authorities when there are several. */
  authorityLabel?: string;
  /** Offer follow-ups (actions that are not conditions). */
  followUps?: boolean;
  /** Offer votes and veto when the deciding authority is a team. */
  votes?: boolean;
  /** Ask a rationale for every outcome that does not move the project on. */
  rationaleUnlessPassing?: boolean;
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

/**
 * The outcome the criteria point to.
 *
 * @param criteria - The criteria of the checkpoint.
 * @param ticked - Which criteria are ticked, by key.
 * @param hint - The passing and failing outcome keys from the server.
 */
export function hintedOutcome(
  criteria: CheckpointCriterion[],
  ticked: Record<string, boolean>,
  hint: OutcomeHint | null | undefined,
): string | null {
  if (!hint || criteria.length === 0) return null;
  const all = criteria.every((c) => ticked[c.key]);
  return all ? hint.passing : hint.failing;
}

/**
 * The decision form shared by the decision page, the decide and record
 * dialogs and the meeting page: outcome, date, rationale, conditions,
 * follow-ups, votes, criteria and who it is recorded for.
 */
export function DecisionForm({
  attemptId = null,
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
  criteria = [],
  explainUnticked = true,
  outcomeHint = null,
  missing = null,
  onBehalfDefault = null,
  requireBehalf = false,
  behalfLabel = "Recorded on behalf of",
  behalfPlaceholder = "For example: Decision board, meeting 4 Dec",
  authorityLabel = "Deciding for",
  followUps: offerFollowUps = true,
  votes = true,
  rationaleUnlessPassing = true,
}: DecisionFormProps) {
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [date, setDate] = useState(today());
  const [rationale, setRationale] = useState("");
  const [conditions, setConditions] = useState<DecisionCondition[]>([]);
  const [followUps, setFollowUps] = useState<DecisionCondition[]>([]);
  const [stopReason, setStopReason] = useState("");
  const [lesson, setLesson] = useState("");
  const [behalfText, setBehalfText] = useState(onBehalfDefault ?? "");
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
  const needsBehalf =
    requireBehalf || mode === "on_behalf" || mode === "admin_override";
  const teamAuthority = votes && authority?.kind === "team";
  const blocked = (o: ProjectOutcome) =>
    blockedBy.length > 0 && isForward(o.effect);
  const outcomeKey =
    chosenKey ?? hintedOutcome(criteria, ticked, outcomeHint) ?? "";
  const outcome =
    outcomes.find((o) => o.key === outcomeKey && !blocked(o)) ?? null;
  const passing = isForward(outcome?.effect);
  const unticked = criteria.filter((c) => !ticked[c.key]);
  const passesAnyway = explainUnticked && passing && unticked.length > 0;
  const rationaleRequired =
    outcome !== null &&
    (outcome.requires_rationale ||
      (rationaleUnlessPassing && !passing) ||
      passesAnyway);
  const needsStopText = outcome?.effect === "stop";
  const notProvided = (missing ?? []).map((item) => item.label);

  const still: string[] = [];
  if (!outcome) still.push("an outcome");
  if (rationaleRequired && !rationale.trim()) still.push("a rationale");
  if (needsStopText && !stopReason.trim()) still.push("a stop reason");
  if (needsStopText && !lesson.trim()) still.push("a lesson learned");
  if (needsBehalf && !behalfText.trim()) still.push("who it is recorded for");
  if (conditions.some((c) => !c.text.trim())) still.push("condition text");
  if (followUps.some((c) => !c.text.trim())) still.push("follow-up text");
  const valid = still.length === 0 && date !== "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || !outcome) return;
    const body: RecordDecisionBody = {
      outcome_key: outcome.key,
      decision_date: date,
      rationale: rationale.trim() || null,
    };
    if (attemptId) body.attempt_id = attemptId;
    if (authorityKey) body.authority_key = authorityKey;
    if (sessionId) body.session_id = sessionId;
    if (criteria.length > 0) {
      body.criteria_ticked = criteria
        .filter((c) => ticked[c.key])
        .map((c) => c.key);
    }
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
      {notProvided.length > 0 && (
        <p className={styles.warning}>Not provided: {joinNames(notProvided)}</p>
      )}
      {warning && <p className={styles.warning}>{warning}</p>}
      {decideAs.length > 1 && (
        <label className={styles.label}>
          {authorityLabel}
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
          {behalfLabel} (required)
          <input
            className="nd-input nd-input--md"
            value={behalfText}
            placeholder={behalfPlaceholder}
            onChange={(e) => setBehalfText(e.target.value)}
          />
        </label>
      )}
      {criteria.length > 0 && (
        <fieldset className={styles.outcomes}>
          <legend className="nd-field__label">Criteria</legend>
          {criteria.map((c) => (
            <label key={c.key} className={styles.outcome}>
              <input
                type="checkbox"
                checked={Boolean(ticked[c.key])}
                onChange={(e) =>
                  setTicked((t) => ({ ...t, [c.key]: e.target.checked }))
                }
              />
              <span>
                {c.label}
                {c.description && (
                  <span className={styles.effect}>{c.description}</span>
                )}
              </span>
            </label>
          ))}
          {unticked.length > 0 && (
            <span className={styles.note}>
              {unticked.length} of {criteria.length} criteria not ticked.
              {passesAnyway && " Explain in the rationale why it passes."}
            </span>
          )}
        </fieldset>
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
              name={`outcome-${attemptId ?? "record"}`}
              value={o.key}
              checked={outcomeKey === o.key && !blocked(o)}
              disabled={blocked(o)}
              onChange={() => setChosenKey(o.key)}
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
      {offerFollowUps && (
        <ItemRows label="Follow-up" items={followUps} onChange={setFollowUps} />
      )}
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
      {still.length > 0 && outcome && (
        <p className={styles.note}>Still needed: {still.join(", ")}.</p>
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
