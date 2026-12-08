import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { listRadarMismatches } from "../api/funnelRadar";
import { LoadingState } from "../shared/LoadingState";
import { TopicDetailModal } from "../topic-detail/TopicDetailModal";
import { FunnelView, ViewEmpty } from "./FunnelView";
import { PROJECT_STATUS_LABELS } from "./projectTypes";
import type { MismatchReasonKey, RadarMismatch } from "./radarTypes";
import styles from "./RadarLinks.module.css";
import { projectPath } from "./paths";

const VISIBLE_COUNT = 5;

const REASON_TITLES: Record<MismatchReasonKey, string> = {
  invest_without_active_project: "Invest without an active project",
  monitor_with_late_project: "Monitor with a project in a late phase",
  inactive_with_active_projects: "Not on the radar, but projects are active",
  all_projects_stopped: "Every linked project has stopped",
};

const RING_COLORS: Record<string, string> = {
  Invest: "var(--color-ring-invest)",
  Pilot: "var(--color-ring-pilot)",
  Explore: "var(--color-ring-explore)",
  Monitor: "var(--color-ring-monitor)",
};

type Group = {
  key: MismatchReasonKey;
  title: string;
  description: string;
  items: RadarMismatch[];
};

function groupByReason(items: RadarMismatch[]): Group[] {
  const groups = new Map<MismatchReasonKey, RadarMismatch[]>();
  for (const item of items) {
    groups.set(item.reason_key, [...(groups.get(item.reason_key) ?? []), item]);
  }
  return [...groups.entries()].map(([key, rows]) => {
    const same = rows.every((r) => r.reason === rows[0]!.reason);
    return {
      key,
      title: REASON_TITLES[key] ?? key,
      description: same ? rows[0]!.reason : "",
      items: rows,
    };
  });
}

function TechChip({
  item,
  onOpen,
}: {
  item: RadarMismatch;
  onOpen: (slug: string) => void;
}) {
  const style = {
    "--ring-color": item.ring ? RING_COLORS[item.ring] : undefined,
  } as CSSProperties;
  return (
    <span className={styles.techChip} style={style}>
      <span className={styles.techDot} aria-hidden="true" />
      <button
        type="button"
        className={styles.techName}
        onClick={() => onOpen(item.topic_slug)}
      >
        {item.name}
      </button>
      <span className={styles.techRing}>
        {item.ring ?? item.registry_status}
      </span>
    </span>
  );
}

function ReasonCard({
  group,
  onOpen,
}: {
  group: Group;
  onOpen: (slug: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const compact = group.items.every((i) => i.projects.length === 0);
  const hidden = group.items.length - VISIBLE_COUNT;
  const shown =
    expanded || hidden <= 0 ? group.items : group.items.slice(0, VISIBLE_COUNT);
  return (
    <li className={styles.reasonCard}>
      <h2 className={styles.reasonTitle}>
        {group.title} <span className={styles.count}>{group.items.length}</span>
      </h2>
      {group.description && (
        <p className={styles.reasonText}>{group.description}</p>
      )}
      {compact ? (
        <ul className={styles.techChips} aria-label={group.title}>
          {shown.map((item) => (
            <li key={item.technology_id}>
              <TechChip item={item} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      ) : (
        <ul className={styles.techRows} aria-label={group.title}>
          {shown.map((item) => (
            <li key={item.technology_id} className={styles.techRow}>
              <div>
                <TechChip item={item} onOpen={onOpen} />
              </div>
              {!group.description && (
                <p className={styles.reasonText}>{item.reason}</p>
              )}
              {item.projects.length > 0 && (
                <p className={styles.reasonText}>
                  {item.projects.map((p, index) => (
                    <span key={p.identifier}>
                      {index > 0 ? ", " : ""}
                      <Link to={projectPath(p.identifier)}>
                        {p.identifier}
                      </Link>{" "}
                      {p.title} ({p.phase_label},{" "}
                      {PROJECT_STATUS_LABELS[p.status] ?? p.status})
                    </span>
                  ))}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <button
          type="button"
          className={styles.moreButton}
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? "Show fewer" : `Show all ${group.items.length}`}
        </button>
      )}
    </li>
  );
}

/**
 * Advisory check of where the radar and the projects disagree.
 *
 * A review aid for curators: nothing here changes a ring or a project.
 */
export function RadarLinksView() {
  const [items, setItems] = useState<RadarMismatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [filter, setFilter] = useState<MismatchReasonKey | null>(null);

  useEffect(() => {
    let cancelled = false;
    listRadarMismatches()
      .then((result) => {
        if (!cancelled) setItems(result.items);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(
            e instanceof Error ? e.message : "Failed to load the radar check",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const groups = useMemo(() => groupByReason(items ?? []), [items]);
  const noLinks =
    items !== null &&
    items.length > 0 &&
    items.every((i) => i.projects.length === 0);
  const visible = filter ? groups.filter((g) => g.key === filter) : groups;

  let body;
  if (error) {
    body = (
      <p role="alert" className={styles.error}>
        {error}
      </p>
    );
  } else if (items === null) {
    body = <LoadingState />;
  } else if (items.length === 0) {
    body = (
      <ViewEmpty title="Radar and projects agree">
        Technologies whose ring and linked projects tell a different story
        appear here.
      </ViewEmpty>
    );
  } else if (noLinks) {
    body = (
      <ViewEmpty title="No project is linked to a technology yet">
        Link technologies on a project page to see where radar and projects
        disagree.
      </ViewEmpty>
    );
  } else {
    body = (
      <>
        {groups.length > 1 && (
          <div
            className={styles.filters}
            role="group"
            aria-label="Filter by reason"
          >
            <button
              type="button"
              className={`${styles.filterChip} ${filter === null ? styles.filterActive : ""}`}
              aria-pressed={filter === null}
              onClick={() => setFilter(null)}
            >
              All ({items.length})
            </button>
            {groups.map((g) => (
              <button
                key={g.key}
                type="button"
                className={`${styles.filterChip} ${filter === g.key ? styles.filterActive : ""}`}
                aria-pressed={filter === g.key}
                onClick={() => setFilter(g.key)}
              >
                {g.title} ({g.items.length})
              </button>
            ))}
          </div>
        )}
        <ul className={styles.reasonList} aria-label="Radar mismatches">
          {visible.map((g) => (
            <ReasonCard key={g.key} group={g} onOpen={setSlug} />
          ))}
        </ul>
      </>
    );
  }

  return (
    <FunnelView
      title="Radar check"
      width="text"
      intro="Places where the radar and the projects tell a different story. This is a review aid: nothing is changed automatically, and the rings remain the curators' judgement."
    >
      {body}
      <TopicDetailModal
        slug={slug}
        open={slug !== null}
        onClose={() => setSlug(null)}
      />
    </FunnelView>
  );
}
