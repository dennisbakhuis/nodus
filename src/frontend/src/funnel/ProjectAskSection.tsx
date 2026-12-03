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
import styles from "./ProjectPage.module.css";

/** The one-line summary and the free-text ask. */
export function ProjectAskSection({ detail, apply }: SectionProps) {
  const [editing, setEditing] = useState(false);
  const [summary, setSummary] = useState(detail.summary);
  const [ask, setAsk] = useState(detail.ask);
  const { busy, error, run } = useAction();
  const canEdit = detail.permissions.can_edit && !detail.archived_at;

  async function save(event: FormEvent) {
    event.preventDefault();
    const ok = await run(() =>
      apply(patchProject(detail.identifier, { summary, ask })),
    );
    if (ok) setEditing(false);
  }

  return (
    <SectionCard
      id="project-ask"
      title="The ask"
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
            label="What the project needs now"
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
          <p style={{ margin: 0 }}>{detail.summary || "No summary yet."}</p>
          <p className={styles.note} style={{ whiteSpace: "pre-wrap" }}>
            {detail.ask || "Nothing is asked right now."}
          </p>
        </>
      )}
    </SectionCard>
  );
}
