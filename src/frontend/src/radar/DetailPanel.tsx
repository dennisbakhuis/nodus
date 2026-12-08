import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { RadarEntry, RadarData, TechnologyRelation } from "./types";
import { getTopic } from "../api/client";
import { listMovements } from "../manage/api";
import { HeroImage } from "./HeroImage";
import { TopicView } from "../topic-detail/TopicView";
import type { TopicDetailNested } from "../topic-detail/types";
import { Link } from "react-router-dom";
import { useAuth } from "../shared/AuthContext";
import { useFunnelAccess } from "../shared/CapabilityRoute";
import { MovementIndicator } from "../shared/MovementIndicator";
import { RingBadge } from "../shared/RingBadge";
import { Icon } from "../shared/Icon";
import { themeByKey } from "./segmentThemes";
import { funnelViewPath } from "../funnel/paths";

type Props = {
  entry: RadarEntry | null;
  data: RadarData;
  relations: TechnologyRelation[];
  onClose: () => void;
  onNavigate: (entry: RadarEntry) => void;
  onExpand?: () => void;
  disabled?: boolean;
  /**
   * Whether selecting an entry rewrites the address bar to `<basePath>/<slug>`.
   *
   * The rewrite replaces the entire URL, query string included, so any surface
   * that keeps its own view state in search params must opt out and own its
   * URL itself rather than have it silently discarded here.
   */
  syncUrl?: boolean;
  /** Route prefix used when `syncUrl` is on. */
  basePath?: string;
  /**
   * How the address bar is updated when `syncUrl` is on.
   *
   * `"replace"` (the default) overwrites the current history entry, which is
   * what in-radar selection wants. `"push"` adds an entry so the browser Back
   * button returns to the page the reader came from; opt in when opening a
   * detail from a cross-link on another page.
   */
  historyMode?: DetailHistoryMode;
  /**
   * Extra content above the factsheet.
   *
   * The tree uses it for a group profile: a technology that also heads a
   * family has two things to say, and the factsheet only says one of them.
   */
  extraSection?: ReactNode;
};

export type DetailHistoryMode = "replace" | "push";

/** Write `url` to the address bar, replacing or pushing a history entry. */
export function writeDetailUrl(
  url: string,
  mode: DetailHistoryMode = "replace",
): void {
  if (mode === "push") window.history.pushState({}, "", url);
  else window.history.replaceState({}, "", url);
}

type MovementEvent = {
  id: string;
  event_type: string;
  from_value: string | null;
  to_value: string | null;
  rationale: string;
  timestamp: string;
};

export function DetailPanel({
  entry,
  data,
  relations,
  onClose,
  onNavigate,
  onExpand,
  disabled = false,
  syncUrl = true,
  basePath = "/radar",
  historyMode = "replace",
  extraSection,
}: Props) {
  const { canOpenFullTopicModal: canExpand } = useAuth();
  const funnelAccess = useFunnelAccess();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [detail, setDetail] = useState<TopicDetailNested | null>(null);
  const [movements, setMovements] = useState<MovementEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const [copied, setCopied] = useState(false);

  const copyLink = useCallback(() => {
    if (!entry) return;
    const url = `${window.location.origin}${basePath}/${entry.slug}`;
    void navigator.clipboard
      .writeText(url)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  }, [entry, basePath]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!entry) return;
    if (syncUrl) {
      // Keep the query string: it carries the cycle and the active filters,
      // so dropping it would silently move the reader to the current cycle.
      writeDetailUrl(
        `${basePath}/${entry.slug}${window.location.search}`,
        historyMode,
      );
    }
    setLoading(true);
    setDetail(null);
    setMovements([]);

    const topicFetch = getTopic(entry.slug).then((d) =>
      // The PublicReader visibility config strips `persons` and
      // `recent_events` from the response, but TopicView (and the
      // TopicDetailNested type) treat them as required. Default both to
      // empty arrays so the renderer can read .length without guards.
      setDetail({
        ...d,
        persons: d.persons ?? [],
        recent_events: d.recent_events ?? [],
      } as unknown as TopicDetailNested),
    );
    const movFetch = entry.technology_id
      ? listMovements(entry.technology_id).then((m) =>
          setMovements(m as MovementEvent[]),
        )
      : Promise.resolve();

    Promise.all([topicFetch, movFetch])
      .catch(() => {
        setDetail(null);
      })
      .finally(() => setLoading(false));
  }, [entry, syncUrl, basePath, historyMode]);

  useEffect(() => {
    if (entry) {
      previouslyFocusedRef.current = document.activeElement as HTMLElement;
      setTimeout(() => closeBtnRef.current?.focus(), 50);
    } else {
      previouslyFocusedRef.current?.focus();
    }
  }, [entry]);

  useEffect(() => {
    if (!entry || disabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.closest("[aria-hidden]"));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [entry, onClose, disabled]);

  const segment = entry
    ? data.segments.find((s) => s.id === entry.segment_id)
    : null;
  const ring = entry ? data.rings.find((r) => r.name === entry.ring) : null;

  const heroImageId = detail?.technology
    ? (detail.technology["hero_image_id"] as string | null | undefined)
    : null;

  const shown = !!entry && !disabled;

  const panelStyle: React.CSSProperties = {
    position: "fixed",
    top: 56,
    right: 0,
    width: "clamp(320px, 420px, 520px)",
    height: "calc(100vh - 56px)",
    background: "var(--neutral-page)",
    borderLeft: "1px solid var(--neutral-hairline)",
    boxShadow: shown ? "var(--shadow-float)" : "none",
    zIndex: 200,
    display: "flex",
    flexDirection: "column",
    transform: shown ? "translateX(0)" : "translateX(100%)",
    transition: "transform 300ms ease-out",
    fontFamily: "var(--font-family)",
  };

  const overlayStyle: React.CSSProperties = {
    position: "fixed",
    inset: 0,
    background: "var(--neutral-scrim)",
    zIndex: 199,
    opacity: shown ? 1 : 0,
    pointerEvents: shown ? "auto" : "none",
    transition: "opacity 300ms ease-out",
  };

  return (
    <>
      <div style={overlayStyle} onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={entry?.canonical_name ?? "Topic detail"}
        style={panelStyle}
      >
        <div style={{ position: "relative", flexShrink: 0 }}>
          <HeroImage
            heroImageId={heroImageId}
            altText={entry?.canonical_name}
          />
          <div
            style={{
              position: "absolute",
              top: 10,
              right: 10,
              display: "flex",
              gap: "6px",
              zIndex: 1,
            }}
          >
            {entry && syncUrl && (
              <button
                className="nd-float-btn"
                onClick={copyLink}
                aria-label="Copy link to this technology"
                title="Copy a link to this technology"
              >
                <Icon name={copied ? "check" : "link"} size={14} />
                {copied ? "Copied" : "Copy link"}
              </button>
            )}
            {onExpand && entry && canExpand && (
              <button
                className="nd-float-btn"
                onClick={onExpand}
                aria-label="Open full detail view"
                title="Open full detail view"
              >
                <Icon name="expand" size={14} />
                Open
              </button>
            )}
            <button
              ref={closeBtnRef}
              className="nd-float-btn"
              onClick={onClose}
              aria-label="Close detail panel"
              style={{
                width: "var(--control-sm)",
                padding: 0,
                justifyContent: "center",
              }}
            >
              <Icon name="close" />
            </button>
          </div>
        </div>

        <div
          style={{
            background: "var(--neutral-page)",
            color: "var(--neutral-ink)",
            padding: "var(--space-5) var(--space-5) var(--space-4)",
            flexShrink: 0,
            borderBottom: "1px solid var(--neutral-hairline)",
          }}
        >
          <h2
            style={{
              margin: 0,
              marginBottom: "var(--space-2)",
              fontSize: "var(--font-size-xl)",
              fontWeight: "var(--font-weight-semibold)",
              lineHeight: 1.25,
              color: "var(--neutral-ink)",
            }}
          >
            {entry?.canonical_name ?? ""}
          </h2>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "var(--space-1) var(--space-4)",
              flexWrap: "wrap",
              fontSize: "var(--font-size-sm)",
            }}
          >
            {ring && <RingBadge ring={ring.name} />}
            {segment && (
              <span
                className="nd-status"
                data-tone="segment"
                style={
                  {
                    "--mark": themeByKey(segment.theme_key).dot,
                  } as React.CSSProperties
                }
              >
                {segment.name}
              </span>
            )}
            {entry?.movement && entry.movement !== "unchanged" && (
              <MovementIndicator
                movement={entry.movement}
                showLabel
                style={{ fontSize: "var(--font-size-sm)", gap: 4 }}
              />
            )}
          </div>
          {detail &&
            (() => {
              const norm = (s: string) =>
                s
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "")
                  .trim();
              const excluded = norm(entry?.canonical_name ?? "");
              const seen = new Set<string>();
              const visible = detail.aliases.filter((a) => {
                const n = norm(a.alias_name);
                if (!n || n === excluded || seen.has(n)) return false;
                seen.add(n);
                return true;
              });
              if (visible.length === 0) return null;
              const ALIAS_CAP = 3;
              const shown = visible.slice(0, ALIAS_CAP);
              const overflow = visible.length - shown.length;
              return (
                <div
                  style={{
                    display: "flex",
                    gap: "6px",
                    flexWrap: "wrap",
                    marginTop: "var(--space-2)",
                  }}
                >
                  {shown.map((a) => (
                    <span key={a.alias_name} className="nd-tag">
                      {a.alias_name}
                    </span>
                  ))}
                  {overflow > 0 && (
                    <span
                      className="nd-tag"
                      title={visible
                        .slice(ALIAS_CAP)
                        .map((a) => a.alias_name)
                        .join(", ")}
                    >
                      +{overflow} more
                    </span>
                  )}
                </div>
              );
            })()}
        </div>

        <div
          data-demo-scroll="detail-panel"
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "var(--space-5) var(--space-5) var(--space-6)",
          }}
        >
          {loading && (
            <p style={{ margin: 0, color: "var(--neutral-ink-muted)" }}>
              Loading…
            </p>
          )}

          {extraSection && (
            <div
              style={{
                marginBottom: "var(--space-5)",
                paddingBottom: "var(--space-4)",
                borderBottom: "1px solid var(--neutral-hairline)",
              }}
            >
              {extraSection}
            </div>
          )}

          {funnelAccess.canView &&
            entry?.technology_id &&
            (detail?.linked_projects?.length ?? 0) > 0 && (
              <p
                style={{
                  margin: "0 0 var(--space-4)",
                  fontSize: "var(--font-size-sm)",
                }}
              >
                <Link
                  to={`${funnelViewPath("all")}&technology=${encodeURIComponent(entry.technology_id)}`}
                >
                  {detail?.linked_projects?.length} linked{" "}
                  {detail?.linked_projects?.length === 1
                    ? "project"
                    : "projects"}
                </Link>
              </p>
            )}

          {detail && entry && (
            <TopicView
              detail={detail}
              radarContext={{ entry, data, relations, onNavigate }}
              showHeaderBadges={false}
              showHeroImage={false}
              movements={movements}
            />
          )}
        </div>
      </div>
    </>
  );
}
