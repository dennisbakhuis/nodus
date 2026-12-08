import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./Button";
import { Icon } from "./Icon";

type Props = {
  children: ReactNode;
  /** Render-prop fallback so callers can theme the recovery card. */
  fallback?: (error: Error, reset: () => void) => ReactNode;
  /** Reset key — when it changes, error state clears. Used by route-level
   * boundaries to recover automatically on navigation. */
  resetKey?: string | number;
  /** Logical name for the boundary, used in dev console output. */
  name?: string;
};

type State = {
  error: Error | null;
};

/**
 * React error boundary.
 *
 * Catches throws inside ``RadarView`` and other heavy components, logs
 * them, and renders a small recovery card with "Try again" and "Reload
 * page" actions instead of blanking the entire page.
 *
 * Two boundaries are wired in App.tsx:
 *
 * 1. A top-level one inside ``<Layout>`` — last-resort safety net.
 * 2. A route-level one inside ``<Routes>`` keyed on the current pathname,
 *    so a render error on /manage/users stays scoped to that route and
 *    auto-resets when the user navigates away.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const where = this.props.name ?? "(unnamed)";
    console.error(
      `ErrorBoundary[${where}] caught:`,
      error,
      "\nComponent stack:",
      info.componentStack,
    );
  }

  componentDidUpdate(prev: Props): void {
    if (
      this.state.error !== null &&
      prev.resetKey !== this.props.resetKey &&
      this.props.resetKey !== undefined
    ) {
      // Auto-reset when the resetKey changes — typically a route change.
      this.setState({ error: null });
    }
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;

    if (this.props.fallback !== undefined) {
      return this.props.fallback(error, this.reset);
    }

    return <DefaultFallback error={error} onReset={this.reset} />;
  }
}

function DefaultFallback({
  error,
  onReset,
}: {
  error: Error;
  onReset: () => void;
}) {
  return (
    <div
      role="alert"
      style={{
        margin: "var(--space-8) auto",
        maxWidth: 560,
        padding: "0 var(--space-4)",
      }}
    >
      <h2 className="nd-section-title">Something went wrong</h2>
      <p
        style={{
          margin: "var(--space-2) 0 var(--space-3)",
          color: "var(--neutral-ink)",
          fontSize: "var(--type-body)",
        }}
      >
        The page couldn't render. Try the button below; if it keeps happening,
        reload the browser tab and report the error to the radar team.
      </p>
      <details
        className="nd-disclosure"
        style={{
          marginBottom: "var(--space-4)",
          fontSize: "var(--type-label)",
          color: "var(--neutral-ink-muted)",
        }}
      >
        <summary
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "var(--space-1)",
            borderRadius: "var(--radius-sm)",
          }}
        >
          <Icon name="chevron-right" size={12} className="nd-chevron" />
          Technical details
        </summary>
        <pre
          className="nd-mono"
          style={{
            marginTop: "var(--space-2)",
            padding: "var(--space-3)",
            background: "var(--surface-code)",
            borderRadius: "var(--radius-md)",
            overflow: "auto",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {error.name}: {error.message}
          {error.stack !== undefined ? "\n\n" + error.stack : ""}
        </pre>
      </details>
      <div style={{ display: "flex", gap: "var(--space-2)" }}>
        <Button type="button" onClick={onReset}>
          Try again
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            window.location.reload();
          }}
        >
          Reload page
        </Button>
      </div>
    </div>
  );
}
