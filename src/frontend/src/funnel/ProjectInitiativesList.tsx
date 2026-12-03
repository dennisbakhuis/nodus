import { useCallback, useEffect, useState } from "react";
import {
  linkProjectInitiative,
  listProjectInitiatives,
  unlinkProjectInitiative,
} from "../api/funnelRadar";
import { listInitiatives } from "../api/initiatives";
import { Button } from "../shared/Button";
import { ErrorNote, useAction } from "./ProjectCommonSection";
import type { TechnologyChip } from "./projectTypes";
import type { ProjectInitiative } from "./radarTypes";
import styles from "./ProjectPage.module.css";

type Candidate = { id: string; title: string; technologyName: string };

type Props = {
  identifier: string;
  technologies: TechnologyChip[];
  canEdit: boolean;
};

/**
 * Initiatives linked to a project, with link and unlink for editors.
 *
 * Linking offers the initiatives of the project's linked technologies that
 * are not linked yet. The initiatives themselves are never changed here.
 */
export function ProjectInitiativesList({
  identifier,
  technologies,
  canEdit,
}: Props) {
  const [items, setItems] = useState<ProjectInitiative[] | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [choice, setChoice] = useState("");
  const { busy, error, run, setError } = useAction();
  const technologyKey = technologies.map((t) => t.technology_id).join(",");

  useEffect(() => {
    let cancelled = false;
    listProjectInitiatives(identifier)
      .then((rows) => {
        if (!cancelled) setItems(rows);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [identifier]);

  useEffect(() => {
    if (!canEdit) return;
    let cancelled = false;
    Promise.all(
      technologies.map((t) =>
        listInitiatives(t.technology_id)
          .then((rows) =>
            rows.map((r) => ({
              id: r.id,
              title: r.title,
              technologyName: t.name,
            })),
          )
          .catch(() => [] as Candidate[]),
      ),
    ).then((groups) => {
      if (!cancelled) setCandidates(groups.flat());
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, technologyKey]);

  const apply = useCallback(async (task: Promise<ProjectInitiative[]>) => {
    setItems(await task);
  }, []);

  if (items === null) return null;

  const linkedIds = new Set(items.map((i) => i.initiative_id));
  const available = candidates.filter((c) => !linkedIds.has(c.id));

  async function link() {
    if (!choice) return;
    setError(null);
    const ok = await run(() =>
      apply(linkProjectInitiative(identifier, choice)),
    );
    if (ok) setChoice("");
  }

  return (
    <>
      <h3 style={{ margin: 0, fontSize: "var(--font-size-body)" }}>
        Linked initiatives
      </h3>
      {items.length === 0 ? (
        <p className={styles.note}>No initiatives linked.</p>
      ) : (
        <ul className={styles.list} aria-label="Linked initiatives">
          {items.map((i) => (
            <li key={i.initiative_id} className={styles.item}>
              <div className={styles.grow}>
                <strong>{i.title}</strong>{" "}
                <span className={styles.chip}>{i.status}</span>
                <p className={styles.note}>
                  {i.technology_name}
                  {i.description ? ` · ${i.description}` : ""}
                </p>
              </div>
              {canEdit && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Unlink initiative ${i.title}`}
                  onClick={() =>
                    void run(() =>
                      apply(
                        unlinkProjectInitiative(identifier, i.initiative_id),
                      ),
                    )
                  }
                >
                  Unlink
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && available.length > 0 && (
        <div className={styles.row}>
          <select
            aria-label="Initiative to link"
            className={styles.input}
            style={{ flex: 1 }}
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
          >
            <option value="">Choose an initiative…</option>
            {available.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.technologyName})
              </option>
            ))}
          </select>
          <Button
            size="sm"
            disabled={busy || !choice}
            onClick={() => void link()}
          >
            Link initiative
          </Button>
        </div>
      )}
      <ErrorNote message={error} />
    </>
  );
}
