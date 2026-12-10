import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { Icon } from "../../shared/Icon";
import { Chip } from "../Chip";
import { InfoButton, InfoPanel, useInfo } from "../InfoToggle";
import {
  ErrorNote,
  errorText,
  formatDate,
  useAction,
  type SectionProps,
} from "../ProjectCommonSection";
import { FieldItem, FieldValueLine } from "../ProjectFieldsSection";
import type {
  CurrentStepView,
  PathItem,
  ProjectFieldView,
  StepDeliverable,
} from "../projectTypes";
import { updateProjectStep } from "../../api/funnel";
import {
  deliverableAnchor,
  fieldAnchor,
  fieldText,
  initialsOf,
  isFilled,
  stepAnchor,
  stepContents,
  type PhaseViewer,
} from "./pathModel";
import styles from "../ProjectPhase.module.css";

const LONG_DESCRIPTION = 140;

function isUrl(value: string): boolean {
  return /^https?:\/\//.test(value);
}

type StepItemProps = SectionProps & {
  item: PathItem;
  step: CurrentStepView;
  open: boolean;
  onToggle: () => void;
  viewer: PhaseViewer;
  readOnly: boolean;
  /** Field key to the key of the step that holds its input. */
  homes: Map<string, string>;
  stepLabels: Map<string, string>;
  needed: { fields: Set<string>; deliverables: Set<string> };
  onReveal: (id: string) => void;
};

function StepMark({ done }: { done: boolean }) {
  return (
    <span
      className={`${styles.mark} ${done ? styles.markDone : styles.markOpen}`}
      aria-hidden="true"
    >
      <Icon name={done ? "check" : "circle"} size={done ? 14 : 10} />
    </span>
  );
}

function ByLine({ step }: { step: CurrentStepView }) {
  const name = step.done_by_name;
  if (!step.done || !name) return null;
  const date = formatDate(step.done_at);
  return (
    <span
      className={styles.by}
      title={`Marked done by ${name}${date ? ` on ${date}` : ""}`}
    >
      {initialsOf(name)}
      {date ? ` · ${date}` : ""}
    </span>
  );
}

function DocChips({ step }: { step: CurrentStepView }) {
  const filled = step.deliverables.filter((d) =>
    isFilled(step.deliverable_values[d.key]),
  );
  if (filled.length === 0) return null;
  return (
    <span className={styles.docs}>
      {filled.map((d) => {
        const value = step.deliverable_values[d.key] ?? "";
        return isUrl(value) ? (
          <a
            key={d.key}
            className={styles.docChip}
            href={value}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="link" size={12} />
            {d.label}
          </a>
        ) : (
          <span key={d.key} className={styles.docChip} title={value}>
            {d.label}
          </span>
        );
      })}
    </span>
  );
}

/**
 * A document slot of a step: label, link or text input that saves on blur
 * and Enter, and the saved value with a Change button.
 */
export function DeliverableSlot({
  stepKey,
  saved,
  deliverable,
  readOnly,
  needed,
  detail,
  apply,
}: {
  stepKey: string;
  saved: string;
  deliverable: StepDeliverable;
  readOnly: boolean;
  needed: boolean;
} & SectionProps) {
  const anchor = deliverableAnchor(stepKey, deliverable.key);
  const inputId = `${anchor}-input`;
  const errorId = `${anchor}-error`;
  const info = useInfo(`${anchor}-about`);
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isLink = deliverable.kind === "link";
  const value = draft ?? saved;
  const showInput = !readOnly && (editing || !saved || draft !== null);

  async function save() {
    if (draft === null || draft.trim() === saved) {
      setDraft(null);
      setEditing(false);
      return;
    }
    const sent = draft;
    setSaving(true);
    setError(null);
    try {
      await apply(
        updateProjectStep(detail.identifier, stepKey, {
          deliverables: { [deliverable.key]: sent.trim() || null },
        }),
      );
      setDraft((d) => (d === sent ? null : d));
      setEditing(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      void save();
    }
    if (event.key === "Escape") {
      setDraft(null);
      setEditing(false);
      setError(null);
    }
  }

  const describedBy =
    [deliverable.description ? info.panelId : null, error ? errorId : null]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div id={anchor} className={styles.field}>
      <div className={styles.fieldHead}>
        {showInput ? (
          <label htmlFor={inputId} className={styles.fieldLabel}>
            {deliverable.label}
          </label>
        ) : (
          <span className={styles.fieldLabel}>{deliverable.label}</span>
        )}
        {deliverable.description && (
          <InfoButton info={info} label={deliverable.label} />
        )}
        {deliverable.template_url && (
          <a
            className={styles.template}
            href={deliverable.template_url}
            target="_blank"
            rel="noreferrer"
          >
            Template
          </a>
        )}
        {needed && !saved && <Chip tone="warning">Needed</Chip>}
        <span className={styles.saveState} aria-live="polite">
          {saving ? "Saving…" : ""}
        </span>
      </div>
      {showInput ? (
        <input
          id={inputId}
          className={styles.input}
          type={isLink ? "url" : "text"}
          placeholder={isLink ? "Paste a link" : undefined}
          autoFocus={editing}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          value={value}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={onKeyDown}
        />
      ) : saved ? (
        <span className={styles.slotValue}>
          {isUrl(saved) ? (
            <a href={saved} target="_blank" rel="noreferrer">
              {saved}
            </a>
          ) : (
            <span>{saved}</span>
          )}
          {!readOnly && (
            <button
              type="button"
              className={styles.textButton}
              aria-label={`Change ${deliverable.label}`}
              onClick={() => setEditing(true)}
            >
              Change
            </button>
          )}
        </span>
      ) : (
        <span className={styles.muted}>Not provided</span>
      )}
      {deliverable.description && (
        <InfoPanel info={info} text={deliverable.description} />
      )}
      {error && (
        <p id={errorId} role="alert" className={styles.fieldError}>
          {error}
        </p>
      )}
    </div>
  );
}

function About({ step }: { step: CurrentStepView }) {
  const info = useInfo(`${stepAnchor(step.key)}-about`);
  const description = step.description?.trim() ?? "";
  const help = step.help?.trim() ?? "";
  const more = Boolean(help) || description.length > LONG_DESCRIPTION;
  if (!description && !help) return null;
  return (
    <div className={styles.about}>
      <p className={styles.description}>
        <span className={info.open ? undefined : styles.clamp}>
          {description}
        </span>
        {more && <InfoButton info={info} label={step.label} />}
      </p>
      {help && <InfoPanel info={info} text={help} markdown />}
    </div>
  );
}

function Completion({
  step,
  filled,
  total,
  readOnly,
  busy,
  onSet,
}: {
  step: CurrentStepView;
  filled: number;
  total: number;
  readOnly: boolean;
  busy: boolean;
  onSet: (done: boolean) => void;
}) {
  const by = step.manual_by_name ?? step.done_by_name;
  const at = formatDate(step.manual_at ?? step.done_at);
  const note = step.done
    ? step.done_source === "manual" || step.manual === "done"
      ? `Marked done${by ? ` by ${by}` : ""}${at ? ` on ${at}` : ""}`
      : "Done: everything is filled in"
    : step.manual === "not_done"
      ? `Reopened${by ? ` by ${by}` : ""}${at ? ` on ${at}` : ""}`
      : `${filled} of ${total} filled in`;
  return (
    <p className={styles.completion}>
      <span className={styles.muted}>{note}</span>
      {!readOnly && (
        <button
          type="button"
          className={styles.textButton}
          disabled={busy}
          onClick={() => onSet(!step.done)}
        >
          {step.done ? "Reopen" : "Mark done anyway"}
        </button>
      )}
    </p>
  );
}

function FieldRef({
  field,
  value,
  homeId,
  homeLabel,
  onReveal,
}: {
  field: ProjectFieldView;
  value: unknown;
  homeId: string;
  homeLabel: string;
  onReveal: (id: string) => void;
}) {
  const follow = (event: MouseEvent) => {
    event.preventDefault();
    onReveal(homeId);
  };
  return (
    <p className={styles.fieldRef}>
      <FieldValueLine field={field} value={value}>
        {" · "}
        <a href={`#${homeId}`} onClick={follow}>
          at {homeLabel}
        </a>
      </FieldValueLine>
    </p>
  );
}

/** One line of evidence for a step: state, label, documents and values. */
function StepEvidence({
  item,
  step,
  detail,
  homes,
}: Pick<StepItemProps, "item" | "step" | "detail" | "homes">) {
  const values = step.fields
    .filter((key) => homes.get(key) === step.key)
    .map((key) => detail.fields.find((f) => f.key === key))
    .filter(
      (f): f is ProjectFieldView =>
        Boolean(f) && isFilled(detail.field_values[f!.key]),
    );
  return (
    <li
      id={stepAnchor(step.key)}
      className={`${styles.item} ${item.state === "later" ? styles.later : ""}`}
      data-state={item.state}
    >
      <div className={styles.itemHead}>
        <StepMark done={step.done} />
        <span className={styles.itemLabel}>
          {step.label}
          <span className={styles.srOnly}>
            {step.done ? " (done)" : " (not done)"}
          </span>
        </span>
        <DocChips step={step} />
        {values.map((field) => (
          <span key={field.key} className={styles.valueLine}>
            <span className={styles.valueLabel}>{field.label}:</span>{" "}
            {fieldText(field, detail.field_values[field.key])}
          </span>
        ))}
        <ByLine step={step} />
      </div>
    </li>
  );
}

/**
 * A step on the phase path. Closed it is one line: a check and its documents
 * when done, greyed with "after <checkpoint>" when it comes later. Open it
 * shows the short description, the step's own fields and document slots, and
 * how it counts as done. A step without fields or documents has a plain check
 * box instead.
 */
export function StepItem(props: StepItemProps) {
  const {
    item,
    step,
    open,
    onToggle,
    viewer,
    readOnly,
    homes,
    stepLabels,
    needed,
    onReveal,
    detail,
    apply,
  } = props;
  const { busy, error, run } = useAction();
  if (viewer !== "editor") return <StepEvidence {...props} />;
  const { filled, total } = stepContents(step, detail);
  const plain = total === 0;
  const anchor = stepAnchor(step.key);
  const bodyId = `${anchor}-body`;
  const setDone = (done: boolean) =>
    void run(() =>
      apply(updateProjectStep(detail.identifier, step.key, { done })),
    );
  const fields = step.fields
    .map((key) => detail.fields.find((f) => f.key === key))
    .filter((f): f is ProjectFieldView => Boolean(f));
  const classes = [
    styles.item,
    item.state === "later" ? styles.later : "",
    step.done ? styles.isDone : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li
      id={anchor}
      className={classes}
      data-state={item.state}
      data-current={item.state === "current" || undefined}
    >
      <div className={styles.itemHead}>
        {plain ? (
          <input
            type="checkbox"
            className={styles.check}
            aria-label={step.label}
            checked={step.done}
            disabled={readOnly || busy}
            onChange={(e) => setDone(e.target.checked)}
          />
        ) : (
          <StepMark done={step.done} />
        )}
        <button
          type="button"
          className={styles.itemToggle}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          {step.label}
          <span className={styles.srOnly}>
            {step.done ? " (done)" : " (not done)"}
          </span>
        </button>
        {step.done && <DocChips step={step} />}
        <ByLine step={step} />
        {item.state === "later" && item.after_checkpoint && (
          <span className={styles.after}>
            after {item.after_checkpoint.label}
          </span>
        )}
      </div>
      <div id={bodyId} className={styles.itemBody} hidden={!open}>
        <About step={step} />
        {fields.map((field) => {
          const home = homes.get(field.key);
          if (home && home !== step.key) {
            return (
              <FieldRef
                key={field.key}
                field={field}
                value={detail.field_values[field.key]}
                homeId={fieldAnchor(field.key)}
                homeLabel={stepLabels.get(home) ?? home}
                onReveal={onReveal}
              />
            );
          }
          return (
            <FieldItem
              key={field.key}
              field={field}
              detail={detail}
              apply={apply}
              readOnly={readOnly}
              needed={needed.fields.has(field.key)}
            />
          );
        })}
        {step.deliverables.map((d) => (
          <DeliverableSlot
            key={d.key}
            stepKey={step.key}
            saved={step.deliverable_values[d.key] ?? ""}
            deliverable={d}
            readOnly={readOnly}
            needed={needed.deliverables.has(`${step.key}:${d.key}`)}
            detail={detail}
            apply={apply}
          />
        ))}
        {!plain && (
          <Completion
            step={step}
            filled={filled}
            total={total}
            readOnly={readOnly}
            busy={busy}
            onSet={setDone}
          />
        )}
        <ErrorNote message={error} />
      </div>
    </li>
  );
}
