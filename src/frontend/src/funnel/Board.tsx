import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { listProjects } from "../api/funnel";
import { listMethods } from "../api/methods";
import { useAuth } from "../shared/AuthContext";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { BoardCard, BoardCompactRow } from "./BoardCard";
import { ExportButton } from "./ExportButton";
import { Icon } from "../shared/Icon";
import { FunnelGraphic } from "./FunnelGraphic";
import { FunnelView } from "./FunnelView";
import { proposePath } from "./paths";
import { useStartLabel } from "./useStartLabel";
import styles from "./Board.module.css";
import {
  filtersToQuery,
  hasActiveFilters,
  type FunnelFilters,
} from "./funnelFilters";
import type { MethodDefinition } from "./methodTypes";
import { downloadProjectsCsv } from "./projectRowsCsv";
import type { FunnelSummaryMethod, ProjectListItem } from "./projectTypes";

export const BOARD_PAGE_SIZE = 200;
export const BOARD_CAP = 500;

type Props = {
  filters: FunnelFilters;
  method: string;
  definition: MethodDefinition | null;
  summary: FunnelSummaryMethod[];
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
  lane = false,
}: {
  lane?: boolean;
  id: string;
  label: string;
  items: ProjectListItem[];
  open: boolean;
  onToggle: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className={lane ? styles.lane : styles.strip}>
      <button
        type="button"
        className={styles.stripToggle}
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
      >
        <Icon name="chevron-right" size={12} className="nd-chevron" />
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

/** Board of the selected process: one column per phase, one card per project. */
export function Board({ filters, method, definition, summary }: Props) {
  const entryLabel = useStartLabel();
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
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [earlierRunning, setEarlierRunning] = useState(0);
  const { isAdmin } = useAuth();
  const methodSummary = summary.find((m) => m.method_key === method) ?? null;

  useEffect(() => {
    if (!method) {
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
  }, [method]);

  useEffect(() => {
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
  }, [queryKey]);

  const columns = useMemo(
    () => buildColumns(definition, items),
    [definition, items],
  );

  const grouped = useMemo(() => {
    const map = new Map<
      string,
      { cards: ProjectListItem[]; hold: ProjectListItem[] }
    >();
    const ended: ProjectListItem[] = [];
    for (const item of items) {
      if (item.status === "completed" || item.status === "stopped") {
        ended.push(item);
        continue;
      }
      const slot = map.get(item.phase_key) ?? { cards: [], hold: [] };
      if (item.status === "on_hold") slot.hold.push(item);
      else slot.cards.push(item);
      map.set(item.phase_key, slot);
    }
    return { map, ended };
  }, [items]);

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const capped = total > items.length;
  const empty = !loading && !error && items.length === 0;

  return (
    <FunnelView
      title="Funnel board"
      intro={methodSummary ? methodSummary.method_name : undefined}
      action={
        <ExportButton
          disabled={items.length === 0}
          onClick={() =>
            downloadProjectsCsv(
              "projects",
              items as unknown as Record<string, unknown>[],
            )
          }
        />
      }
    >
      {methodSummary && methodSummary.phases.length > 0 && (
        <FunnelGraphic summary={methodSummary} />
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
      {empty && (
        <div className={styles.empty}>
          {hasActiveFilters(filters) ? (
            "No projects match the current filters."
          ) : (
            <>
              <strong>No projects yet</strong>
              {entryLabel && (
                <>
                  {" "}
                  <Link to={proposePath()} className="nd-action">
                    {entryLabel}
                  </Link>
                </>
              )}
            </>
          )}
        </div>
      )}
      {!loading && !error && items.length > 0 && (
        <>
          <div
            className={styles.scroller}
            tabIndex={0}
            role="region"
            aria-label="Board columns"
          >
            <div
              className={styles.grid}
              style={{ "--columns": columns.length } as CSSProperties}
            >
              {columns.map((column, index) => {
                const slot = grouped.map.get(column.key);
                const previous = columns[index - 1];
                const showGroup =
                  column.group && column.group !== previous?.group;
                return (
                  <section
                    key={column.key}
                    className={styles.column}
                    aria-label={column.label}
                  >
                    <header className={styles.colHead}>
                      {column.group && (
                        <span className={styles.band}>
                          {showGroup ? column.group : "\u00a0"}
                        </span>
                      )}
                      <div className={styles.colTitleRow}>
                        <h3 className={styles.colTitle}>
                          <span className={styles.colNumber}>{index + 1}</span>
                          <span className={styles.colSep}>. </span>
                          {column.label}
                        </h3>
                        <span className={styles.colCount}>
                          {slot?.cards.length ?? 0}
                        </span>
                      </div>
                    </header>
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
                  </section>
                );
              })}
            </div>
          </div>
          <StripSection
            id="ended"
            label="Stopped / Completed"
            items={grouped.ended}
            open={open.has("ended")}
            onToggle={() => toggle("ended")}
            lane
          />
        </>
      )}
    </FunnelView>
  );
}
