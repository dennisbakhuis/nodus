import { useEffect, useState, type FormEvent } from "react";
import {
  listStrategicPriorities,
  removeProjectPriority,
  setProjectPriority,
} from "../api/funnel";
import { Button } from "../shared/Button";
import { Chip } from "./Chip";
import { AddChip } from "./AddChips";
import { ProjectAddReveal } from "./ProjectAddReveal";
import {
  ErrorNote,
  SectionCard,
  errorText,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import {
  CONTRIBUTION_MAX,
  type ProjectPriorityLink,
  type StrategicPriority,
} from "./projectTypes";
import styles from "./ProjectPage.module.css";
import lower from "./ProjectLower.module.css";

function PriorityRow({
  link,
  canEdit,
  detail,
  apply,
}: { link: ProjectPriorityLink; canEdit: boolean } & SectionProps) {
  const [editing, setEditing] = useState(false);
  const [contribution, setContribution] = useState(link.contribution);
  const { busy, error, run } = useAction();

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!contribution.trim()) return;
    const ok = await run(() =>
      apply(
        setProjectPriority(detail.identifier, link.id, contribution.trim()),
      ),
    );
    if (ok) setEditing(false);
  }

  return (
    <li className={lower.entry}>
      <div className={lower.entryMain}>
        <div className={lower.entryTitle}>
          <span className={lower.subhead}>{link.name}</span>
          {link.archived && <Chip tone="neutral">Archived</Chip>}
        </div>
        {editing ? (
          <form className={styles.row} onSubmit={save}>
            <input
              aria-label={`Contribution to ${link.name}`}
              className={styles.input}
              style={{ flex: 1 }}
              maxLength={CONTRIBUTION_MAX}
              value={contribution}
              onChange={(e) => setContribution(e.target.value)}
            />
            <Button
              type="submit"
              size="xs"
              disabled={busy || !contribution.trim()}
            >
              Save contribution
            </Button>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
          </form>
        ) : (
          <p className={lower.muted}>{link.contribution}</p>
        )}
        <ErrorNote message={error} />
      </div>
      {canEdit && !editing && (
        <div className={lower.rowActions}>
          <Button
            size="xs"
            variant="ghost"
            aria-label={`Edit contribution to ${link.name}`}
            onClick={() => {
              setContribution(link.contribution);
              setEditing(true);
            }}
          >
            Edit
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            aria-label={`Remove ${link.name}`}
            onClick={() =>
              void run(() =>
                apply(removeProjectPriority(detail.identifier, link.id)),
              )
            }
          >
            Remove
          </Button>
        </div>
      )}
    </li>
  );
}

function AddPriority({
  detail,
  apply,
  close,
}: SectionProps & { close: () => void }) {
  const [options, setOptions] = useState<StrategicPriority[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [priorityId, setPriorityId] = useState("");
  const [contribution, setContribution] = useState("");
  const { busy, error, run } = useAction();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await listStrategicPriorities();
        if (!cancelled) setOptions(data.items);
      } catch (e) {
        if (!cancelled) setLoadError(errorText(e));
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const linked = new Set((detail.strategic_priorities ?? []).map((p) => p.id));
  const available = options.filter((o) => !o.archived && !linked.has(o.id));
  const valid = priorityId !== "" && contribution.trim() !== "";

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const ok = await run(() =>
      apply(
        setProjectPriority(detail.identifier, priorityId, contribution.trim()),
      ),
    );
    if (ok) close();
  }

  if (loadError) return <ErrorNote message={loadError} />;
  if (available.length === 0) {
    return <p className={lower.help}>No other strategic priority to add.</p>;
  }

  return (
    <form className={styles.row} onSubmit={add}>
      <select
        aria-label="Strategic priority"
        className="nd-input nd-input--md"
        style={{ width: 220 }}
        value={priorityId}
        onChange={(e) => setPriorityId(e.target.value)}
      >
        <option value="">Choose a priority</option>
        {available.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      <input
        aria-label="How this project contributes"
        className={styles.input}
        style={{ flex: 1, minWidth: 220 }}
        placeholder="How this project contributes"
        maxLength={CONTRIBUTION_MAX}
        value={contribution}
        onChange={(e) => setContribution(e.target.value)}
      />
      <Button type="submit" size="sm" disabled={busy || !valid}>
        Add priority
      </Button>
      <ErrorNote message={error} />
    </form>
  );
}

/**
 * The strategic priorities a project contributes to, each with its contribution line.
 *
 * Without links the section is one "+ Strategic priority" chip for editors
 * and not shown to readers.
 */
export function ProjectPrioritiesSection({ detail, apply }: SectionProps) {
  const canEdit = detail.permissions.can_edit && !detail.archived_at;
  const links = detail.strategic_priorities ?? [];
  const form = (close: () => void) => (
    <AddPriority detail={detail} apply={apply} close={close} />
  );
  if (links.length === 0 && !canEdit) return null;
  return (
    <SectionCard id="project-priorities" title="Strategic priorities">
      {links.length === 0 ? (
        <AddChip label="Strategic priority">{form}</AddChip>
      ) : (
        <ul className={lower.entries} aria-label="Strategic priorities">
          {links.map((link) => (
            <PriorityRow
              key={link.id}
              link={link}
              canEdit={canEdit}
              detail={detail}
              apply={apply}
            />
          ))}
        </ul>
      )}
      {canEdit && links.length > 0 && (
        <ProjectAddReveal label="Add strategic priority">
          {form}
        </ProjectAddReveal>
      )}
    </SectionCard>
  );
}
