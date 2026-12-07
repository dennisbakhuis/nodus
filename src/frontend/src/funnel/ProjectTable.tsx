import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { exportProjectsCsv, listProjects } from "../api/funnel";
import { useExportTarget } from "../shared/ExportContext";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { PhaseChip } from "./PhaseChip";
import { ProjectStatusChip } from "./ProjectStatusChip";
import { filtersToQuery, type FunnelFilters } from "./funnelFilters";
import type {
  ProjectListItem,
  ProjectSort,
  ProjectSortField,
} from "./projectTypes";
import { projectPath } from "./paths";

type Props = {
  filters: FunnelFilters;
  onSortChange: (sort: ProjectSort) => void;
};

type Column = {
  key: string;
  header: string;
  sortField?: ProjectSortField;
  align?: "right";
};

const MUTED: CSSProperties = { color: "var(--color-muted-text)" };

const thStyle: CSSProperties = {
  padding: "10px 12px",
  textAlign: "left",
  fontSize: 11,
  fontWeight: "var(--font-weight-bold)",
  color: "var(--color-muted-text)",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  background: "var(--color-white)",
  borderBottom: "1px solid var(--color-border)",
  whiteSpace: "nowrap",
  position: "sticky",
  top: 0,
};

const tdStyle: CSSProperties = {
  padding: "8px 12px",
  fontSize: "var(--font-size-sm)",
  color: "var(--color-dark-text)",
  borderBottom: "1px solid var(--color-border)",
  verticalAlign: "middle",
};

function day(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : "Failed to load projects";
}

/** Sortable table of all projects matching the funnel filters. */
export function ProjectTable({ filters, onSortChange }: Props) {
  const query = useMemo(() => filtersToQuery(filters), [filters]);
  const queryKey = JSON.stringify(query);
  const [items, setItems] = useState<ProjectListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const { setTarget: setExportTarget } = useExportTarget();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listProjects(JSON.parse(queryKey))
      .then((page) => {
        if (cancelled) return;
        setItems(page.items);
        setTotal(page.total);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(describeError(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [queryKey]);

  useEffect(() => {
    setExportTarget({
      mode: "projects",
      fileBase: "projects",
      rows: items as unknown as Record<string, unknown>[],
    });
    return () => setExportTarget(null);
  }, [items, setExportTarget]);

  const showTrack = items.some((item) => item.track_key !== null);
  const columns: Column[] = [
    { key: "identifier", header: "ID", sortField: "identifier" },
    { key: "title", header: "Title", sortField: "title" },
    { key: "phase", header: "Phase", sortField: "phase" },
    { key: "status", header: "Status", sortField: "status" },
    ...(showTrack ? [{ key: "track", header: "Track" }] : []),
    { key: "division", header: "Division" },
    { key: "business_owner", header: "Business owner" },
    { key: "owner", header: "Owner" },
    {
      key: "last_reviewed",
      header: "Last reviewed",
      sortField: "last_reviewed_at",
    },
    { key: "technologies", header: "Technologies", align: "right" },
    {
      key: "open_actions",
      header: "Open actions",
      sortField: "due",
      align: "right",
    },
  ];

  const activeSort = filters.sort ?? "-updated_at";
  const activeField = activeSort.replace(/^-/, "");
  const descending = activeSort.startsWith("-");

  function toggleSort(field: ProjectSortField) {
    if (field === activeField) {
      onSortChange(descending ? field : (`-${field}` as ProjectSort));
    } else {
      onSortChange(field);
    }
  }

  async function handleDownload() {
    setExportError(null);
    try {
      const { blob, filename } = await exportProjectsCsv(query);
      downloadBlob(blob, filename);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "Export failed");
    }
  }

  function cell(item: ProjectListItem, key: string) {
    switch (key) {
      case "identifier":
        return item.identifier;
      case "title":
        return (
          <Link
            to={projectPath(item.identifier)}
            style={{
              color: "var(--color-brand-dark-blue)",
              fontWeight: "var(--font-weight-medium)",
            }}
          >
            {item.title}
          </Link>
        );
      case "phase":
        return <PhaseChip index={item.phase_index} label={item.phase_label} />;
      case "status":
        return <ProjectStatusChip status={item.status} />;
      case "track":
        return item.track_label ?? <span style={MUTED}>—</span>;
      case "division":
        return item.division ?? <span style={MUTED}>—</span>;
      case "business_owner":
        return item.business_owner?.name ?? <span style={MUTED}>—</span>;
      case "owner":
        return item.owner?.name ?? <span style={MUTED}>—</span>;
      case "last_reviewed":
        return (
          <span>
            {day(item.last_reviewed_at) || <span style={MUTED}>Never</span>}
            {item.is_stale && (
              <span
                title="Not reviewed within the review period"
                style={{
                  marginLeft: 6,
                  padding: "0 6px",
                  borderRadius: 999,
                  background: "#fdf1d6",
                  color: "#7a5200",
                  fontSize: 11,
                  whiteSpace: "nowrap",
                }}
              >
                Needs review
              </span>
            )}
          </span>
        );
      case "technologies":
        return item.technologies.length;
      default:
        return item.open_action_count;
    }
  }

  return (
    <div
      style={{
        width: "100%",
        padding: "var(--space-4) var(--space-6)",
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
          }}
        >
          All projects
        </h1>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
          {!loading && !error && (
            <span style={{ fontSize: 12, ...MUTED }}>
              {total === 1 ? "1 project" : `${total} projects`}
              {items.length < total && ` (showing ${items.length})`}
            </span>
          )}
          <button
            type="button"
            onClick={handleDownload}
            style={{
              background: "var(--color-white)",
              color: "var(--color-brand-dark-blue)",
              border: "1px solid var(--color-brand-dark-blue)",
              borderRadius: "var(--radius-sm)",
              cursor: "pointer",
              fontSize: 12,
              padding: "3px 10px",
              fontFamily: "var(--font-family)",
            }}
          >
            Download CSV
          </button>
        </div>
      </div>

      <StatusBanner variant="error" message={error ?? exportError} />

      {loading && <LoadingState block>Loading projects…</LoadingState>}

      {!loading && !error && (
        <div
          style={{
            background: "var(--color-white)",
            border: "1px solid var(--color-border)",
            borderRadius: "var(--radius-lg)",
            overflowX: "auto",
            boxShadow: "var(--shadow-sm)",
          }}
        >
          {items.length === 0 ? (
            <div
              style={{
                padding: "var(--space-8)",
                textAlign: "center",
                color: "var(--color-muted-text)",
              }}
            >
              No projects match the current filters.
            </div>
          ) : (
            <table
              style={{ width: "100%", borderCollapse: "collapse" }}
              aria-label="Projects"
            >
              <thead>
                <tr>
                  {columns.map((col) => {
                    const sorted = col.sortField === activeField;
                    return (
                      <th
                        key={col.key}
                        scope="col"
                        aria-sort={
                          col.sortField
                            ? sorted
                              ? descending
                                ? "descending"
                                : "ascending"
                              : "none"
                            : undefined
                        }
                        style={{
                          ...thStyle,
                          textAlign: col.align ?? "left",
                          cursor: col.sortField ? "pointer" : "default",
                        }}
                      >
                        {col.sortField ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(col.sortField!)}
                            style={{
                              background: "none",
                              border: "none",
                              padding: 0,
                              font: "inherit",
                              color: "inherit",
                              textTransform: "inherit",
                              letterSpacing: "inherit",
                              cursor: "pointer",
                            }}
                          >
                            {col.header}{" "}
                            <span aria-hidden="true" style={{ opacity: 0.6 }}>
                              {sorted ? (descending ? "↓" : "↑") : ""}
                            </span>
                          </button>
                        ) : (
                          col.header
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        style={{ ...tdStyle, textAlign: col.align ?? "left" }}
                      >
                        {cell(item, col.key)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
