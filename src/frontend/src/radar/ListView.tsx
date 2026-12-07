import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { FilterState, RadarData, RadarEntry, RingName } from "./types";
import { applyListFilters } from "./filtering";
import { themeByKey } from "./segmentThemes";
import { MovementIndicator } from "../shared/MovementIndicator";
import { useFunnelAccess } from "../shared/CapabilityRoute";
import { listGroupsTree } from "../api/topics";
import type { GroupTreeNode } from "../manage/types";
import { funnelViewPath } from "../funnel/paths";

const UNGROUPED_KEY = "__ungrouped__";

/** Map every topic id in a group forest to its display name. */
function groupNameMap(nodes: GroupTreeNode[]): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (list: GroupTreeNode[]) => {
    for (const n of list) {
      out.set(n.topic_id, n.canonical_name);
      if (n.children) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

type Props = {
  data: RadarData;
  filters: FilterState;
  onRowClick: (entry: RadarEntry) => void;
  /**
   * When true (writers/admins) the list shows the Visibility column
   * (🌐 Public / 🔒 Private) read from ``entry.not_for_external_publication``.
   * Anonymous and PublicReader callers never see private topics anyway, so
   * the column would always be 🌐 — hiding it removes the visual noise.
   */
  showVisibility?: boolean;
  /** Set of currently selected entry IDs (lifted to the parent so it
   * survives filter changes and feeds the export menu). Optional — when
   * absent the checkbox column is hidden, preserving the legacy read-only
   * mode for other call sites. */
  selectedIds?: Set<string>;
  onSelectionChange?: (next: Set<string>) => void;
};

type SortKey = "name" | "status" | "ring" | "segment" | "movement" | "trl";
type SortDir = "asc" | "desc";

const RING_ORDER: RingName[] = ["Invest", "Pilot", "Explore", "Monitor"];

const RING_BADGE_COLORS: Record<string, string> = {
  Invest: "var(--color-ring-invest)",
  Pilot: "var(--color-ring-trial)",
  Explore: "var(--color-ring-assess)",
  Monitor: "var(--color-ring-watch)",
};

export function ListView({
  data,
  filters,
  onRowClick,
  showVisibility = false,
  selectedIds,
  onSelectionChange,
}: Props) {
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [groupByFamily, setGroupByFamily] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  const [groupNames, setGroupNames] = useState<Map<string, string>>(
    () => new Map(),
  );
  useEffect(() => {
    let cancelled = false;
    listGroupsTree()
      .then((tree) => {
        if (!cancelled) setGroupNames(groupNameMap(tree));
      })
      .catch(() => {
        /* grouping is optional */
      });
    return () => {
      cancelled = true;
    };
  }, [data]);
  const hasGroups = groupNames.size > 0;
  const lastClickIdxRef = useRef<number | null>(null);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);
  const selectionEnabled =
    selectedIds !== undefined && onSelectionChange !== undefined;

  function handleSort(key: SortKey) {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const funnelAccess = useFunnelAccess();
  const showProjects = funnelAccess.canView;
  const effectiveFilters =
    showProjects || filters.hasActiveProjects == null
      ? filters
      : { ...filters, hasActiveProjects: null };
  const visible = applyListFilters(data.entries, effectiveFilters, data);

  function getSegment(entry: RadarEntry) {
    return data.segments.find((s) => s.id === entry.segment_id);
  }

  function getRingName(entry: RadarEntry): string {
    return data.rings.find((r) => r.name === entry.ring)?.name ?? "";
  }

  function getRingOrder(entry: RadarEntry): number {
    const name = getRingName(entry) as RingName;
    return RING_ORDER.indexOf(name);
  }

  const sorted = [...visible].sort((a, b) => {
    let cmp = 0;
    if (sortKey === "name") {
      cmp = a.canonical_name.localeCompare(b.canonical_name);
    } else if (sortKey === "status") {
      cmp = (a.registry_status ?? "").localeCompare(b.registry_status ?? "");
    } else if (sortKey === "ring") {
      cmp = getRingOrder(a) - getRingOrder(b);
    } else if (sortKey === "segment") {
      cmp = (getSegment(a)?.name ?? "").localeCompare(
        getSegment(b)?.name ?? "",
      );
    } else if (sortKey === "movement") {
      cmp = (a.movement ?? "").localeCompare(b.movement ?? "");
    } else if (sortKey === "trl") {
      const at = a.trl ?? -1;
      const bt = b.trl ?? -1;
      cmp = at - bt;
    }
    return sortDir === "asc" ? cmp : -cmp;
  });

  function ariaSortFor(key: SortKey): "ascending" | "descending" | "none" {
    if (sortKey !== key) return "none";
    return sortDir === "asc" ? "ascending" : "descending";
  }

  function sortGlyph(key: SortKey): string {
    if (sortKey !== key) return "↕";
    return sortDir === "asc" ? "↑" : "↓";
  }

  const thStyle: React.CSSProperties = {
    padding: "10px 12px",
    textAlign: "left",
    fontSize: "10px",
    fontWeight: "var(--font-weight-bold)",
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    color: "var(--color-muted-text)",
    background: "var(--color-white)",
    borderBottom: "1px solid var(--color-border)",
    whiteSpace: "nowrap",
    position: "sticky",
    top: 0,
    zIndex: 1,
  };

  const sortableThStyle: React.CSSProperties = {
    ...thStyle,
    cursor: "pointer",
    userSelect: "none",
  };

  const tdStyle: React.CSSProperties = {
    padding: "8px 12px",
    fontSize: "13px",
    color: "var(--color-dark-text)",
    borderBottom: "1px solid var(--color-border)",
    verticalAlign: "middle",
    background: "var(--color-white)",
  };

  const visibleIds = sorted.map((e) => e.id);
  const visibleSelectedCount = selectionEnabled
    ? visibleIds.reduce((n, id) => n + (selectedIds!.has(id) ? 1 : 0), 0)
    : 0;
  const allVisibleSelected =
    selectionEnabled &&
    visibleIds.length > 0 &&
    visibleSelectedCount === visibleIds.length;
  const someVisibleSelected =
    selectionEnabled && visibleSelectedCount > 0 && !allVisibleSelected;
  const totalSelectedCount = selectionEnabled ? selectedIds!.size : 0;

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  function toggleAllVisible() {
    if (!selectionEnabled) return;
    const next = new Set(selectedIds);
    if (allVisibleSelected) {
      for (const id of visibleIds) next.delete(id);
    } else {
      for (const id of visibleIds) next.add(id);
    }
    onSelectionChange!(next);
  }

  function clearSelection() {
    if (!selectionEnabled) return;
    onSelectionChange!(new Set());
    lastClickIdxRef.current = null;
  }

  function toggleRow(idx: number, entry: RadarEntry, shiftKey: boolean) {
    if (!selectionEnabled) return;
    const next = new Set(selectedIds);
    const anchor = lastClickIdxRef.current;
    if (shiftKey && anchor != null && anchor !== idx) {
      const [lo, hi] = anchor < idx ? [anchor, idx] : [idx, anchor];
      const target = !selectedIds!.has(entry.id);
      for (let i = lo; i <= hi; i++) {
        const e = sorted[i];
        if (!e) continue;
        if (target) next.add(e.id);
        else next.delete(e.id);
      }
    } else if (selectedIds!.has(entry.id)) {
      next.delete(entry.id);
    } else {
      next.add(entry.id);
    }
    lastClickIdxRef.current = idx;
    onSelectionChange!(next);
  }

  // Shift-range selection indexes against `sorted`; keep a stable map so a
  // grouped layout still resolves each row to its global position.
  const indexById = new Map(sorted.map((e, i) => [e.id, i]));
  const colCount =
    8 +
    (selectionEnabled ? 1 : 0) +
    (showVisibility ? 1 : 0) +
    (showProjects ? 1 : 0);

  // Bucket visible rows by root family (preserving sort order). Entries with
  // no group fall under "Ungrouped".
  function groupKey(entry: RadarEntry): string {
    const path = entry.ancestor_path ?? [];
    if (path.length > 0 && entry.root_group_id) return entry.root_group_id;
    return UNGROUPED_KEY;
  }
  const buckets: { key: string; label: string; rows: RadarEntry[] }[] = [];
  if (groupByFamily && hasGroups) {
    const byKey = new Map<string, RadarEntry[]>();
    for (const entry of sorted) {
      const key = groupKey(entry);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key)!.push(entry);
    }
    for (const [key, rows] of byKey) {
      const label =
        key === UNGROUPED_KEY ? "Ungrouped" : (groupNames.get(key) ?? "Group");
      buckets.push({ key, label, rows });
    }
    buckets.sort((a, b) => {
      if (a.key === UNGROUPED_KEY) return 1;
      if (b.key === UNGROUPED_KEY) return -1;
      return a.label.localeCompare(b.label);
    });
  }

  function toggleGroupCollapsed(key: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function renderRow(entry: RadarEntry) {
    const idx = indexById.get(entry.id) ?? 0;
    const ringName = getRingName(entry);
    const ringColor =
      RING_BADGE_COLORS[ringName] ?? "var(--color-brand-dark-blue)";
    const seg = getSegment(entry);
    const theme = themeByKey(seg?.theme_key);
    const zebraBg =
      idx % 2 === 0
        ? "var(--color-white)"
        : "color-mix(in srgb, var(--color-page-background) 50%, var(--color-white))";

    return (
      <tr
        key={entry.id}
        onClick={() => onRowClick(entry)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onRowClick(entry);
          }
        }}
        style={{
          cursor: "pointer",
          background: zebraBg,
          transition: "background 80ms",
        }}
        onMouseEnter={(e) => {
          (e.currentTarget as HTMLTableRowElement).style.background =
            "color-mix(in srgb, var(--color-brand-dark-blue) 6%, var(--color-white))";
        }}
        onMouseLeave={(e) => {
          (e.currentTarget as HTMLTableRowElement).style.background = zebraBg;
        }}
      >
        {selectionEnabled && (
          <td
            style={{
              ...tdStyle,
              background: "transparent",
              width: 32,
              padding: "8px 0 8px 12px",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={selectedIds!.has(entry.id)}
              onClick={(e) => {
                e.stopPropagation();
                toggleRow(idx, entry, e.shiftKey);
              }}
              onChange={() => {
                /* state lives in onClick to read shiftKey */
              }}
              onKeyDown={(e) => e.stopPropagation()}
              aria-label={`Select ${entry.canonical_name}`}
              style={{ cursor: "pointer" }}
            />
          </td>
        )}
        <td
          style={{
            ...tdStyle,
            background: "transparent",
            fontWeight: "var(--font-weight-medium)",
          }}
        >
          {entry.canonical_name}
        </td>
        <td
          style={{
            ...tdStyle,
            background: "transparent",
            color:
              entry.registry_status == null
                ? "var(--color-muted-text)"
                : "var(--color-dark-text)",
            fontSize: "11px",
          }}
        >
          {entry.registry_status ?? "Candidate"}
        </td>
        <td style={{ ...tdStyle, background: "transparent" }}>
          {ringName ? (
            <span
              style={{
                background: ringColor,
                color: "var(--color-white)",
                fontSize: "10px",
                fontWeight: "var(--font-weight-bold)",
                letterSpacing: "0.04em",
                textTransform: "uppercase",
                padding: "2px 8px",
                borderRadius: "10px",
              }}
            >
              {ringName}
            </span>
          ) : (
            <span style={{ color: "var(--color-muted-text)" }}>—</span>
          )}
        </td>
        <td style={{ ...tdStyle, background: "transparent" }}>
          <span
            style={{
              background: theme.chipBg,
              color: theme.chipText,
              fontSize: "11px",
              fontWeight: "var(--font-weight-medium)",
              padding: "2px 8px",
              borderRadius: "10px",
              whiteSpace: "nowrap",
            }}
          >
            {seg?.name ?? "—"}
          </span>
        </td>
        <td style={{ ...tdStyle, background: "transparent" }}>
          {entry.movement ? (
            <MovementIndicator
              movement={entry.movement}
              showLabel
              style={{ fontSize: "11px", gap: 4 }}
            />
          ) : (
            <span style={{ color: "var(--color-muted-text)" }}>—</span>
          )}
        </td>
        <td
          style={{
            ...tdStyle,
            background: "transparent",
            textAlign: "right",
            color:
              entry.trl == null
                ? "var(--color-muted-text)"
                : "var(--color-dark-text)",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {entry.trl ?? "—"}
        </td>
        <td
          style={{
            ...tdStyle,
            background: "transparent",
            color: "var(--color-muted-text)",
            maxWidth: 360,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
          title={entry.summary ?? undefined}
        >
          {entry.summary || "—"}
        </td>
        <td
          style={{
            ...tdStyle,
            background: "transparent",
            textAlign: "right",
            fontVariantNumeric: "tabular-nums",
            color:
              (entry.peer_reference_count ?? 0) > 0
                ? "var(--color-dark-text)"
                : "var(--color-muted-text)",
          }}
        >
          {entry.peer_reference_count ?? 0}
        </td>
        {showVisibility && (
          <td
            style={{
              ...tdStyle,
              background: "transparent",
              fontSize: "11px",
              color: entry.not_for_external_publication
                ? "var(--color-muted-text)"
                : "var(--color-dark-text)",
            }}
            title={
              entry.not_for_external_publication
                ? "Not for external publication"
                : "Visible externally"
            }
          >
            {entry.not_for_external_publication ? "🔒 Private" : "🌐 Public"}
          </td>
        )}
        {showProjects && (
          <td
            style={{
              ...tdStyle,
              background: "transparent",
              textAlign: "right",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {(entry.active_project_count ?? 0) > 0 && entry.technology_id ? (
              <Link
                to={`${funnelViewPath("all")}&technology=${encodeURIComponent(entry.technology_id)}`}
                onClick={(e) => e.stopPropagation()}
                aria-label={`${entry.active_project_count} active projects for ${entry.canonical_name}`}
              >
                {entry.active_project_count}
              </Link>
            ) : (
              <span style={{ color: "var(--color-muted-text)" }}>0</span>
            )}
          </td>
        )}
      </tr>
    );
  }

  return (
    <div
      style={{
        width: "100%",
        padding: "var(--space-4) var(--space-6)",
        background: "var(--color-page-background)",
        fontFamily: "var(--font-family)",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          marginBottom: "var(--space-3)",
        }}
      >
        <h1
          style={{
            margin: 0,
            fontSize: "1.25rem",
            fontWeight: "var(--font-weight-bold)",
            color: "var(--color-brand-dark-blue)",
            letterSpacing: "-0.01em",
          }}
        >
          Technologies
        </h1>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
          {selectionEnabled && totalSelectedCount > 0 && (
            <span
              style={{
                fontSize: 12,
                color: "var(--color-brand-dark-blue)",
                fontWeight: "var(--font-weight-medium)",
              }}
            >
              {totalSelectedCount} selected
              {" · "}
              <button
                type="button"
                onClick={clearSelection}
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--color-brand-dark-blue)",
                  cursor: "pointer",
                  fontSize: 12,
                  padding: 0,
                  textDecoration: "underline",
                  fontFamily: "var(--font-family)",
                }}
              >
                Clear
              </button>
            </span>
          )}
          {hasGroups && (
            <button
              type="button"
              onClick={() => setGroupByFamily((v) => !v)}
              aria-pressed={groupByFamily}
              style={{
                background: groupByFamily
                  ? "var(--color-brand-dark-blue)"
                  : "var(--color-white)",
                color: groupByFamily
                  ? "var(--color-white)"
                  : "var(--color-brand-dark-blue)",
                border: "1px solid var(--color-brand-dark-blue)",
                borderRadius: "var(--radius-sm)",
                cursor: "pointer",
                fontSize: 12,
                padding: "3px 10px",
                fontFamily: "var(--font-family)",
              }}
            >
              Group by family
            </button>
          )}
          <span style={{ fontSize: "12px", color: "var(--color-muted-text)" }}>
            {sorted.length} of {data.entries.length}
          </span>
        </div>
      </div>

      <div
        style={{
          background: "var(--color-white)",
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius-lg)",
          overflow: "hidden",
          boxShadow: "var(--shadow-sm, 0 1px 2px rgba(0,0,0,0.04))",
        }}
      >
        {sorted.length === 0 ? (
          <div
            style={{
              padding: "var(--space-8)",
              textAlign: "center",
              color: "var(--color-muted-text)",
            }}
          >
            No technologies match the current filters.
          </div>
        ) : (
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              fontFamily: "var(--font-family)",
            }}
          >
            <thead>
              <tr>
                {selectionEnabled && (
                  <th
                    scope="col"
                    style={{
                      ...thStyle,
                      width: 32,
                      padding: "10px 0 10px 12px",
                    }}
                    aria-label="Select rows"
                  >
                    <input
                      ref={headerCheckboxRef}
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={
                        allVisibleSelected
                          ? "Deselect all visible rows"
                          : "Select all visible rows"
                      }
                      style={{ cursor: "pointer" }}
                    />
                  </th>
                )}
                <th
                  scope="col"
                  style={sortableThStyle}
                  onClick={() => handleSort("name")}
                  aria-sort={ariaSortFor("name")}
                >
                  Name <span style={{ opacity: 0.6 }}>{sortGlyph("name")}</span>
                </th>
                <th
                  scope="col"
                  style={sortableThStyle}
                  onClick={() => handleSort("status")}
                  aria-sort={ariaSortFor("status")}
                >
                  Status{" "}
                  <span style={{ opacity: 0.6 }}>{sortGlyph("status")}</span>
                </th>
                <th
                  scope="col"
                  style={sortableThStyle}
                  onClick={() => handleSort("ring")}
                  aria-sort={ariaSortFor("ring")}
                >
                  Ring <span style={{ opacity: 0.6 }}>{sortGlyph("ring")}</span>
                </th>
                <th
                  scope="col"
                  style={sortableThStyle}
                  onClick={() => handleSort("segment")}
                  aria-sort={ariaSortFor("segment")}
                >
                  Segment{" "}
                  <span style={{ opacity: 0.6 }}>{sortGlyph("segment")}</span>
                </th>
                <th
                  scope="col"
                  style={sortableThStyle}
                  onClick={() => handleSort("movement")}
                  aria-sort={ariaSortFor("movement")}
                >
                  Movement{" "}
                  <span style={{ opacity: 0.6 }}>{sortGlyph("movement")}</span>
                </th>
                <th
                  scope="col"
                  style={{ ...sortableThStyle, textAlign: "right", width: 60 }}
                  onClick={() => handleSort("trl")}
                  aria-sort={ariaSortFor("trl")}
                >
                  TRL <span style={{ opacity: 0.6 }}>{sortGlyph("trl")}</span>
                </th>
                <th scope="col" style={thStyle}>
                  Summary
                </th>
                <th
                  scope="col"
                  style={{ ...thStyle, textAlign: "right", width: 60 }}
                  title="Peer reference count"
                >
                  Peers
                </th>
                {showVisibility && (
                  <th
                    scope="col"
                    style={{ ...thStyle, width: 100 }}
                    title="Topic visibility flag"
                  >
                    Visibility
                  </th>
                )}
                {showProjects && (
                  <th
                    scope="col"
                    style={{ ...thStyle, textAlign: "right", width: 70 }}
                    title="Linked projects that are planned, active or on hold"
                  >
                    Projects
                  </th>
                )}
              </tr>
            </thead>
            {groupByFamily && hasGroups ? (
              buckets.map((bucket) => {
                const collapsed = collapsedGroups.has(bucket.key);
                return (
                  <tbody key={bucket.key}>
                    <tr>
                      <td
                        colSpan={colCount}
                        onClick={() => toggleGroupCollapsed(bucket.key)}
                        style={{
                          padding: "8px 12px",
                          cursor: "pointer",
                          background:
                            "color-mix(in srgb, var(--color-brand-dark-blue) 5%, var(--color-white))",
                          borderBottom: "1px solid var(--color-border)",
                          fontWeight: "var(--font-weight-bold)",
                          fontSize: "12px",
                          color: "var(--color-brand-dark-blue)",
                          userSelect: "none",
                        }}
                      >
                        {collapsed ? "▸" : "▾"} {bucket.label}{" "}
                        <span
                          style={{
                            color: "var(--color-muted-text)",
                            fontWeight: "var(--font-weight-medium)",
                          }}
                        >
                          ({bucket.rows.length})
                        </span>
                      </td>
                    </tr>
                    {!collapsed && bucket.rows.map((entry) => renderRow(entry))}
                  </tbody>
                );
              })
            ) : (
              <tbody>{sorted.map((entry) => renderRow(entry))}</tbody>
            )}
          </table>
        )}
      </div>
    </div>
  );
}
