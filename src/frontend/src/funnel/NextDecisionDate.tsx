import { useState, type FormEvent } from "react";
import { patchProject } from "../api/funnel";
import { Button } from "../shared/Button";
import {
  ErrorNote,
  formatDate,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import styles from "./NextStepCard.module.css";

/** The expected date of the next decision, with a small control for editors. */
export function NextDecisionDate({ detail, apply }: SectionProps) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(detail.next_decision_date ?? "");
  const { busy, error, run } = useAction();
  const date = detail.next_decision_date;
  const open = ["planned", "active", "on_hold"].includes(detail.status);
  const canEdit = detail.permissions.can_edit && !detail.archived_at && open;

  async function save(next: string | null) {
    const ok = await run(() =>
      apply(patchProject(detail.identifier, { next_decision_date: next })),
    );
    if (ok) setEditing(false);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (value) void save(value);
  }

  if (!date && !canEdit) return null;

  return (
    <div className={styles.decisionDate}>
      {date && (
        <span className={styles.decisionText}>
          Decision expected on {formatDate(date)}
          {detail.next_decision_overdue && (
            <span className={styles.overdue}>Overdue</span>
          )}
        </span>
      )}
      {canEdit && !editing && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            setValue(date ?? "");
            setEditing(true);
          }}
        >
          {date ? "Change date" : "Set date"}
        </Button>
      )}
      {editing && (
        <form className={styles.decisionForm} onSubmit={submit}>
          <input
            type="date"
            aria-label="Expected date of the next decision"
            className={styles.dateInput}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" size="xs" disabled={busy || !value}>
            Save date
          </Button>
          {date && (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={busy}
              onClick={() => void save(null)}
            >
              Clear date
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => setEditing(false)}
          >
            Cancel
          </Button>
        </form>
      )}
      <ErrorNote message={error} />
    </div>
  );
}
