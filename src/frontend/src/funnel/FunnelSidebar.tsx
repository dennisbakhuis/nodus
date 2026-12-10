import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { listStrategicPriorities } from "../api/funnel";
import { useAuth } from "../shared/AuthContext";
import {
  ResetButton,
  SectionLabel,
  SidebarShell,
  FiltersHeader,
} from "../shared/SidebarShell";
import {
  FUNNEL_VIEWS,
  PROJECT_STATUSES,
  RADAR_LINKS_VIEW,
  hasActiveFilters,
  isProjectView,
  type FunnelFilters,
  type FunnelView,
  type ViewBadges,
} from "./funnelFilters";
import styles from "./FunnelSidebar.module.css";
import {
  NO_PRIORITY,
  PROJECT_STATUS_LABELS,
  type ProjectStatus,
  type StrategicPriority,
} from "./projectTypes";
import type { MethodDefinition } from "./methodTypes";
import { methodOverviewPath } from "./paths";

export const FUNNEL_SIDEBAR_WIDTH_KEY = "funnel.sidebar.width";

export type MethodOption = { key: string; name: string };

type Props = {
  filters: FunnelFilters;
  view: FunnelView;
  methods: MethodOption[];
  effectiveMethod?: string;
  definition: MethodDefinition | null;
  badges?: ViewBadges;
  showProposals?: boolean;
  onViewChange: (view: FunnelView) => void;
  onChange: (patch: Partial<FunnelFilters>, replace?: boolean) => void;
  onReset: () => void;
};

const SEARCH_DEBOUNCE_MS = 250;

const controlStyle: CSSProperties = {
  fontFamily: "var(--font-family)",
  fontSize: "var(--font-size-sm)",
  height: "var(--control-sm)",
  padding: "0 8px",
  border: "1px solid var(--neutral-rule-control)",
  borderRadius: "var(--radius-md)",
  background: "var(--neutral-page)",
  color: "var(--neutral-ink)",
  width: "100%",
  boxSizing: "border-box",
};

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 4,
        marginBottom: "var(--space-3)",
      }}
    >
      <SectionLabel>{label}</SectionLabel>
      {children}
    </div>
  );
}

function CheckRow({
  label,
  ariaLabel,
  checked,
  onChange,
}: {
  label: string;
  ariaLabel?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={styles.check}>
      <input
        type="checkbox"
        aria-label={ariaLabel}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}

const STATUS_TONES: Record<ProjectStatus, string | undefined> = {
  planned: styles.neutral,
  active: styles.info,
  on_hold: styles.warning,
  stopped: styles.danger,
  completed: styles.success,
};

function toggle<T>(list: T[], value: T, on: boolean): T[] {
  const rest = list.filter((item) => item !== value);
  return on ? [...rest, value] : rest;
}

/** Left sidebar of the funnel: method, view switch, search and filters. */
export function FunnelSidebar({
  filters,
  view,
  methods,
  effectiveMethod = "",
  definition,
  badges = {},
  showProposals = true,
  onViewChange,
  onChange,
  onReset,
}: Props) {
  const { isWriter } = useAuth();
  const views = [
    ...FUNNEL_VIEWS.filter((v) => showProposals || v.key !== "proposals"),
    ...(isWriter ? [RADAR_LINKS_VIEW] : []),
  ];
  const [search, setSearch] = useState(filters.q);

  useEffect(() => {
    setSearch(filters.q);
  }, [filters.q]);

  useEffect(() => {
    if (search === filters.q) return;
    const timer = setTimeout(
      () => onChange({ q: search }, true),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const [priorities, setPriorities] = useState<StrategicPriority[]>([]);
  const inTable = isProjectView(view);

  useEffect(() => {
    if (!inTable) return;
    let cancelled = false;
    async function load() {
      try {
        const data = await listStrategicPriorities();
        if (!cancelled) setPriorities(data.items);
      } catch {
        if (!cancelled) setPriorities([]);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [inTable]);

  const tracks = definition?.tracks ?? [];
  const phases = definition?.phases ?? [];

  return (
    <div className={styles.sidebar}>
      <SidebarShell
        widthStorageKey={FUNNEL_SIDEBAR_WIDTH_KEY}
        initialWidth={240}
        minWidth={200}
      >
        <Group label="View">
          <div
            role="group"
            aria-label="View"
            style={{ display: "flex", flexDirection: "column", gap: 2 }}
          >
            {views.map((v) => {
              const active = v.key === view;
              const count = badges[v.key] ?? 0;
              return (
                <button
                  key={v.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onViewChange(v.key)}
                  className={`${styles.viewButton} ${active ? styles.viewActive : ""}`}
                >
                  <span>{v.label}</span>
                  {count > 0 && (
                    <span
                      aria-label={`${count} waiting`}
                      className={styles.count}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <Link to={methodOverviewPath()} className={styles.processLink}>
            How the process works
          </Link>
        </Group>

        {view === "overview" && methods.length > 1 && (
          <Group label="Process">
            <select
              aria-label="Process"
              value={effectiveMethod}
              onChange={(e) => onChange({ method: e.target.value })}
              style={controlStyle}
            >
              {methods.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.name}
                </option>
              ))}
            </select>
          </Group>
        )}

        {inTable && (
          <>
            <FiltersHeader
              onReset={hasActiveFilters(filters) ? onReset : undefined}
            />

            {methods.length > 1 && (
              <Group label="Process">
                <select
                  aria-label="Process"
                  value={view === "board" ? effectiveMethod : filters.method}
                  onChange={(e) =>
                    onChange({
                      method: e.target.value,
                      phase: [],
                      track: "",
                    })
                  }
                  style={controlStyle}
                >
                  {view !== "board" && <option value="">All processes</option>}
                  {methods.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </Group>
            )}

            <Group label="Search">
              <input
                type="search"
                aria-label="Search projects"
                placeholder="Identifier, title or summary"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={controlStyle}
              />
            </Group>

            {phases.length > 0 && (
              <Group label="Phase">
                {phases.map((phase, index) => (
                  <CheckRow
                    key={phase.key}
                    label={`${index + 1} ${phase.label}`}
                    ariaLabel={`${index + 1} · ${phase.label}`}
                    checked={filters.phase.includes(phase.key)}
                    onChange={(on) =>
                      onChange({ phase: toggle(filters.phase, phase.key, on) })
                    }
                  />
                ))}
              </Group>
            )}

            <Group label="Status">
              <div role="group" aria-label="Status" className={styles.pills}>
                {PROJECT_STATUSES.map((status: ProjectStatus) => {
                  const on = filters.status.includes(status);
                  return (
                    <button
                      key={status}
                      type="button"
                      aria-pressed={on}
                      className={`${styles.pill} ${STATUS_TONES[status]}`}
                      onClick={() =>
                        onChange({
                          status: toggle(filters.status, status, !on),
                        })
                      }
                    >
                      {PROJECT_STATUS_LABELS[status]}
                    </button>
                  );
                })}
              </div>
            </Group>

            {tracks.length > 0 && (
              <Group label="Track">
                <select
                  aria-label="Track"
                  value={filters.track}
                  onChange={(e) => onChange({ track: e.target.value })}
                  style={controlStyle}
                >
                  <option value="">All tracks</option>
                  {tracks.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </Group>
            )}

            {priorities.length > 0 && (
              <Group label="Strategic priority">
                {priorities.map((priority) => (
                  <CheckRow
                    key={priority.id}
                    label={priority.name}
                    checked={filters.priority.includes(priority.id)}
                    onChange={(on) =>
                      onChange({
                        priority: toggle(filters.priority, priority.id, on),
                      })
                    }
                  />
                ))}
                <CheckRow
                  label="No priority"
                  checked={filters.priority.includes(NO_PRIORITY)}
                  onChange={(on) =>
                    onChange({
                      priority: toggle(filters.priority, NO_PRIORITY, on),
                    })
                  }
                />
              </Group>
            )}

            <Group label="Division">
              <input
                type="text"
                aria-label="Division"
                value={filters.division}
                onChange={(e) => onChange({ division: e.target.value }, true)}
                style={controlStyle}
              />
            </Group>

            <Group label="Show">
              <CheckRow
                label="Only mine"
                checked={filters.mine}
                onChange={(on) => onChange({ mine: on })}
              />
              <CheckRow
                label="Not checked recently"
                checked={filters.stale}
                onChange={(on) => onChange({ stale: on })}
              />
              <CheckRow
                label="Show archived"
                checked={filters.archived}
                onChange={(on) => onChange({ archived: on })}
              />
            </Group>

            {filters.technology && (
              <Group label="Technology">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: 12,
                  }}
                >
                  <span>Linked to one technology</span>
                  <ResetButton
                    onClick={() => onChange({ technology: "" })}
                    aria-label="Clear technology filter"
                  />
                </div>
              </Group>
            )}
          </>
        )}
      </SidebarShell>
    </div>
  );
}
