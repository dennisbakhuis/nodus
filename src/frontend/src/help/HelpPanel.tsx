import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../shared/AuthContext";
import { useHelp } from "./HelpContext";
import { HelpMarkdown } from "./HelpMarkdown";
import { useHelpPage } from "./useHelpPage";
import { helpTitleForSlug, routeToHelp } from "./routeToHelp";

const HEADER_HEIGHT = 56;
const PANEL_WIDTH = 440;
const MOBILE_BREAKPOINT = 900;

function headingOf(markdown: string): string {
  const match = /^#\s+(.+)$/m.exec(markdown);
  return match?.[1]?.trim() ?? "Help";
}

function editedLine(name: string | null, updatedAt: string | null): string {
  const when = updatedAt
    ? new Date(updatedAt).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;
  const parts = ["Edited"];
  if (name) parts.push(`by ${name}`);
  if (when) parts.push(`on ${when}`);
  return parts.join(" ");
}

export function HelpPanel() {
  const { open, setOpen, triggerRef } = useHelp();
  const location = useLocation();
  const panelRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const openLocationKeyRef = useRef<string | null>(null);
  const wasOpenRef = useRef(false);

  const routed = routeToHelp(location.pathname, location.search);
  const [trail, setTrail] = useState<string[]>([]);
  const slug = trail[trail.length - 1] ?? routed.slug;
  const { isAdmin } = useAuth();
  const page = useHelpPage(slug);
  const source = page.markdown;
  const title =
    trail.length === 0
      ? routed.title
      : (helpTitleForSlug(slug) ?? headingOf(source));
  const backTitle =
    trail.length > 1
      ? (helpTitleForSlug(trail[trail.length - 2]!) ?? "previous page")
      : routed.title;

  const openHelpPage = useCallback((next: string) => {
    setTrail((current) => [...current, next]);
  }, []);

  useEffect(() => {
    setTrail([]);
  }, [location.key, open]);

  useEffect(() => {
    if (open) {
      if (openLocationKeyRef.current === null) {
        openLocationKeyRef.current = location.key;
      } else if (openLocationKeyRef.current !== location.key) {
        setOpen(false);
      }
    } else {
      openLocationKeyRef.current = null;
    }
  }, [open, location.key, setOpen]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, setOpen]);

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      const t = window.setTimeout(() => {
        closeBtnRef.current?.focus();
      }, 0);
      return () => window.clearTimeout(t);
    }
    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      triggerRef.current?.focus();
    }
    return undefined;
  }, [open, triggerRef]);

  if (!open) return null;

  return (
    <>
      <div
        className="help-panel__backdrop"
        aria-hidden="true"
        onClick={() => setOpen(false)}
        style={{
          position: "fixed",
          top: HEADER_HEIGHT,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "rgba(0, 0, 0, 0.45)",
          zIndex: "var(--z-modal, 1000)",
          display: "none",
        }}
      />
      <aside
        ref={panelRef}
        className="help-panel"
        role="dialog"
        aria-modal="false"
        aria-labelledby="help-panel-title"
        style={{
          position: "fixed",
          top: HEADER_HEIGHT,
          right: 0,
          height: `calc(100vh - ${HEADER_HEIGHT}px)`,
          width: PANEL_WIDTH,
          maxWidth: "100vw",
          backgroundColor: "var(--color-white)",
          boxShadow: "var(--shadow-panel)",
          borderLeft: "1px solid var(--color-border, #e5e5e5)",
          display: "flex",
          flexDirection: "column",
          zIndex: "var(--z-modal, 1000)",
          animation: "help-panel-slide-in 180ms ease-out",
        }}
      >
        <header
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "var(--space-4) var(--space-5)",
            backgroundColor: "var(--color-brand-dark-blue)",
            color: "var(--color-white)",
            flexShrink: 0,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h2
              id="help-panel-title"
              style={{
                fontSize: "var(--font-size-md)",
                fontWeight: "var(--font-weight-bold)",
                color: "var(--color-white)",
                margin: 0,
              }}
            >
              {title}
            </h2>
            {isAdmin && (
              <Link
                to={`/manage/help/${encodeURIComponent(slug)}`}
                style={{
                  color: "var(--color-white)",
                  fontSize: "var(--font-size-sm)",
                  textDecoration: "underline",
                }}
              >
                Edit this page
              </Link>
            )}
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close help"
            style={{
              background: "none",
              border: "none",
              color: "var(--color-white)",
              fontSize: "var(--font-size-xl)",
              cursor: "pointer",
              lineHeight: 1,
              width: 36,
              height: 36,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "var(--radius-md)",
              transition: "background-color var(--transition-fast)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor =
                "rgba(255, 255, 255, 0.15)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = "transparent";
            }}
          >
            ✕
          </button>
        </header>
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "var(--space-5) var(--space-5)",
          }}
        >
          {trail.length > 0 && (
            <button
              type="button"
              onClick={() => setTrail((current) => current.slice(0, -1))}
              style={{
                background: "none",
                border: "none",
                padding: 0,
                marginBottom: "var(--space-3)",
                color: "var(--color-brand-dark-blue)",
                textDecoration: "underline",
                cursor: "pointer",
                fontSize: "var(--font-size-sm)",
              }}
            >
              ← Back to {backTitle}
            </button>
          )}
          <HelpMarkdown source={source} onHelpLink={openHelpPage} />
          {page.source === "override" && (
            <p
              style={{
                marginTop: "var(--space-5)",
                color: "var(--color-muted-text)",
                fontSize: "var(--font-size-sm)",
              }}
            >
              {editedLine(page.updatedByName, page.updatedAt)}
            </p>
          )}
        </div>
      </aside>
      <style>{`
        @keyframes help-panel-slide-in {
          from { transform: translateX(100%); }
          to { transform: translateX(0); }
        }
        @media (max-width: ${MOBILE_BREAKPOINT}px) {
          .help-panel { width: 100vw !important; }
          .help-panel__backdrop { display: block !important; }
        }
      `}</style>
    </>
  );
}
