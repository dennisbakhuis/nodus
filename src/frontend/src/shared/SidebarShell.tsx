import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useInRouterContext, useLocation } from "react-router-dom";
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

const NARROW_QUERY = "(max-width: 700px)";
const HEADER_HEIGHT = 56;

function useNarrowViewport(): boolean {
  const [narrow, setNarrow] = useState(
    () =>
      typeof window !== "undefined" &&
      !!window.matchMedia &&
      window.matchMedia(NARROW_QUERY).matches,
  );
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(NARROW_QUERY);
    setNarrow(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setNarrow(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return narrow;
}

/** Calls `onNavigate` when the route path changes after mounting. */
function CloseOnNavigate({ onNavigate }: { onNavigate: () => void }) {
  const { pathname } = useLocation();
  const first = useRef(pathname);
  useEffect(() => {
    if (pathname !== first.current) onNavigate();
  }, [pathname, onNavigate]);
  return null;
}

/**
 * Resizable sidebar frame: bordered column, optional collapse bubble, scroll
 * area for the filter content, footer link and drag handle. On a narrow
 * screen it folds to a slim rail with one button that opens the same content
 * as an overlay.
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
  const narrow = useNarrowViewport();
  const [overlayOpen, setOverlayOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const inRouter = useInRouterContext();
  const overlay = narrow && overlayOpen;

  useEffect(() => {
    setOverlayOpen(false);
  }, [narrow]);

  useEffect(() => {
    if (!overlay) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && panelRef.current?.contains(target)) return;
      if (target && openButtonRef.current?.contains(target)) return;
      setOverlayOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOverlayOpen(false);
      openButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [overlay]);

  const hide = narrow
    ? () => {
        setOverlayOpen(false);
        openButtonRef.current?.focus();
      }
    : onCollapse;

  return (
    <aside
      data-narrow={narrow ? "true" : undefined}
      style={{
        width: narrow ? undefined : width,
        flexShrink: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: narrow ? "flex-start" : undefined,
        padding: narrow ? "var(--space-2) 6px" : undefined,
        background: "var(--neutral-page)",
        borderRight: "var(--rule)",
        // visible (not hidden) so the floating collapse bubble can straddle the
        // right border; the inner scroll container handles its own overflow.
        overflow: "visible",
        fontFamily: "var(--font-family)",
        position: "relative",
      }}
    >
      {narrow && (
        <button
          ref={openButtonRef}
          type="button"
          onClick={() => setOverlayOpen((o) => !o)}
          aria-label="Show sidebar"
          title="Show sidebar"
          aria-expanded={overlayOpen}
          aria-controls={panelId}
          className="nd-icon-btn"
        >
          <Icon name="panel-left" size={16} />
        </button>
      )}
      {overlay && inRouter && (
        <CloseOnNavigate onNavigate={() => setOverlayOpen(false)} />
      )}
      {overlay && (
        <div
          aria-hidden="true"
          style={{
            position: "fixed",
            inset: `${HEADER_HEIGHT}px 0 0 0`,
            background: "var(--neutral-scrim)",
            zIndex: "calc(var(--z-dropdown) - 2)",
          }}
        />
      )}
      <div
        ref={panelRef}
        id={panelId}
        style={
          narrow
            ? {
                display: overlayOpen ? "flex" : "none",
                flexDirection: "column",
                position: "fixed",
                top: HEADER_HEIGHT,
                left: 0,
                bottom: 0,
                width: "min(320px, calc(100vw - 56px))",
                background: "var(--neutral-page)",
                borderRight: "var(--rule)",
                boxShadow: "var(--shadow-float)",
                zIndex: "calc(var(--z-dropdown) - 2)",
              }
            : {
                display: "flex",
                flexDirection: "column",
                flex: 1,
                minHeight: 0,
              }
        }
      >
        {hide && (
          <button
            type="button"
            onClick={hide}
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
      </div>

      {!narrow && (
        <ResizeHandle onPointerDown={onPointerDown} onDoubleClick={reset} />
      )}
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
