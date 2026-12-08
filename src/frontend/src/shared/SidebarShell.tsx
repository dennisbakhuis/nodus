import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { NodusFooterLink } from "./NodusFooterLink";
import { ResizeHandle, useResizableWidth } from "./useResizableWidth";

export type SidebarShellProps = {
  /** localStorage key under which the dragged width is remembered. */
  widthStorageKey: string;
  minWidth?: number;
  maxWidth?: number;
  initialWidth?: number;
  /** When provided, render a collapse control that hides the sidebar. */
  onCollapse?: () => void;
  children: ReactNode;
};

/**
 * Resizable sidebar frame: bordered column, optional collapse bubble, scroll
 * area for the filter content, footer link and drag handle.
 */
export function SidebarShell({
  widthStorageKey,
  minWidth = 180,
  maxWidth = 420,
  initialWidth = 200,
  onCollapse,
  children,
}: SidebarShellProps) {
  const { width, onPointerDown, reset } = useResizableWidth(widthStorageKey, {
    min: minWidth,
    max: maxWidth,
    initial: initialWidth,
  });

  return (
    <aside
      style={{
        width,
        flexShrink: 0,
        display: "flex",
        flexDirection: "column",
        background: "var(--neutral-page)",
        borderRight: "var(--rule)",
        // visible (not hidden) so the floating collapse bubble can straddle the
        // right border; the inner scroll container handles its own overflow.
        overflow: "visible",
        fontFamily: "var(--font-family)",
        position: "relative",
      }}
    >
      {onCollapse && (
        <button
          type="button"
          onClick={onCollapse}
          aria-label="Hide sidebar"
          title="Hide sidebar"
          className="nd-icon-btn"
          style={{
            position: "absolute",
            top: 18,
            right: -12,
            width: 24,
            height: 24,
            borderRadius: "var(--radius-round)",
            borderColor: "var(--neutral-hairline)",
            color: "var(--neutral-ink-muted)",
            zIndex: 2,
          }}
        >
          <Icon name="chevron-left" size={12} />
        </button>
      )}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-1)",
          padding: "var(--space-4)",
        }}
      >
        {children}
      </div>
      <NodusFooterLink />

      <ResizeHandle onPointerDown={onPointerDown} onDoubleClick={reset} />
    </aside>
  );
}

/** The "Filters" heading with an optional "reset all" affordance. */
export function FiltersHeader({ onReset }: { onReset?: () => void }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "var(--space-2)",
        minHeight: 22,
        marginBottom: "var(--space-2)",
      }}
    >
      <span
        style={{
          fontSize: "var(--font-size-body)",
          fontWeight: "var(--font-weight-semibold)",
          color: "var(--neutral-ink)",
        }}
      >
        Filters
      </span>
      {onReset && (
        <ResetButton onClick={onReset} aria-label="Reset all filters" />
      )}
    </div>
  );
}

/** A section title with an optional reset button and extra action. */
export function SectionHeader({
  label,
  onReset,
  resetLabel,
  rightAction,
}: {
  label: string;
  onReset?: () => void;
  resetLabel: string;
  rightAction?: { label: string; onClick: () => void };
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "var(--space-2)",
      }}
    >
      <SectionLabel>{label}</SectionLabel>
      <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
        {rightAction && (
          <button
            onClick={rightAction.onClick}
            type="button"
            className="nd-action"
            style={{ fontSize: "var(--font-size-xs)" }}
          >
            {rightAction.label}
          </button>
        )}
        {onReset && <ResetButton onClick={onReset} aria-label={resetLabel} />}
      </div>
    </div>
  );
}

/** Small circular-arrow button used to reset a section or all filters. */
export function ResetButton({
  onClick,
  "aria-label": ariaLabel,
}: {
  onClick: () => void;
  "aria-label": string;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={ariaLabel}
      title={ariaLabel}
      className="nd-icon-btn nd-icon-btn--bare"
      style={{ width: 22, height: 22 }}
    >
      <Icon name="reset" size={13} />
    </button>
  );
}

/** Caption for a sidebar section. */
export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <span
      style={{
        fontSize: "var(--type-label)",
        fontWeight: "var(--font-weight-semibold)",
        color: "var(--neutral-ink)",
        lineHeight: "20px",
      }}
    >
      {children}
    </span>
  );
}

/** Thin horizontal divider between sidebar sections. */
export function Hr() {
  return (
    <div
      aria-hidden="true"
      style={{
        height: 1,
        background: "var(--color-rule)",
        flexShrink: 0,
        margin: "14px 0 10px",
      }}
    />
  );
}
