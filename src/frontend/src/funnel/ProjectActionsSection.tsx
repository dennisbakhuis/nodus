import { useState, type FormEvent } from "react";
import { Button } from "../shared/Button";
import {
  ErrorNote,
  SectionCard,
  formatDate,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import {
  ACTION_KIND_LABELS,
  type ActionKind,
  type ProjectAction,
} from "./projectTypes";
import {
  addProjectAction,
  closeProjectAction,
  updateProjectAction,
} from "../api/funnel";
import styles from "./ProjectPage.module.css";

type ActionFormProps = SectionProps & {
  action?: ProjectAction;
  onDone: () => void;
};

function ActionForm({ detail, apply, action, onDone }: ActionFormProps) {
  const [kind, setKind] = useState<ActionKind>(action?.kind ?? "follow_up");
  const [text, setText] = useState(action?.text ?? "");
  const [owner, setOwner] = useState(action?.owner_name ?? "");
  const [due, setDue] = useState(action?.due_date ?? "");
  const { busy, error, run } = useAction();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    const body = {
      kind,
      text: text.trim(),
      owner_name: owner.trim() || null,
      due_date: due || null,
    };
    const ok = await run(() =>
      apply(
        action
          ? updateProjectAction(detail.identifier, action.id, body)
          : addProjectAction(detail.identifier, body),
      ),
    );
    if (ok) onDone();
  }

  return (
    <form className={styles.row} onSubmit={submit}>
      <select
        aria-label="Kind"
        className={styles.input}
        style={{ width: 130 }}
        value={kind}
        onChange={(e) => setKind(e.target.value as ActionKind)}
      >
        {(Object.keys(ACTION_KIND_LABELS) as ActionKind[]).map((k) => (
          <option key={k} value={k}>
            {ACTION_KIND_LABELS[k]}
          </option>
        ))}
      </select>
      <input
        aria-label="Action text"
        className={styles.input}
        style={{ flex: 2, minWidth: 200 }}
        placeholder="What needs to happen"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <input
        aria-label="Action owner"
        className={styles.input}
        style={{ flex: 1, minWidth: 120 }}
        placeholder="Owner"
        value={owner}
        onChange={(e) => setOwner(e.target.value)}
      />
      <input
        aria-label="Due date"
        type="date"
        className={styles.input}
        style={{ width: 150 }}
        value={due}
        onChange={(e) => setDue(e.target.value)}
      />
      <Button type="submit" size="sm" disabled={busy || !text.trim()}>
        {action ? "Save action" : "Add action"}
      </Button>
      <Button type="button" size="sm" variant="secondary" onClick={onDone}>
        Cancel
      </Button>
      <ErrorNote message={error} />
    </form>
  );
}

function ActionRow({
  action,
  canEdit,
  detail,
  apply,
}: { action: ProjectAction; canEdit: boolean } & SectionProps) {
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useAction();
  const isOpen = action.status === "open";

  if (editing) {
    return (
      <li className={styles.item}>
        <ActionForm
          detail={detail}
          apply={apply}
          action={action}
          onDone={() => setEditing(false)}
        />
      </li>
    );
  }
  return (
    <li className={styles.item}>
      <div className={styles.grow}>
        <span className={styles.chip}>{ACTION_KIND_LABELS[action.kind]}</span>{" "}
        <span className={isOpen ? undefined : styles.done}>{action.text}</span>
        <div className={styles.note}>
          {action.owner_name ?? "No owner"}
          {action.due_date && ` · due ${formatDate(action.due_date)}`}
          {isOpen && action.is_overdue && (
            <span className={styles.overdue}> Overdue</span>
          )}
          {!isOpen &&
            ` · ${action.status}${action.closed_by_name ? ` by ${action.closed_by_name}` : ""}`}
        </div>
        <ErrorNote message={error} />
      </div>
      {canEdit && (
        <div className={styles.row}>
          {isOpen ? (
            <>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => setEditing(true)}
              >
                Edit
              </Button>
              <Button
                size="xs"
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    apply(
                      closeProjectAction(detail.identifier, action.id, {
                        status: "done",
                      }),
                    ),
                  )
                }
              >
                Close as done
              </Button>
              <Button
                size="xs"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    apply(
                      closeProjectAction(detail.identifier, action.id, {
                        status: "dropped",
                      }),
                    ),
                  )
                }
              >
                Drop
              </Button>
            </>
          ) : (
            <Button
              size="xs"
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  apply(
                    updateProjectAction(detail.identifier, action.id, {
                      status: "open",
                    }),
                  ),
                )
              }
            >
              Reopen
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** Open actions with add, edit and close; closed ones are collapsed. */
export function ProjectActionsSection({ detail, apply }: SectionProps) {
  const [adding, setAdding] = useState(false);
  const canEdit = detail.permissions.can_edit && !detail.archived_at;
  const open = detail.actions.filter((a) => a.status === "open");
  const closed = detail.actions.filter((a) => a.status !== "open");

  return (
    <SectionCard
      id="project-actions"
      title={`Actions (${open.length} open)`}
      actions={
        canEdit && !adding ? (
          <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
            Add action
          </Button>
        ) : undefined
      }
    >
      {adding && (
        <ActionForm
          detail={detail}
          apply={apply}
          onDone={() => setAdding(false)}
        />
      )}
      {open.length === 0 ? (
        <p className={styles.note}>No open actions.</p>
      ) : (
        <ul className={styles.list} aria-label="Open actions">
          {open.map((a) => (
            <ActionRow
              key={a.id}
              action={a}
              canEdit={canEdit}
              detail={detail}
              apply={apply}
            />
          ))}
        </ul>
      )}
      {closed.length > 0 && (
        <details>
          <summary>Closed actions ({closed.length})</summary>
          <ul className={styles.list} aria-label="Closed actions">
            {closed.map((a) => (
              <ActionRow
                key={a.id}
                action={a}
                canEdit={canEdit}
                detail={detail}
                apply={apply}
              />
            ))}
          </ul>
        </details>
      )}
    </SectionCard>
  );
}
