import { useEffect, useState, type FormEvent } from "react";
import { Button } from "../shared/Button";
import { listTopics } from "../api/topics";
import { NominateTechnologyDialog } from "./NominateTechnologyDialog";
import { ErrorNote, useAction } from "./ProjectCommonSection";
import type { ProjectDetail, TechnologyChip } from "./projectTypes";
import styles from "./ProjectPage.module.css";

export const MAX_PROJECT_TECHNOLOGIES = 5;

type Candidate = {
  technologyId: string;
  name: string;
  registryStatus: string | null;
};

type Props = {
  linked: TechnologyChip[];
  onAdd: (technologyId: string, relevance: string) => Promise<unknown>;
  max?: number;
  projectIdentifier?: string;
  onNominated?: (detail: ProjectDetail) => void;
};

/**
 * Search the whole technology registry and link one with a required relevance line.
 *
 * The search is the registry search the Manage pages use, so Backlog, Adopted
 * and Archive entries are found as well as those on the radar.
 */
export function TechnologyPicker({
  linked,
  onAdd,
  max = MAX_PROJECT_TECHNOLOGIES,
  projectIdentifier,
  onNominated,
}: Props) {
  const [nominateOpen, setNominateOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Candidate[]>([]);
  const [picked, setPicked] = useState<Candidate | null>(null);
  const [relevance, setRelevance] = useState("");
  const { busy, error, run } = useAction();
  const full = linked.length >= max;

  useEffect(() => {
    const q = query.trim();
    if (full || picked || q.length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    listTopics({ search: q, limit: 10 })
      .then((topics) => {
        if (cancelled) return;
        const taken = new Set(linked.map((l) => l.technology_id));
        setResults(
          topics
            .filter((t) => t.technology_id && !taken.has(t.technology_id))
            .map((t) => ({
              technologyId: t.technology_id as string,
              name: t.canonical_name,
              registryStatus: t.registry_status ?? null,
            })),
        );
      })
      .catch(() => {
        if (!cancelled) setResults([]);
      });
    return () => {
      cancelled = true;
    };
  }, [query, picked, linked, full]);

  if (full) {
    return (
      <p className={styles.note}>
        A project can link to at most {max} technologies. Remove one to add
        another.
      </p>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!picked || !relevance.trim()) return;
    const ok = await run(() => onAdd(picked.technologyId, relevance.trim()));
    if (ok) {
      setPicked(null);
      setQuery("");
      setRelevance("");
    }
  }

  return (
    <>
      <form className={styles.form} onSubmit={submit}>
        {!picked ? (
          <>
            <input
              className={styles.input}
              aria-label="Search technologies to link"
              placeholder="Search technologies…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {results.length > 0 && (
              <ul
                className={styles.searchResults}
                aria-label="Technology results"
              >
                {results.map((r) => (
                  <li key={r.technologyId}>
                    <button type="button" onClick={() => setPicked(r)}>
                      {r.name}
                      {r.registryStatus && (
                        <span className={styles.note}> {r.registryStatus}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {projectIdentifier && (
              <p className={styles.note} style={{ margin: 0 }}>
                {query.trim().length >= 2 && results.length === 0
                  ? "No technology found. "
                  : ""}
                Not on the radar?{" "}
                <button
                  type="button"
                  className={styles.linkButton}
                  onClick={() => setNominateOpen(true)}
                >
                  Nominate a technology
                </button>
              </p>
            )}
          </>
        ) : (
          <>
            <p style={{ margin: 0 }}>
              Linking <strong>{picked.name}</strong>{" "}
              <button
                type="button"
                className={styles.linkButton}
                onClick={() => setPicked(null)}
              >
                Choose another
              </button>
            </p>
            <label className={styles.label}>
              Why is it relevant? (required)
              <textarea
                className={styles.input}
                rows={2}
                value={relevance}
                onChange={(e) => setRelevance(e.target.value)}
              />
            </label>
            <ErrorNote message={error} />
            <div>
              <Button
                type="submit"
                size="sm"
                disabled={busy || !relevance.trim()}
              >
                Link technology
              </Button>
            </div>
          </>
        )}
      </form>
      {projectIdentifier && (
        <NominateTechnologyDialog
          open={nominateOpen}
          projectIdentifier={projectIdentifier}
          initialName={query.trim()}
          onClose={() => setNominateOpen(false)}
          onNominated={(detail) => {
            setNominateOpen(false);
            setQuery("");
            onNominated?.(detail);
          }}
        />
      )}
    </>
  );
}
