import { type ReactNode, type CSSProperties } from "react";
import { Icon } from "./Icon";

export type ChipVariant = "tag" | "filter";

type Props = {
  children: ReactNode;
  onRemove?: () => void;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  style?: CSSProperties;
  /**
   * `tag` (default) — bordered pill used for alias / category badges inside
   * topic detail. Slightly larger, used in flowing text.
   *
   * `filter` — compact filter-rail chip used by the radar's Sidebar /
   * FilterBar. Smaller, no border, button element. Single source of truth
   * for all filter chips across the app.
   */
  variant?: ChipVariant;
  /**
   * Optional inactive-state overrides for filter variant — used when a
   * segment chip should match its segment's brand color when not pressed.
   */
  inactiveBg?: string;
  inactiveText?: string;
};

const TAG_STYLE: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "var(--space-1)",
  padding: "var(--space-1) var(--space-3)",
  borderRadius: "var(--radius-md)",
  fontSize: "var(--font-size-sm)",
  fontWeight: "var(--font-weight-medium)",
  border: "1px solid var(--neutral-control-border)",
  userSelect: "none",
  whiteSpace: "nowrap",
};

export function Chip({
  children,
  onRemove,
  onClick,
  active,
  disabled,
  ariaLabel,
  style,
  variant = "tag",
  inactiveBg,
  inactiveText,
}: Props) {
  const isInteractive = onClick != null || onRemove != null;
  if (variant === "filter") {
    // Filter variant renders as a real <button> for native focus handling.
    return (
      <button
        type="button"
        className="nd-option"
        onClick={!disabled ? onClick : undefined}
        aria-pressed={onClick != null ? active : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        style={style}
      >
        <span
          aria-hidden="true"
          className="nd-option__box"
          style={
            !active && inactiveText
              ? { borderColor: inactiveText, background: inactiveBg }
              : undefined
          }
        >
          <Icon name="check" size={11} style={{ strokeWidth: 2.25 }} />
        </span>
        {children}
      </button>
    );
  }

  return (
    <span
      role={onClick != null ? "button" : undefined}
      tabIndex={onClick != null && !disabled ? 0 : undefined}
      aria-label={ariaLabel}
      aria-pressed={onClick != null ? active : undefined}
      onClick={!disabled ? onClick : undefined}
      onKeyDown={
        onClick != null && !disabled
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      style={{
        ...TAG_STYLE,
        backgroundColor: active
          ? "var(--brand-primary)"
          : "var(--neutral-page)",
        color: active ? "var(--brand-on-primary)" : "var(--neutral-ink)",
        cursor: disabled
          ? "not-allowed"
          : isInteractive
            ? "pointer"
            : "default",
        opacity: disabled ? 0.5 : 1,
        ...style,
      }}
    >
      {children}
      {onRemove != null && (
        <button
          type="button"
          aria-label="Remove"
          onClick={(e) => {
            e.stopPropagation();
            if (!disabled) onRemove();
          }}
          disabled={disabled}
          style={{
            background: "none",
            border: "none",
            cursor: disabled ? "not-allowed" : "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 0,
            marginLeft: "2px",
            lineHeight: 1,
            color: "inherit",
          }}
        >
          <Icon name="close" size={12} />
        </button>
      )}
    </span>
  );
}
