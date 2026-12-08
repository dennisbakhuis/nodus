import { useState, type FormEvent } from "react";
import { Button } from "../shared/Button";
import {
  ErrorNote,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import type { ProjectFieldView } from "./projectTypes";
import { patchProject } from "../api/funnel";
import styles from "./ProjectPage.module.css";
import phaseStyles from "./ProjectPhase.module.css";

type Props = SectionProps & {
  fieldKeys: string[];
  readOnly: boolean;
  showTitle?: boolean;
};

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
  const filled = fields.filter((f) => {
    const value = detail.field_values[f.key];
    if (Array.isArray(value)) return value.length > 0;
    return value !== null && value !== undefined && value !== "";
  }).length;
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

function FieldInput({
  field,
  value,
  disabled,
  onChange,
}: {
  field: ProjectFieldView;
  value: unknown;
  disabled: boolean;
  onChange: (value: unknown) => void;
}) {
  const label = field.label;
  switch (field.type) {
    case "long_text":
      return (
        <label className={styles.label}>
          {label}
          <textarea
            className={styles.input}
            rows={3}
            disabled={disabled}
            value={asText(value)}
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
      );
    case "select":
      return (
        <label className={styles.label}>
          {label}
          <select
            className="nd-input nd-input--md"
            disabled={disabled}
            value={asText(value)}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">Not set</option>
            {field.options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      );
    case "multi_select": {
      const chosen = asList(value);
      return (
        <fieldset className={styles.outcomes}>
          <legend className="nd-field__label">{label}</legend>
          {field.options.map((o) => (
            <label key={o.key} className={styles.outcome}>
              <input
                type="checkbox"
                disabled={disabled}
                checked={chosen.includes(o.key)}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? [...chosen, o.key]
                      : chosen.filter((k) => k !== o.key),
                  )
                }
              />
              {o.label}
            </label>
          ))}
        </fieldset>
      );
    }
    case "boolean":
      return (
        <label className={styles.outcome}>
          <input
            type="checkbox"
            disabled={disabled}
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
          {label}
        </label>
      );
    default: {
      const type =
        field.type === "number"
          ? "number"
          : field.type === "date"
            ? "date"
            : field.type === "url"
              ? "url"
              : "text";
      return (
        <label className={styles.label}>
          {label}
          <input
            className={styles.input}
            type={type}
            disabled={disabled}
            value={asText(value)}
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
      );
    }
  }
}

/** The phase's fields as typed inputs, saved together through the project patch. */
export function ProjectFieldsSection({
  detail,
  apply,
  fieldKeys,
  readOnly,
  showTitle = true,
}: Props) {
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const { busy, error, run } = useAction();
  const fields = detail.fields.filter((f) => fieldKeys.includes(f.key));
  if (fields.length === 0) return null;
  const dirtyKeys = Object.keys(draft);

  async function save(event: FormEvent) {
    event.preventDefault();
    const values: Record<string, unknown> = {};
    for (const field of fields) {
      if (field.key in draft) {
        values[field.key] = toPayload(field, draft[field.key]);
      }
    }
    const ok = await run(() =>
      apply(patchProject(detail.identifier, { field_values: values })),
    );
    if (ok) setDraft({});
  }

  return (
    <form className={styles.form} style={{ maxWidth: "none" }} onSubmit={save}>
      {showTitle && <strong>Fields for this phase</strong>}
      <div className={styles.formGrid}>
        {fields.map((field) => (
          <div key={field.key} className={phaseStyles.capped}>
            <FieldInput
              field={field}
              disabled={readOnly}
              value={
                field.key in draft
                  ? draft[field.key]
                  : detail.field_values[field.key]
              }
              onChange={(value) =>
                setDraft((d) => ({ ...d, [field.key]: value }))
              }
            />
            {field.help && <span className={styles.note}>{field.help}</span>}
            {field.missing && (
              <span className={styles.warning} style={{ display: "block" }}>
                {field.label} is still needed.
              </span>
            )}
          </div>
        ))}
      </div>
      <ErrorNote message={error} />
      {!readOnly && (
        <div>
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={busy || dirtyKeys.length === 0}
          >
            Save fields
          </Button>
        </div>
      )}
    </form>
  );
}
