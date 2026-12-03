import type { ReactNode } from "react";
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
        background: "var(--color-white)",
        borderRight: "1px solid var(--color-ring-boundary)",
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
          style={{
            position: "absolute",
            top: "var(--space-3)",
            right: -12,
            width: 24,
            height: 24,
            borderRadius: "50%",
            background: "var(--color-white)",
            border: "1px solid var(--color-ring-boundary)",
            color: "var(--color-muted-text)",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: "var(--font-size-sm)",
            lineHeight: 1,
            padding: 0,
            zIndex: 2,
            boxShadow: "var(--shadow-sm)",
          }}
        >
          «
        </button>
      )}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-3)",
          padding: "var(--space-3) var(--space-3)",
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
        minHeight: 18,
      }}
    >
      <span
        style={{
          fontSize: "13px",
          fontWeight: "var(--font-weight-bold)",
          color: "var(--color-dark-text)",
          textTransform: "uppercase",
          letterSpacing: "0.06em",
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
            style={{
              background: "transparent",
              border: "1px solid var(--color-ring-boundary)",
              borderRadius: 4,
              padding: "1px 6px",
              fontSize: 10,
              color: "var(--color-muted-text)",
              cursor: "pointer",
              fontFamily: "var(--font-family)",
            }}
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
      style={{
        background: "var(--color-white)",
        border: "1px solid var(--color-ring-boundary)",
        borderRadius: "6px",
        width: 18,
        height: 18,
        padding: 0,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: "11px",
        lineHeight: 1,
        color: "var(--color-muted-text)",
        cursor: "pointer",
        fontFamily: "var(--font-family)",
        flexShrink: 0,
      }}
    >
      ↺
    </button>
  );
}

/** Uppercase caption for a sidebar section. */
export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <span
      style={{
        fontSize: "10px",
        fontWeight: "var(--font-weight-bold)",
        color: "var(--color-muted-text)",
        textTransform: "uppercase",
        letterSpacing: "0.05em",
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
        background: "var(--color-ring-boundary)",
        flexShrink: 0,
      }}
    />
  );
}
