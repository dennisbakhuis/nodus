import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { exportProjectsCsv, listProjects } from "../api/funnel";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { readPreference, writePreference } from "../shared/prefsStore";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { ExportButton } from "./ExportButton";
import { Chip } from "./Chip";
import { FunnelView, ViewEmpty } from "./FunnelView";
import { PhaseStepper } from "./PhaseStepper";
import { ProjectStatusChip } from "./ProjectStatusChip";
import {
  filtersToQuery,
  hasActiveFilters,
  type FunnelFilters,
} from "./funnelFilters";
import { formatDate } from "./ProjectCommonSection";
import { nextStep } from "./projectNextStep";
import type {
  ProjectListItem,
  ProjectSort,
  ProjectSortField,
} from "./projectTypes";
import styles from "./ProjectTable.module.css";
import { projectPath, proposePath } from "./paths";

type Props = {
  filters: FunnelFilters;
  onSortChange: (sort: ProjectSort) => void;
  /** Wording of the intake entry point, or null when the caller may start none. */
  startLabel?: string | null;
  /** Admin-only path without the intake questions; the Actions menu shows it when set. */
  onAddWithoutQuestions?: () => void;
};

type Column = {
  key: string;
  header: string;
  sortField?: ProjectSortField;
  align?: "right";
  locked?: boolean;
};

export const TABLE_COLUMNS_KEY = "funnel.table.columns";

export const ALL_COLUMNS: Column[] = [
  { key: "identifier", header: "ID", sortField: "identifier", locked: true },
  { key: "title", header: "Title", sortField: "title", locked: true },
  { key: "phase", header: "Phase", sortField: "phase" },
  { key: "status", header: "Status", sortField: "status" },
  { key: "next_step", header: "Next step" },
  { key: "track", header: "Track" },
  { key: "division", header: "Division" },
  { key: "business_owner", header: "Business owner" },
  { key: "owner", header: "Project lead" },
  { key: "updated", header: "Updated", sortField: "updated_at" },
  {
    key: "last_checked",
    header: "Last checked",
    sortField: "last_reviewed_at",
  },
  {
    key: "next_decision",
    header: "Next decision",
    sortField: "next_decision_date",
  },
  { key: "priorities", header: "Strategic priorities" },
  { key: "technologies", header: "Technologies", align: "right" },
  {
    key: "open_actions",
    header: "Open actions",
    sortField: "due",
    align: "right",
  },
];

export const DEFAULT_COLUMN_KEYS = [
  "identifier",
  "title",
  "phase",
  "status",
  "next_step",
  "business_owner",
  "updated",
];

const WRAPPING = new Set(["title", "next_step", "priorities"]);

function readColumnKeys(): string[] {
  const stored = readPreference<unknown>(TABLE_COLUMNS_KEY, null);
  if (!Array.isArray(stored)) return DEFAULT_COLUMN_KEYS;
  const known = new Set(ALL_COLUMNS.map((c) => c.key));
  const keys = stored.filter(
    (k): k is string => typeof k === "string" && known.has(k),
  );
  return keys.length > 0 ? keys : DEFAULT_COLUMN_KEYS;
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
export function ProjectTable({
  filters,
  onSortChange,
  startLabel,
  onAddWithoutQuestions,
}: Props) {
  const navigate = useNavigate();
  const query = useMemo(() => filtersToQuery(filters), [filters]);
  const queryKey = JSON.stringify(query);
  const [items, setItems] = useState<ProjectListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [columnKeys, setColumnKeys] = useState<string[]>(readColumnKeys);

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

  function toggleColumn(key: string, on: boolean) {
    const next = ALL_COLUMNS.map((c) => c.key).filter((k) =>
      k === key ? on : columnKeys.includes(k),
    );
    setColumnKeys(next);
    writePreference(TABLE_COLUMNS_KEY, next);
  }

  const columns = ALL_COLUMNS.filter(
    (c) => c.locked || columnKeys.includes(c.key),
  );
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

  const dash = <span className={styles.muted}>None</span>;

  function cell(item: ProjectListItem, key: string): ReactNode {
    switch (key) {
      case "identifier":
        return item.identifier;
      case "title":
        return (
          <Link to={projectPath(item.identifier)} className={styles.title}>
            {item.title}
          </Link>
        );
      case "phase":
        return (
          <PhaseStepper
            index={item.phase_index}
            total={item.next_step.phase_count}
            label={item.phase_label}
          />
        );
      case "status":
        return <ProjectStatusChip status={item.status} />;
      case "next_step":
        return nextStep(item).text;
      case "track":
        return item.track_label ?? dash;
      case "division":
        return item.division ?? dash;
      case "business_owner":
        return item.business_owner?.name ?? dash;
      case "owner":
        return item.owner?.name ?? dash;
      case "updated":
        return formatDate(item.updated_at) || dash;
      case "last_checked":
        return item.last_reviewed_at ? (
          formatDate(item.last_reviewed_at)
        ) : (
          <span className={styles.muted}>Not yet</span>
        );
      case "next_decision":
        return item.next_decision_date ? (
          <span className={styles.decision}>
            {formatDate(item.next_decision_date)}
            {item.next_decision_overdue && <Chip tone="warning">Overdue</Chip>}
          </span>
        ) : (
          dash
        );
      case "priorities": {
        const names = (item.strategic_priorities ?? []).map((p) => p.name);
        return names.length > 0 ? names.join(", ") : dash;
      }
      case "technologies":
        return item.technologies.length;
      default:
        return item.open_action_count;
    }
  }

  const count = total === 1 ? "1 project" : `${total} projects`;

  return (
    <FunnelView
      title="All projects"
      intro={
        loading || error
          ? undefined
          : `${count}${items.length < total ? ` (showing ${items.length})` : ""}`
      }
      action={
        <div className={styles.tools}>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={pickerOpen}
            aria-controls="project-columns"
            onClick={() => setPickerOpen((open) => !open)}
          >
            Columns
            <Icon name="chevron-down" size={12} />
          </Button>
          <ExportButton onClick={handleDownload} />
          {onAddWithoutQuestions && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-haspopup="menu"
              aria-expanded={actionsOpen}
              onClick={() => setActionsOpen((open) => !open)}
            >
              Actions
              <Icon name="chevron-down" size={12} />
            </Button>
          )}
          {onAddWithoutQuestions && actionsOpen && (
            <div role="menu" className={`nd-menu ${styles.picker}`}>
              <button
                type="button"
                role="menuitem"
                className="nd-menu__item"
                onClick={() => {
                  setActionsOpen(false);
                  onAddWithoutQuestions();
                }}
              >
                Add without the questions
              </button>
            </div>
          )}
          {pickerOpen && (
            <fieldset
              id="project-columns"
              className={`nd-menu ${styles.picker}`}
            >
              <legend className={styles.srOnly}>Columns shown</legend>
              {ALL_COLUMNS.map((col) => (
                <label key={col.key} className={styles.pickerRow}>
                  <input
                    type="checkbox"
                    checked={col.locked || columnKeys.includes(col.key)}
                    disabled={col.locked}
                    onChange={(e) => toggleColumn(col.key, e.target.checked)}
                  />
                  {col.header}
                </label>
              ))}
            </fieldset>
          )}
        </div>
      }
    >
      <StatusBanner variant="error" message={error ?? exportError} />

      {loading && <LoadingState block>Loading projects…</LoadingState>}

      {!loading && !error && (
        <div className={`nd-table-wrap ${styles.tableWrap}`}>
          {items.length === 0 ? (
            <ViewEmpty
              title={
                hasActiveFilters(filters)
                  ? "No projects match the current filters."
                  : "No projects yet."
              }
              action={
                startLabel && (
                  <Link to={proposePath()} className="nd-action">
                    {startLabel}
                  </Link>
                )
              }
            />
          ) : (
            <table className={`nd-table ${styles.table}`} aria-label="Projects">
              <thead>
                <tr>
                  {columns.map((col) => {
                    const sorted = col.sortField === activeField;
                    return (
                      <th
                        key={col.key}
                        scope="col"
                        className={col.align ? "nd-table__num" : undefined}
                        aria-sort={
                          col.sortField
                            ? sorted
                              ? descending
                                ? "descending"
                                : "ascending"
                              : "none"
                            : undefined
                        }
                      >
                        {col.sortField ? (
                          <button
                            type="button"
                            className={styles.sortButton}
                            onClick={() => toggleSort(col.sortField!)}
                          >
                            {col.header}{" "}
                            <span
                              aria-hidden="true"
                              className={styles.sortGlyph}
                            >
                              {sorted && (
                                <Icon
                                  name={descending ? "arrow-down" : "arrow-up"}
                                  size={12}
                                />
                              )}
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
                  <tr
                    key={item.id}
                    className={styles.row}
                    data-clickable="true"
                    tabIndex={0}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest("a")) return;
                      navigate(projectPath(item.identifier));
                    }}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        navigate(projectPath(item.identifier));
                      }
                    }}
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        data-label={col.header}
                        className={`${styles.td} ${
                          col.key === "identifier" ? styles.id : ""
                        } ${col.key === "next_step" ? styles.nextStep : ""} ${
                          WRAPPING.has(col.key) ? styles.wrap : ""
                        } ${col.align ? "nd-table__num" : ""}`}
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
    </FunnelView>
  );
}
