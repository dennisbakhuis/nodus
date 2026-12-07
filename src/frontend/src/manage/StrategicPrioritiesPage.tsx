import { useCallback, useEffect, useState } from "react";
import {
  createStrategicPriority,
  deleteStrategicPriority,
  listStrategicPriorities,
  updateStrategicPriority,
} from "../api/funnel";
import { ApiError } from "../api/client";
import { Button } from "../shared/Button";
import { useConfirm } from "../shared/ConfirmDialog";
import { EmptyState } from "../shared/EmptyState";
import { Field } from "../shared/Field";
import { LoadingState } from "../shared/LoadingState";
import { Modal } from "../shared/Modal";
import { StatusBanner } from "../shared/StatusBanner";
import { Table } from "../shared/Table";
import { pluralise, type StrategicPriority } from "../funnel/projectTypes";
import styles from "./ManagePage.module.css";

type EditorState = { priority: StrategicPriority | null };

function errorMessage(e: unknown, fallback: string): string {
  if (e instanceof ApiError && typeof e.detail === "string") return e.detail;
  return e instanceof Error ? e.message : fallback;
}

type EditorProps = {
  state: EditorState;
  onClose: () => void;
  onSaved: () => Promise<void>;
};

function PriorityEditor({ state, onClose, onSaved }: EditorProps) {
  const { priority } = state;
  const [name, setName] = useState(priority?.name ?? "");
  const [description, setDescription] = useState(priority?.description ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      const payload = { name: trimmed, description: description.trim() };
      if (priority) await updateStrategicPriority(priority.id, payload);
      else await createStrategicPriority(payload);
      await onSaved();
    } catch (err) {
      setError(errorMessage(err, "Save failed"));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)}>
      <StatusBanner
        variant="error"
        message={error}
        onDismiss={() => setError(null)}
      />
      <Field label="Name" required>
        {({ id, invalid, required }) => (
          <input
            id={id}
            className={styles.input}
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={invalid}
            aria-required={required}
            required
            autoFocus
            style={{ width: "100%" }}
          />
        )}
      </Field>
      <div style={{ marginTop: "var(--space-3)" }}>
        <Field label="Description">
          {({ id }) => (
            <textarea
              id={id}
              className={styles.input}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              style={{ width: "100%" }}
            />
          )}
        </Field>
      </div>
      <div className={styles.actionsRow}>
        <button type="submit" className={styles.btnPrimary} disabled={saving}>
          {saving ? "Saving…" : priority ? "Save" : "Add priority"}
        </button>
        <button type="button" className={styles.btnSecondary} onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Manage page for the strategic priorities that projects can contribute to. */
export function StrategicPrioritiesPage() {
  const confirm = useConfirm();
  const [items, setItems] = useState<StrategicPriority[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await listStrategicPriorities(true);
      setItems(data.items);
      setError(null);
    } catch (e) {
      setError(errorMessage(e, "Failed to load strategic priorities"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function attempt(task: () => Promise<unknown>, fallback: string) {
    try {
      await task();
      await load();
    } catch (e) {
      setError(errorMessage(e, fallback));
    }
  }

  async function move(index: number, step: -1 | 1) {
    const other = items[index + step];
    const current = items[index];
    if (!other || !current) return;
    const order = items.map((p) => p.id);
    order[index] = other.id;
    order[index + step] = current.id;
    await attempt(
      () =>
        Promise.all(
          order.map((id, position) =>
            updateStrategicPriority(id, { sort_order: position }),
          ),
        ),
      "Reordering failed",
    );
  }

  async function handleDelete(priority: StrategicPriority) {
    const ok = await confirm({
      title: "Delete strategic priority",
      body: `Delete "${priority.name}"?`,
      danger: true,
    });
    if (!ok) return;
    await attempt(() => deleteStrategicPriority(priority.id), "Delete failed");
  }

  if (loading) {
    return <LoadingState>Loading strategic priorities…</LoadingState>;
  }

  return (
    <div className={styles.subPage}>
      <div className={styles.header}>
        <h1>Strategic priorities</h1>
        <p>
          The priorities projects can contribute to. Each project links to the
          ones it supports and says how. Archive a priority to stop new links
          while keeping the existing ones.
        </p>
      </div>

      <StatusBanner
        variant="error"
        message={error}
        onDismiss={() => setError(null)}
      />

      <section className={styles.section}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "var(--space-3)",
          }}
        >
          <h2 className={styles.sectionTitle}>All priorities</h2>
          <Button
            variant="primary"
            onClick={() => setEditor({ priority: null })}
          >
            New priority
          </Button>
        </div>

        {items.length === 0 ? (
          <EmptyState>No strategic priorities yet.</EmptyState>
        ) : (
          <Table
            caption="Strategic priorities"
            rows={items}
            getRowKey={(p) => p.id}
            columns={[
              {
                key: "name",
                header: "Name",
                render: (p) => (
                  <>
                    <strong>{p.name}</strong>
                    {p.archived ? " (archived)" : ""}
                  </>
                ),
              },
              {
                key: "description",
                header: "Description",
                render: (p) => p.description,
              },
              {
                key: "count",
                header: "Projects",
                render: (p) => p.project_count,
              },
              {
                key: "actions",
                header: "",
                render: (p) => {
                  const index = items.findIndex((x) => x.id === p.id);
                  return (
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: "var(--space-2)",
                      }}
                    >
                      <button
                        type="button"
                        className={styles.btnSecondary}
                        aria-label={`Move ${p.name} up`}
                        disabled={index === 0}
                        onClick={() => void move(index, -1)}
                      >
                        Up
                      </button>
                      <button
                        type="button"
                        className={styles.btnSecondary}
                        aria-label={`Move ${p.name} down`}
                        disabled={index === items.length - 1}
                        onClick={() => void move(index, 1)}
                      >
                        Down
                      </button>
                      <button
                        type="button"
                        className={styles.btnSecondary}
                        aria-label={`Edit ${p.name}`}
                        onClick={() => setEditor({ priority: p })}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className={styles.btnSecondary}
                        aria-label={`${p.archived ? "Restore" : "Archive"} ${p.name}`}
                        onClick={() =>
                          void attempt(
                            () =>
                              updateStrategicPriority(p.id, {
                                archived: !p.archived,
                              }),
                            "Update failed",
                          )
                        }
                      >
                        {p.archived ? "Restore" : "Archive"}
                      </button>
                      {p.project_count === 0 ? (
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          aria-label={`Delete ${p.name}`}
                          onClick={() => void handleDelete(p)}
                        >
                          Delete
                        </button>
                      ) : (
                        <span
                          className={styles.sectionDesc}
                          title="Archive it instead"
                        >
                          {pluralise(p.project_count, "project")} linked
                        </span>
                      )}
                    </div>
                  );
                },
              },
            ]}
          />
        )}
      </section>

      <Modal
        open={editor !== null}
        onClose={() => setEditor(null)}
        title={
          editor?.priority ? `Edit ${editor.priority.name}` : "New priority"
        }
      >
        {editor && (
          <PriorityEditor
            key={editor.priority?.id ?? "new"}
            state={editor}
            onClose={() => setEditor(null)}
            onSaved={async () => {
              setEditor(null);
              await load();
            }}
          />
        )}
      </Modal>
    </div>
  );
}
