import { useEffect, useState } from "react";
import { getTechnologyEvidence } from "../api/funnelRadar";
import { useFunnelAccess } from "../shared/CapabilityRoute";
import { PROJECT_STATUS_LABELS } from "./projectTypes";
import type { TechnologyEvidence } from "./radarTypes";
import styles from "./RadarLinks.module.css";
import { projectPath } from "./paths";

type Props = {
  technologyId: string | null | undefined;
};

/**
 * Read-only line on the projects linked to a technology, for the ring dialog.
 *
 * Renders nothing without funnel access, without linked projects or when the
 * evidence cannot be read. It is context for the curators; it never proposes
 * a ring.
 */
export function ProjectEvidenceLine({ technologyId }: Props) {
  const { canView } = useFunnelAccess();
  const [evidence, setEvidence] = useState<TechnologyEvidence | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!canView || !technologyId) {
      setEvidence(null);
      return;
    }
    let cancelled = false;
    getTechnologyEvidence(technologyId)
      .then((result) => {
        if (!cancelled) setEvidence(result);
      })
      .catch(() => {
        if (!cancelled) setEvidence(null);
      });
    return () => {
      cancelled = true;
    };
  }, [canView, technologyId]);

  if (!canView || !evidence || evidence.projects.length === 0) return null;

  return (
    <div className={styles.evidence} aria-label="Linked projects">
      <div className={styles.summaryRow}>
        <p className={styles.summary}>{evidence.summary}</p>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "Hide projects" : "Show projects"}
        </button>
      </div>
      {open && (
        <ul className={styles.projects}>
          {evidence.projects.map((p) => (
            <li key={p.identifier} className={styles.project}>
              <a
                href={projectPath(p.identifier)}
                target="_blank"
                rel="noreferrer"
              >
                {p.identifier}
              </a>{" "}
              {p.title}
              <p className={styles.meta}>
                {p.phase_label} · {PROJECT_STATUS_LABELS[p.status] ?? p.status}
                {p.last_decision?.outcome_label
                  ? ` · Last decision: ${p.last_decision.outcome_label}${
                      p.last_decision.checkpoint_label
                        ? ` at ${p.last_decision.checkpoint_label}`
                        : ""
                    }`
                  : ""}
              </p>
              <p className={styles.meta}>Relevance: {p.relevance}</p>
              {p.status === "stopped" && p.lesson_learned && (
                <p className={styles.lesson}>
                  Lesson learned: {p.lesson_learned}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className={styles.caption}>
        Context only. The ring remains the curators&apos; judgement.
      </p>
    </div>
  );
}
