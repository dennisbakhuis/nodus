import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { getFunnelSummary, listProjects } from "../api/funnel";
import { listMethods } from "../api/methods";
import { useAuth } from "../shared/AuthContext";
import { useExportTarget } from "../shared/ExportContext";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { BoardCard, BoardCompactRow } from "./BoardCard";
import styles from "./Board.module.css";
import {
  filtersToQuery,
  hasActiveFilters,
  type FunnelFilters,
} from "./funnelFilters";
import type { MethodDefinition } from "./methodTypes";
import type { FunnelSummaryMethod, ProjectListItem } from "./projectTypes";

export const BOARD_PAGE_SIZE = 200;
export const BOARD_CAP = 500;

type Props = {
  filters: FunnelFilters;
  method: string;
  definition: MethodDefinition | null;
  isWriter: boolean;
  needsMethod: boolean;
};

type BoardColumn = { key: string; label: string; group: string | null };

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : "Failed to load projects";
}

function buildColumns(
  definition: MethodDefinition | null,
  items: ProjectListItem[],
): BoardColumn[] {
  const columns: BoardColumn[] = (definition?.phases ?? []).map((phase) => ({
    key: phase.key,
    label: phase.label,
    group: phase.group ?? null,
  }));
  const known = new Set(columns.map((c) => c.key));
  const extra = [...items]
    .sort((a, b) => a.phase_index - b.phase_index)
    .filter((item) => !known.has(item.phase_key));
  for (const item of extra) {
    if (known.has(item.phase_key)) continue;
    known.add(item.phase_key);
    columns.push({
      key: item.phase_key,
      label: item.phase_label,
      group: item.phase_group,
    });
  }
  return columns;
}

function groupBands(columns: BoardColumn[]) {
  const bands: { group: string | null; start: number; span: number }[] = [];
  columns.forEach((column, index) => {
    const last = bands[bands.length - 1];
    if (last && last.group !== null && last.group === column.group) {
      last.span += 1;
    } else {
      bands.push({ group: column.group, start: index, span: 1 });
    }
  });
  return bands;
}

async function loadAll(
  query: ReturnType<typeof filtersToQuery>,
): Promise<{ items: ProjectListItem[]; total: number }> {
  const items: ProjectListItem[] = [];
  let total = 0;
  while (items.length < BOARD_CAP) {
    const limit = Math.min(BOARD_PAGE_SIZE, BOARD_CAP - items.length);
    const page = await listProjects({ ...query, limit, offset: items.length });
    total = page.total;
    items.push(...page.items);
    if (page.items.length === 0 || items.length >= total) break;
  }
  return { items, total };
}

function StripSection({
  id,
  label,
  items,
  open,
  onToggle,
}: {
  id: string;
  label: string;
  items: ProjectListItem[];
  open: boolean;
  onToggle: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className={styles.strip}>
      <button
        type="button"
        className={styles.stripToggle}
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
      >
        {label} ({items.length})
      </button>
      {open && (
        <div id={id}>
          {items.map((item) => (
            <BoardCompactRow key={item.id} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Board of the selected method: one column per phase, one card per project. */
export function Board({
  filters,
  method,
  definition,
  isWriter,
  needsMethod,
}: Props) {
  const query = useMemo(
    () => ({
      ...filtersToQuery(filters),
      method: method || undefined,
      sort: undefined,
    }),
    [filters, method],
  );
  const queryKey = JSON.stringify(query);
  const [items, setItems] = useState<ProjectListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<FunnelSummaryMethod | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [earlierRunning, setEarlierRunning] = useState(0);
  const { setTarget: setExportTarget } = useExportTarget();
  const { isAdmin } = useAuth();

  useEffect(() => {
    if (needsMethod || !method) {
      setEarlierRunning(0);
      return;
    }
    let cancelled = false;
    listMethods()
      .then((methods) => {
        if (cancelled) return;
        const found = methods.find((m) => m.key === method);
        const published = found?.published_version?.version;
        const running = (found?.projects_by_version ?? [])
          .filter((p) => published !== undefined && p.version < published)
          .reduce((sum, p) => sum + p.running, 0);
        setEarlierRunning(running);
      })
      .catch(() => {
        if (!cancelled) setEarlierRunning(0);
      });
    return () => {
      cancelled = true;
    };
  }, [method, needsMethod]);

  useEffect(() => {
    if (needsMethod) {
      setItems([]);
      setTotal(0);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadAll(JSON.parse(queryKey))
      .then((result) => {
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.total);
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
  }, [queryKey, needsMethod]);

  useEffect(() => {
    if (needsMethod) {
      setSummary(null);
      return;
    }
    let cancelled = false;
    getFunnelSummary()
      .then((data) => {
        if (cancelled) return;
        setSummary(
          data.methods.find((m) => m.method_key === method) ??
            (method ? null : (data.methods[0] ?? null)),
        );
      })
      .catch(() => {
        if (!cancelled) setSummary(null);
      });
    return () => {
      cancelled = true;
    };
  }, [method, needsMethod, items.length]);

  useEffect(() => {
    setExportTarget({
      mode: "projects",
      fileBase: "projects",
      rows: items as unknown as Record<string, unknown>[],
    });
    return () => setExportTarget(null);
  }, [items, setExportTarget]);

  const columns = useMemo(
    () => buildColumns(definition, items),
    [definition, items],
  );
  const bands = useMemo(() => groupBands(columns), [columns]);

  const byPhase = useMemo(() => {
    const map = new Map<
      string,
      {
        cards: ProjectListItem[];
        hold: ProjectListItem[];
        stopped: ProjectListItem[];
      }
    >();
    const completed: ProjectListItem[] = [];
    for (const item of items) {
      if (item.status === "completed") {
        completed.push(item);
        continue;
      }
      const slot = map.get(item.phase_key) ?? {
        cards: [],
        hold: [],
        stopped: [],
      };
      if (item.status === "on_hold") slot.hold.push(item);
      else if (item.status === "stopped") slot.stopped.push(item);
      else slot.cards.push(item);
      map.set(item.phase_key, slot);
    }
    return { map, completed };
  }, [items]);

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const template = `repeat(${columns.length}, minmax(240px, 1fr)) 200px`;
  const capped = total > items.length;
  const maxPhase = Math.max(1, ...(summary?.phases.map((p) => p.total) ?? [1]));

  return (
    <div className={styles.root}>
      {summary && summary.phases.length > 0 && (
        <ol className={styles.summary} aria-label="Funnel summary">
          {summary.phases.map((phase, index) => (
            <li key={phase.key} className={styles.summaryItem}>
              <span className={styles.summaryCount}>{phase.total}</span>
              <span
                className={styles.summaryBar}
                style={{
                  width: `${Math.max(8, (phase.total / maxPhase) * 100)}%`,
                }}
                aria-hidden="true"
              />
              <span>
                {index + 1} · {phase.label}
              </span>
            </li>
          ))}
        </ol>
      )}
      {earlierRunning > 0 && (
        <div className={styles.versionStrip} role="note">
          {earlierRunning === 1
            ? "1 project still runs"
            : `${earlierRunning} projects still run`}{" "}
          on an earlier version of this process.
          {isAdmin && (
            <>
              {" "}
              <Link to="/manage/process">Open the Process page</Link>
            </>
          )}
        </div>
      )}
      <StatusBanner variant="error" message={error} />
      {capped && !loading && (
        <div className={styles.note} role="note">
          Showing the first {items.length} of {total} projects. Narrow the
          filters to see the rest.
        </div>
      )}
      {loading && <LoadingState block>Loading board…</LoadingState>}
      {needsMethod && (
        <div className={styles.empty}>
          Choose a method in the sidebar to see its board.
        </div>
      )}
      {!needsMethod && !loading && !error && items.length === 0 && (
        <div className={styles.empty}>
          {hasActiveFilters(filters) ? (
            "No projects match the current filters."
          ) : (
            <>
              <strong>No projects yet</strong>
              {isWriter && (
                <div>Use + Add in the header to add the first project.</div>
              )}
            </>
          )}
        </div>
      )}
      {!loading && !error && items.length > 0 && (
        <div className={styles.scroller}>
          <div className={styles.inner}>
            <div className={styles.stickyHead}>
              <div
                className={styles.grid}
                style={{ gridTemplateColumns: template }}
              >
                {bands.map((band) => (
                  <div
                    key={band.start}
                    className={band.group ? styles.band : styles.bandEmpty}
                    style={{
                      gridColumn: `${band.start + 1} / span ${band.span}`,
                    }}
                  >
                    {band.group}
                  </div>
                ))}
              </div>
              <div
                className={styles.grid}
                style={{ gridTemplateColumns: template }}
              >
                {columns.map((column, index) => (
                  <div key={column.key} className={styles.colHead}>
                    <h3 className={styles.colTitle}>
                      {index + 1} · {column.label}
                    </h3>
                    <span className={styles.colCount}>
                      {byPhase.map.get(column.key)?.cards.length ?? 0}
                    </span>
                  </div>
                ))}
                <div className={styles.colHead}>
                  <h3 className={styles.colTitle}>
                    Completed ({byPhase.completed.length})
                  </h3>
                </div>
              </div>
            </div>
            <div
              className={styles.grid}
              style={{ gridTemplateColumns: template }}
            >
              {columns.map((column) => {
                const slot = byPhase.map.get(column.key);
                return (
                  <div
                    key={column.key}
                    className={styles.column}
                    role="group"
                    aria-label={column.label}
                  >
                    {slot?.cards.map((item) => (
                      <BoardCard key={item.id} item={item} />
                    ))}
                    <StripSection
                      id={`hold-${column.key}`}
                      label="On hold"
                      items={slot?.hold ?? []}
                      open={open.has(`hold-${column.key}`)}
                      onToggle={() => toggle(`hold-${column.key}`)}
                    />
                    <StripSection
                      id={`stopped-${column.key}`}
                      label="Stopped here"
                      items={slot?.stopped ?? []}
                      open={open.has(`stopped-${column.key}`)}
                      onToggle={() => toggle(`stopped-${column.key}`)}
                    />
                  </div>
                );
              })}
              <div
                className={styles.column}
                role="group"
                aria-label="Completed"
              >
                <StripSection
                  id="completed"
                  label="Show completed"
                  items={byPhase.completed}
                  open={open.has("completed")}
                  onToggle={() => toggle("completed")}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
