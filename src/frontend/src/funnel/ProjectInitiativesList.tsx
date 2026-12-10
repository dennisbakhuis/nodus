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
import { Chip } from "./Chip";
import { AddChip } from "./AddChips";
import { InfoHeading } from "./InfoToggle";
import { ProjectAddReveal } from "./ProjectAddReveal";
import styles from "./ProjectPage.module.css";
import lower from "./ProjectLower.module.css";

type Candidate = { id: string; title: string; technologyName: string };

type Props = {
  identifier: string;
  technologies: TechnologyChip[];
  canEdit: boolean;
  /** Called with the number of linked initiatives once they are known and when they change. */
  onLoaded?: (count: number) => void;
};

/**
 * Initiatives linked to a project, with link and unlink for editors.
 *
 * Linking offers the initiatives of the project's linked technologies that
 * are not linked yet. The initiatives themselves are never changed here.
 * Without links the group is one "+ Initiative" chip for editors, who have
 * something to link, and nothing for readers.
 */
export function ProjectInitiativesList({
  identifier,
  technologies,
  canEdit,
  onLoaded,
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

  useEffect(() => {
    if (items !== null) onLoaded?.(items.length);
  }, [items, onLoaded]);

  const apply = useCallback(async (task: Promise<ProjectInitiative[]>) => {
    setItems(await task);
  }, []);

  if (items === null) return null;

  const linkedIds = new Set(items.map((i) => i.initiative_id));
  const available = candidates.filter((c) => !linkedIds.has(c.id));

  async function link(): Promise<boolean> {
    if (!choice) return false;
    setError(null);
    const ok = await run(() =>
      apply(linkProjectInitiative(identifier, choice)),
    );
    if (ok) setChoice("");
    return ok;
  }

  const linkForm = (close: () => void) => (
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
        onClick={() => void link().then((ok) => ok && close())}
      >
        Link initiative
      </Button>
    </div>
  );

  if (items.length === 0) {
    if (!canEdit || available.length === 0) return null;
    return (
      <>
        <AddChip label="Initiative" order={2}>
          {linkForm}
        </AddChip>
        <ErrorNote message={error} />
      </>
    );
  }

  return (
    <div className={lower.group}>
      <InfoHeading
        heading={<h3 className={lower.subhead}>Linked initiatives</h3>}
        label="Linked initiatives"
        text="An initiative is a note on a technology about activity that already exists. Linking one shows this project as its continuation."
      />
      <ul className={lower.entries} aria-label="Linked initiatives">
        {items.map((i) => (
          <li key={i.initiative_id} className={lower.entry}>
            <div className={lower.entryMain}>
              <div className={lower.entryTitle}>
                <strong>{i.title}</strong>
                <Chip tone="neutral">{i.status}</Chip>
              </div>
              <p className={lower.muted}>
                {i.technology_name}
                {i.description ? `: ${i.description}` : ""}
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
                    apply(unlinkProjectInitiative(identifier, i.initiative_id)),
                  )
                }
              >
                Unlink
              </Button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && available.length > 0 && (
        <ProjectAddReveal label="Link initiative">{linkForm}</ProjectAddReveal>
      )}
      <ErrorNote message={error} />
    </div>
  );
}
