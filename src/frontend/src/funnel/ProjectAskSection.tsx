import { useState, type FormEvent } from "react";
import { Button } from "../shared/Button";
import { Textarea } from "../shared/Textarea";
import {
  ErrorNote,
  SectionCard,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import { patchProject } from "../api/funnel";
import type { ViewerMode } from "./viewerMode";
import styles from "./ProjectPage.module.css";

/**
 * The one-line summary and what the project needs now. Prints nothing for an
 * empty request; hidden entirely for someone who cannot edit when both are empty.
 */
export function ProjectAskSection({
  detail,
  apply,
  viewer,
}: SectionProps & { viewer?: ViewerMode }) {
  const [editing, setEditing] = useState(false);
  const [summary, setSummary] = useState(detail.summary);
  const [ask, setAsk] = useState(detail.ask);
  const { busy, error, run } = useAction();
  const canEdit =
    detail.permissions.can_edit &&
    !detail.archived_at &&
    (viewer === undefined || viewer === "editor");

  async function save(event: FormEvent) {
    event.preventDefault();
    const ok = await run(() =>
      apply(patchProject(detail.identifier, { summary, ask })),
    );
    if (ok) setEditing(false);
  }

  if (!canEdit && !detail.summary && !detail.ask) return null;

  return (
    <SectionCard
      id="project-ask"
      title="What we need"
      actions={
        canEdit && !editing ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setSummary(detail.summary);
              setAsk(detail.ask);
              setEditing(true);
            }}
          >
            Edit
          </Button>
        ) : undefined
      }
    >
      {editing ? (
        <form className={styles.form} onSubmit={save}>
          <Textarea
            label="Summary"
            rows={2}
            maxLength={2000}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
          <Textarea
            label="What we need"
            rows={3}
            maxLength={2000}
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
          />
          <ErrorNote message={error} />
          <div className={styles.row}>
            <Button type="submit" size="sm" disabled={busy}>
              Save
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          {(detail.summary || canEdit) && (
            <p style={{ margin: 0 }}>{detail.summary || "No summary yet."}</p>
          )}
          {detail.ask && (
            <p className={styles.note} style={{ whiteSpace: "pre-wrap" }}>
              {detail.ask}
            </p>
          )}
        </>
      )}
    </SectionCard>
  );
}
