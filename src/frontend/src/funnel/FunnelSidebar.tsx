import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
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
import { PROJECT_STATUS_LABELS, type ProjectStatus } from "./projectTypes";
import type { MethodDefinition } from "./methodTypes";

export const FUNNEL_SIDEBAR_WIDTH_KEY = "funnel.sidebar.width";

export type MethodOption = { key: string; name: string };

type Props = {
  filters: FunnelFilters;
  view: FunnelView;
  methods: MethodOption[];
  definition: MethodDefinition | null;
  badges?: ViewBadges;
  onViewChange: (view: FunnelView) => void;
  onChange: (patch: Partial<FunnelFilters>, replace?: boolean) => void;
  onReset: () => void;
};

const SEARCH_DEBOUNCE_MS = 250;

const controlStyle: CSSProperties = {
  fontFamily: "var(--font-family)",
  fontSize: 13,
  padding: "4px 8px",
  border: "1px solid rgba(0, 53, 132, 0.3)",
  borderRadius: 4,
  background: "var(--color-white)",
  color: "var(--color-dark-blue)",
  width: "100%",
  boxSizing: "border-box",
};

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <SectionLabel>{label}</SectionLabel>
      {children}
    </div>
  );
}

function CheckRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        fontSize: 13,
        color: "var(--color-dark-text)",
        cursor: "pointer",
      }}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}

function toggle<T>(list: T[], value: T, on: boolean): T[] {
  const rest = list.filter((item) => item !== value);
  return on ? [...rest, value] : rest;
}

/** Left sidebar of the funnel: method, view switch, search and filters. */
export function FunnelSidebar({
  filters,
  view,
  methods,
  definition,
  badges = {},
  onViewChange,
  onChange,
  onReset,
}: Props) {
  const { isWriter } = useAuth();
  const views = isWriter ? [...FUNNEL_VIEWS, RADAR_LINKS_VIEW] : FUNNEL_VIEWS;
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

  const tracks = definition?.tracks ?? [];
  const phases = definition?.phases ?? [];
  const inTable = isProjectView(view);

  return (
    <SidebarShell
      widthStorageKey={FUNNEL_SIDEBAR_WIDTH_KEY}
      initialWidth={240}
      minWidth={200}
    >
      {methods.length > 1 && (
        <Group label="Method">
          <select
            aria-label="Method"
            value={filters.method}
            onChange={(e) =>
              onChange({
                method: e.target.value,
                phase: [],
                track: "",
              })
            }
            style={controlStyle}
          >
            <option value="">All methods</option>
            {methods.map((m) => (
              <option key={m.key} value={m.key}>
                {m.name}
              </option>
            ))}
          </select>
        </Group>
      )}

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
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                  padding: "6px 10px",
                  fontSize: 13,
                  fontFamily: "var(--font-family)",
                  textAlign: "left",
                  cursor: "pointer",
                  borderRadius: 4,
                  border: "none",
                  fontWeight: active ? 600 : 400,
                  background: active
                    ? "var(--color-brand-dark-blue)"
                    : "transparent",
                  color: active
                    ? "var(--color-white)"
                    : "var(--color-brand-dark-blue)",
                }}
              >
                <span>{v.label}</span>
                {count > 0 && (
                  <span
                    aria-label={`${count} waiting`}
                    style={{
                      minWidth: 18,
                      padding: "0 6px",
                      borderRadius: 9,
                      fontSize: 11,
                      lineHeight: "18px",
                      textAlign: "center",
                      background: active
                        ? "var(--color-white)"
                        : "var(--color-brand-dark-blue)",
                      color: active
                        ? "var(--color-brand-dark-blue)"
                        : "var(--color-white)",
                    }}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </Group>

      {inTable && (
        <>
          <FiltersHeader
            onReset={hasActiveFilters(filters) ? onReset : undefined}
          />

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
                  label={`${index + 1} · ${phase.label}`}
                  checked={filters.phase.includes(phase.key)}
                  onChange={(on) =>
                    onChange({ phase: toggle(filters.phase, phase.key, on) })
                  }
                />
              ))}
            </Group>
          )}

          <Group label="Status">
            {PROJECT_STATUSES.map((status: ProjectStatus) => (
              <CheckRow
                key={status}
                label={PROJECT_STATUS_LABELS[status]}
                checked={filters.status.includes(status)}
                onChange={(on) =>
                  onChange({ status: toggle(filters.status, status, on) })
                }
              />
            ))}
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
              label="Needs review"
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
  );
}
