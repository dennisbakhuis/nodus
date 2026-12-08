import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { FilterState, RadarData, RadarEntry, RingName } from "./types";
import { applyListFilters } from "./filtering";
import { themeByKey } from "./segmentThemes";
import { MovementIndicator } from "../shared/MovementIndicator";
import { RingBadge } from "../shared/RingBadge";
import { Icon, type IconName } from "../shared/Icon";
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
   * (Public or Private) read from ``entry.not_for_external_publication``.
   * Anonymous and PublicReader callers never see private topics anyway, so
   * the column would always say Public; hiding it removes the visual noise.
   */
  showVisibility?: boolean;
  /** Set of currently selected entry IDs (lifted to the parent so it
   * survives filter changes and feeds the export menu). Optional: when
   * absent the checkbox column is hidden, preserving the legacy read-only
   * mode for other call sites. */
  selectedIds?: Set<string>;
  onSelectionChange?: (next: Set<string>) => void;
};

type SortKey = "name" | "status" | "ring" | "segment" | "movement" | "trl";
type SortDir = "asc" | "desc";

const RING_ORDER: RingName[] = ["Invest", "Pilot", "Explore", "Monitor"];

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

  function sortIcon(key: SortKey): IconName {
    if (sortKey !== key) return "sort";
    return sortDir === "asc" ? "arrow-up" : "arrow-down";
  }

  function sortableHeader(key: SortKey, label: string, numeric = false) {
    return (
      <th
        scope="col"
        className={numeric ? "nd-table__num" : undefined}
        style={numeric ? { ...thStyle, width: 60 } : thStyle}
        onClick={() => handleSort(key)}
        aria-sort={ariaSortFor(key)}
      >
        <span className="nd-table__sort">
          {label}
          <Icon name={sortIcon(key)} size={12} />
        </span>
      </th>
    );
  }

  const thStyle: React.CSSProperties = {
    position: "sticky",
    top: 0,
    zIndex: 1,
  };

  const tdStyle: React.CSSProperties = {
    fontSize: "var(--font-size-sm)",
  };

  const mutedStyle: React.CSSProperties = {
    color: "var(--neutral-ink-muted)",
  };

  const numStyle: React.CSSProperties = {
    ...tdStyle,
    fontVariantNumeric: "tabular-nums",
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
    const seg = getSegment(entry);
    const theme = themeByKey(seg?.theme_key);
    const selected = selectionEnabled && selectedIds!.has(entry.id);

    return (
      <tr
        key={entry.id}
        data-clickable="true"
        data-selected={selected ? "true" : undefined}
        onClick={() => onRowClick(entry)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onRowClick(entry);
          }
        }}
      >
        {selectionEnabled && (
          <td
            style={{ ...tdStyle, width: 32 }}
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
            minWidth: 180,
            fontSize: "var(--type-body)",
            fontWeight: "var(--font-weight-medium)",
          }}
        >
          {entry.canonical_name}
        </td>
        <td
          style={{
            ...tdStyle,
            whiteSpace: "nowrap",
            color:
              entry.registry_status == null
                ? "var(--neutral-ink-muted)"
                : "var(--neutral-ink)",
          }}
        >
          {entry.registry_status ?? "Candidate"}
        </td>
        <td style={tdStyle}>
          {ringName ? (
            <RingBadge ring={ringName} />
          ) : (
            <span style={mutedStyle}>None</span>
          )}
        </td>
        <td style={tdStyle}>
          {seg ? (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                whiteSpace: "nowrap",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  flex: "none",
                  width: 8,
                  height: 8,
                  borderRadius: "var(--radius-sm)",
                  background: theme.dot,
                }}
              />
              {seg.name}
            </span>
          ) : (
            <span style={mutedStyle}>None</span>
          )}
        </td>
        <td style={tdStyle}>
          {entry.movement ? (
            <MovementIndicator
              movement={entry.movement}
              showLabel
              style={{ fontSize: "var(--font-size-sm)", gap: 4 }}
            />
          ) : (
            <span style={mutedStyle}>None</span>
          )}
        </td>
        <td
          className="nd-table__num"
          style={{
            ...numStyle,
            color:
              entry.trl == null
                ? "var(--neutral-ink-muted)"
                : "var(--neutral-ink)",
          }}
        >
          {entry.trl ?? ""}
        </td>
        <td
          style={{
            ...tdStyle,
            color: "var(--neutral-ink-muted)",
            maxWidth: "clamp(280px, calc(100vw - 1140px), 520px)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
          title={entry.summary ?? undefined}
        >
          {entry.summary || ""}
        </td>
        <td
          className="nd-table__num"
          style={{
            ...numStyle,
            color:
              (entry.peer_reference_count ?? 0) > 0
                ? "var(--neutral-ink)"
                : "var(--neutral-ink-muted)",
          }}
        >
          {entry.peer_reference_count ?? 0}
        </td>
        {showVisibility && (
          <td
            style={{
              ...tdStyle,
              color: entry.not_for_external_publication
                ? "var(--neutral-ink-muted)"
                : "var(--neutral-ink)",
            }}
            title={
              entry.not_for_external_publication
                ? "Not for external publication"
                : "Visible externally"
            }
          >
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                whiteSpace: "nowrap",
              }}
            >
              <Icon
                name={entry.not_for_external_publication ? "lock" : "globe"}
                size={14}
                style={{ color: "var(--neutral-ink-muted)" }}
              />
              {entry.not_for_external_publication ? "Private" : "Public"}
            </span>
          </td>
        )}
        {showProjects && (
          <td className="nd-table__num" style={numStyle}>
            {(entry.active_project_count ?? 0) > 0 && entry.technology_id ? (
              <Link
                to={`${funnelViewPath("all")}&technology=${encodeURIComponent(entry.technology_id)}`}
                onClick={(e) => e.stopPropagation()}
                aria-label={`${entry.active_project_count} active projects for ${entry.canonical_name}`}
              >
                {entry.active_project_count}
              </Link>
            ) : (
              <span style={mutedStyle}>0</span>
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
        padding: "var(--space-6) var(--space-6) var(--space-8)",
        background: "var(--neutral-page)",
        fontFamily: "var(--font-family)",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "var(--space-4)",
          marginBottom: "var(--space-4)",
        }}
      >
        <h1 className="nd-page-title">Technologies</h1>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-4)",
          }}
        >
          {selectionEnabled && totalSelectedCount > 0 && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "var(--space-3)",
                fontSize: "var(--font-size-sm)",
                color: "var(--neutral-ink)",
                fontWeight: "var(--font-weight-medium)",
              }}
            >
              {totalSelectedCount} selected
              <button
                type="button"
                className="nd-action"
                onClick={clearSelection}
              >
                Clear
              </button>
            </span>
          )}
          {hasGroups && (
            <button
              type="button"
              className="nd-choice"
              onClick={() => setGroupByFamily((v) => !v)}
              aria-pressed={groupByFamily}
            >
              Group by family
            </button>
          )}
          <span className="nd-label">
            {sorted.length} of {data.entries.length}
          </span>
        </div>
      </div>

      {sorted.length === 0 ? (
        <div className="nd-empty nd-empty--inline">
          No technologies match the current filters.
        </div>
      ) : (
        <table className="nd-table">
          <thead>
            <tr>
              {selectionEnabled && (
                <th
                  scope="col"
                  style={{ ...thStyle, width: 32 }}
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
              {sortableHeader("name", "Name")}
              {sortableHeader("status", "Status")}
              {sortableHeader("ring", "Ring")}
              {sortableHeader("segment", "Segment")}
              {sortableHeader("movement", "Movement")}
              {sortableHeader("trl", "TRL", true)}
              <th scope="col" style={thStyle}>
                Summary
              </th>
              <th
                scope="col"
                className="nd-table__num"
                style={{ ...thStyle, width: 60 }}
                title="Peer reference count"
              >
                Peers
              </th>
              {showVisibility && (
                <th
                  scope="col"
                  style={{ ...thStyle, width: 80 }}
                  title="Topic visibility flag"
                >
                  Visibility
                </th>
              )}
              {showProjects && (
                <th
                  scope="col"
                  className="nd-table__num"
                  style={{ ...thStyle, width: 70 }}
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
                        cursor: "pointer",
                        background: "var(--neutral-tint)",
                        fontWeight: "var(--font-weight-semibold)",
                        fontSize: "var(--font-size-sm)",
                        color: "var(--neutral-ink)",
                        userSelect: "none",
                      }}
                    >
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <Icon
                          name={collapsed ? "chevron-right" : "chevron-down"}
                          size={14}
                        />
                        {bucket.label}
                        <span
                          style={{
                            color: "var(--neutral-ink-muted)",
                            fontWeight: "var(--font-weight-regular)",
                          }}
                        >
                          ({bucket.rows.length})
                        </span>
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
  );
}
