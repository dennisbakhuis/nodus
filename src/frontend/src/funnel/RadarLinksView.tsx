import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { listRadarMismatches } from "../api/funnelRadar";
import { RingBadge } from "../shared/RingBadge";
import { LoadingState } from "../shared/LoadingState";
import { TopicDetailModal } from "../topic-detail/TopicDetailModal";
import { PROJECT_STATUS_LABELS } from "./projectTypes";
import type { RadarMismatch } from "./radarTypes";
import styles from "./RadarLinks.module.css";
import { projectPath } from "./paths";

/**
 * Advisory list of places where the radar and the funnel disagree.
 *
 * A review aid for curators: nothing here changes a ring or a project.
 */
export function RadarLinksView() {
  const [items, setItems] = useState<RadarMismatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slug, setSlug] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listRadarMismatches()
      .then((result) => {
        if (!cancelled) setItems(result.items);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(
            e instanceof Error ? e.message : "Failed to load radar links",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className={styles.view}>
      <h1 className={styles.viewTitle}>Radar links</h1>
      <p className={styles.intro}>
        These are places where the radar and the projects tell a different
        story. This is a review aid: nothing is changed automatically, and the
        rings remain the curators&apos; judgement.
      </p>
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : items === null ? (
        <LoadingState />
      ) : items.length === 0 ? (
        <div className={styles.empty}>Radar and funnel agree</div>
      ) : (
        <ul className={styles.mismatchList} aria-label="Radar mismatches">
          {items.map((m) => (
            <li
              key={`${m.technology_id}-${m.reason_key}`}
              className={styles.mismatch}
            >
              <div className={styles.mismatchHead}>
                <button
                  type="button"
                  className={styles.toggle}
                  onClick={() => setSlug(m.topic_slug)}
                >
                  {m.name}
                </button>
                {m.ring ? (
                  <RingBadge ring={m.ring} />
                ) : (
                  <span className={styles.note}>{m.registry_status}</span>
                )}
              </div>
              <p style={{ margin: 0 }}>{m.reason}</p>
              {m.projects.length > 0 && (
                <p className={styles.meta}>
                  {m.projects.map((p, index) => (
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
      <TopicDetailModal
        slug={slug}
        open={slug !== null}
        onClose={() => setSlug(null)}
      />
    </div>
  );
}
