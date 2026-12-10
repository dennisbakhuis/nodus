import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Chip } from "./Chip";
import { InfoButton, InfoPanel, useInfo } from "./InfoToggle";
import { errorText, type SectionProps } from "./ProjectCommonSection";
import type { ProjectFieldView } from "./projectTypes";
import { patchProject } from "../api/funnel";
import { fieldAnchor, fieldText, isFilled } from "./phase/pathModel";
import styles from "./ProjectPhase.module.css";

/**
 * Count how many of the given fields have a value.
 *
 * Parameters
 * ----------
 * detail
 *     The project detail.
 * fieldKeys
 *     Keys of the fields to count.
 *
 * Returns
 * -------
 * object
 *     `filled` and `total` of the fields that exist on the project.
 */
export function countFields(
  detail: SectionProps["detail"],
  fieldKeys: string[],
): { filled: number; total: number } {
  const fields = detail.fields.filter((f) => fieldKeys.includes(f.key));
  const filled = fields.filter((f) =>
    isFilled(detail.field_values[f.key]),
  ).length;
  return { filled, total: fields.length };
}

function asText(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function asList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function toPayload(field: ProjectFieldView, value: unknown): unknown {
  switch (field.type) {
    case "number": {
      const text = asText(value).trim();
      return text === "" ? null : Number(text);
    }
    case "boolean":
      return value === true;
    case "multi_select": {
      const list = asList(value);
      return list.length > 0 ? list : null;
    }
    default: {
      const text = asText(value).trim();
      return text === "" ? null : text;
    }
  }
}

function samePayload(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

type SaveState = "idle" | "saving" | "saved" | "error";

const pendingSaves = new Map<string, Promise<unknown>>();

/**
 * Run the field saves of one project one after another, so their answers
 * arrive in the order the saves were made.
 *
 * Parameters
 * ----------
 * identifier
 *     The project identifier.
 * task
 *     Starts the save.
 */
export function queueFieldSave<T>(
  identifier: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = pendingSaves.get(identifier) ?? Promise.resolve();
  const result = previous.then(task);
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  pendingSaves.set(identifier, settled);
  void settled.then(() => {
    if (pendingSaves.get(identifier) === settled) {
      pendingSaves.delete(identifier);
    }
  });
  return result;
}

type FieldItemProps = SectionProps & {
  field: ProjectFieldView;
  readOnly: boolean;
  /** Show the "Needed" chip beside the label. */
  needed?: boolean;
};

/**
 * One field with its label, help and input; saves on blur and Enter, and on
 * change for choices and check boxes. Saves of one project run one after
 * another. A failed save keeps what the user typed and shows the error under
 * the input.
 */
export function FieldItem({
  field,
  detail,
  apply,
  readOnly,
  needed = false,
}: FieldItemProps) {
  const anchor = fieldAnchor(field.key);
  const inputId = `${anchor}-input`;
  const errorId = `${anchor}-error`;
  const info = useInfo(`${anchor}-help`);
  const [draft, setDraft] = useState<{ value: unknown } | null>(null);
  const [state, setState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const stored = detail.field_values[field.key];
  const value = draft ? draft.value : stored;

  async function save(next: { value: unknown }) {
    const payload = toPayload(field, next.value);
    if (samePayload(payload, toPayload(field, stored))) {
      setDraft((d) => (d === next ? null : d));
      return;
    }
    setState("saving");
    setError(null);
    try {
      await apply(
        queueFieldSave(detail.identifier, () =>
          patchProject(detail.identifier, {
            field_values: { [field.key]: payload },
          }),
        ),
      );
      setDraft((d) => (d === next ? null : d));
      setState("saved");
    } catch (e) {
      setError(errorText(e));
      setState("error");
    }
  }

  function edit(next: unknown) {
    const entry = { value: next };
    setDraft(entry);
    if (state === "saved") setState("idle");
    return entry;
  }

  function editAndSave(next: unknown) {
    void save(edit(next));
  }

  function onBlur() {
    if (draft) void save(draft);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && draft) {
      event.preventDefault();
      void save(draft);
    }
  }

  const describedBy =
    [field.help ? info.panelId : null, error ? errorId : null]
      .filter(Boolean)
      .join(" ") || undefined;
  const placeholder = field.example ?? undefined;
  const status =
    state === "saving" ? "Saving…" : state === "saved" ? "Saved" : "";

  const marks = (
    <>
      {field.help && <InfoButton info={info} label={field.label} />}
      {needed && !isFilled(value) && <Chip tone="warning">Needed</Chip>}
      <span className={styles.saveState} aria-live="polite">
        {status}
      </span>
    </>
  );

  let control;
  switch (field.type) {
    case "long_text":
      control = (
        <textarea
          id={inputId}
          className={styles.textarea}
          rows={3}
          disabled={readOnly}
          placeholder={placeholder}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          value={asText(value)}
          onChange={(e) => edit(e.target.value)}
          onBlur={onBlur}
        />
      );
      break;
    case "select":
      control = (
        <select
          id={inputId}
          className="nd-input nd-input--md"
          disabled={readOnly}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          value={asText(value)}
          onChange={(e) => editAndSave(e.target.value)}
        >
          <option value="">Not set</option>
          {field.options.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
      );
      break;
    case "multi_select":
    case "boolean":
      control = null;
      break;
    default: {
      const type =
        field.type === "number"
          ? "number"
          : field.type === "date"
            ? "date"
            : field.type === "url"
              ? "url"
              : "text";
      control = (
        <input
          id={inputId}
          className={styles.input}
          type={type}
          disabled={readOnly}
          placeholder={placeholder}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          value={asText(value)}
          onChange={(e) => edit(e.target.value)}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
        />
      );
    }
  }

  const tail = (
    <>
      {field.help && <InfoPanel info={info} text={field.help} />}
      {error && (
        <p id={errorId} role="alert" className={styles.fieldError}>
          {error}
        </p>
      )}
    </>
  );

  if (field.type === "multi_select") {
    const chosen = asList(value);
    return (
      <fieldset
        id={anchor}
        className={`${styles.field} ${styles.fieldset}`}
        aria-describedby={describedBy}
      >
        <legend className={styles.fieldLabel}>{field.label}</legend>
        <div className={styles.fieldHead}>{marks}</div>
        <div className={styles.choices}>
          {field.options.map((o) => (
            <label key={o.key} className={styles.choiceLine}>
              <input
                type="checkbox"
                disabled={readOnly}
                checked={chosen.includes(o.key)}
                onChange={(e) =>
                  editAndSave(
                    e.target.checked
                      ? [...chosen, o.key]
                      : chosen.filter((k) => k !== o.key),
                  )
                }
              />
              {o.label}
            </label>
          ))}
        </div>
        {tail}
      </fieldset>
    );
  }

  if (field.type === "boolean") {
    return (
      <div id={anchor} className={styles.field}>
        <div className={styles.fieldHead}>
          <input
            id={inputId}
            type="checkbox"
            className={styles.check}
            disabled={readOnly}
            aria-describedby={describedBy}
            checked={value === true}
            onChange={(e) => editAndSave(e.target.checked)}
          />
          <label htmlFor={inputId} className={styles.fieldLabel}>
            {field.label}
          </label>
          {marks}
        </div>
        {tail}
      </div>
    );
  }

  return (
    <div id={anchor} className={styles.field}>
      <div className={styles.fieldHead}>
        <label htmlFor={inputId} className={styles.fieldLabel}>
          {field.label}
        </label>
        {marks}
      </div>
      {control}
      {tail}
    </div>
  );
}

/**
 * A field's value as one line of text, for viewers who do not edit and for a
 * field whose input sits at another step.
 */
export function FieldValueLine({
  field,
  value,
  children,
}: {
  field: ProjectFieldView;
  value: unknown;
  children?: ReactNode;
}) {
  const text = fieldText(field, value);
  return (
    <span className={styles.valueLine}>
      <span className={styles.valueLabel}>{field.label}:</span>{" "}
      {text || <span className={styles.muted}>not filled in yet</span>}
      {children}
    </span>
  );
}

type Props = SectionProps & {
  fieldKeys: string[];
  readOnly: boolean;
  /** Keys of fields to mark "Needed". */
  needed?: Set<string>;
  /** @deprecated The fields save on their own; kept for callers. */
  showTitle?: boolean;
};

/** A group of fields as typed inputs, each saving on its own. */
export function ProjectFieldsSection({
  detail,
  apply,
  fieldKeys,
  readOnly,
  needed,
}: Props) {
  const fields = fieldKeys
    .map((key) => detail.fields.find((f) => f.key === key))
    .filter((f): f is ProjectFieldView => Boolean(f));
  if (fields.length === 0) return null;
  return (
    <div className={styles.fields}>
      {fields.map((field) => (
        <FieldItem
          key={field.key}
          field={field}
          detail={detail}
          apply={apply}
          readOnly={readOnly}
          needed={needed?.has(field.key)}
        />
      ))}
    </div>
  );
}
