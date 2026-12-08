import { type InputHTMLAttributes, useId } from "react";

type Props = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string;
};

export function Input({
  label,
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
      <input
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
          cursor: disabled ? "not-allowed" : "text",
          transition: "border-color var(--transition-fast)",
          width: "100%",
          ...style,
        }}
        onFocus={(e) => {
          e.currentTarget.style.borderColor =
            error != null ? "var(--color-danger)" : "var(--brand-link)";
          rest.onFocus?.(e);
        }}
        onBlur={(e) => {
          e.currentTarget.style.borderColor =
            error != null
              ? "var(--color-danger)"
              : "var(--neutral-rule-control)";
          rest.onBlur?.(e);
        }}
      />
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
