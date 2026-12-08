import { type SelectHTMLAttributes, useId } from "react";

type Option = {
  value: string;
  label: string;
};

type Props = SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  options: Option[];
  error?: string;
};

export function Select({
  label,
  options,
  error,
  disabled,
  id: idProp,
  style,
  ...rest
}: Props) {
  const generatedId = useId();
  const id = idProp ?? generatedId;
  const errorId = `${id}-error`;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-1)",
      }}
    >
      <label
        htmlFor={id}
        style={{
          fontSize: "var(--font-size-sm)",
          fontWeight: "var(--font-weight-medium)",
          color: disabled ? "var(--neutral-ink-muted)" : "var(--neutral-ink)",
        }}
      >
        {label}
      </label>
      <select
        {...rest}
        id={id}
        disabled={disabled}
        aria-invalid={error != null ? true : undefined}
        aria-describedby={error != null ? errorId : undefined}
        style={{
          height: "36px",
          padding: "0 var(--space-3)",
          border: `1px solid ${error != null ? "var(--color-danger)" : "var(--neutral-rule-control)"}`,
          borderRadius: "var(--radius-md)",
          fontSize: "var(--font-size-body)",
          color: "var(--neutral-ink)",
          backgroundColor: disabled
            ? "var(--neutral-disabled-bg)"
            : "var(--neutral-page)",
          cursor: disabled ? "not-allowed" : "pointer",
          appearance: "none",
          backgroundImage: "var(--icon-select-chevron)",
          backgroundRepeat: "no-repeat",
          backgroundPosition: "right var(--space-3) center",
          backgroundSize: "12px 12px",
          paddingRight: "var(--space-8)",
          width: "100%",
          ...style,
        }}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {error != null && (
        <span
          id={errorId}
          role="alert"
          style={{
            fontSize: "var(--font-size-sm)",
            color: "var(--color-danger)",
          }}
        >
          {error}
        </span>
      )}
    </div>
  );
}
