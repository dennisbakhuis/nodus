import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createPerson,
  deletePerson,
  listPersons,
  listUsers,
  mergePerson,
  updatePerson,
} from "./api";
import type { UserAdminRead } from "./api";
import type { PersonReadManagement } from "./types";
import styles from "./ManagePage.module.css";
import { useConfirm } from "../shared/ConfirmDialog";
import { LoadingState } from "../shared/LoadingState";
import { Modal } from "../shared/Modal";
import { StatusBanner } from "../shared/StatusBanner";

type FormState = {
  full_name: string;
  company: string;
  email: string;
  role: string;
  department: string;
  notes: string;
};

function emptyForm(): FormState {
  return {
    full_name: "",
    company: "",
    email: "",
    role: "",
    department: "",
    notes: "",
  };
}

function fromPerson(p: PersonReadManagement): FormState {
  return {
    full_name: p.full_name,
    company: p.company,
    email: p.email ?? "",
    role: p.role ?? "",
    department: p.department ?? "",
    notes: p.notes ?? "",
  };
}

export function PersonsPage() {
  const confirm = useConfirm();
  const [persons, setPersons] = useState<PersonReadManagement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<PersonReadManagement | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [users, setUsers] = useState<UserAdminRead[]>([]);
  const [mergeSource, setMergeSource] = useState<PersonReadManagement | null>(
    null,
  );
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [merging, setMerging] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listUsers()
      .then((u) => {
        if (!cancelled) setUsers(u);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const linkedUserIds = useMemo(
    () => new Set(persons.map((p) => p.user_id).filter(Boolean) as string[]),
    [persons],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPersons(await listPersons({ limit: 200 }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load persons");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return persons;
    return persons.filter((p) => {
      const haystack = [
        p.full_name,
        p.company,
        p.role ?? "",
        p.department ?? "",
        p.email ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [persons, search]);

  function startCreate() {
    setForm(emptyForm());
    setCreating(true);
    setEditing(null);
  }

  function startEdit(p: PersonReadManagement) {
    setForm(fromPerson(p));
    setEditing(p);
    setCreating(false);
  }

  function closeForm() {
    setCreating(false);
    setEditing(null);
    setForm(emptyForm());
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        full_name: form.full_name.trim(),
        company: form.company.trim(),
        email: form.email.trim() || null,
        role: form.role.trim() || null,
        department: form.department.trim() || null,
        notes: form.notes.trim() || null,
      };
      if (!payload.full_name || !payload.company) {
        setError("Name and company are required.");
        setSaving(false);
        return;
      }
      if (editing) {
        await updatePerson(editing.id, payload);
      } else {
        await createPerson({
          full_name: payload.full_name,
          company: payload.company,
          email: payload.email ?? undefined,
          role: payload.role ?? undefined,
          department: payload.department ?? undefined,
          notes: payload.notes ?? undefined,
        });
      }
      closeForm();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function handleLink(p: PersonReadManagement, userId: string | null) {
    setError(null);
    try {
      await updatePerson(p.id, { user_id: userId });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to link account");
    }
  }

  async function handleMerge() {
    if (!mergeSource || !mergeTargetId) return;
    setMerging(true);
    setError(null);
    try {
      await mergePerson(mergeSource.id, mergeTargetId);
      setMergeSource(null);
      setMergeTargetId("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Merge failed");
    } finally {
      setMerging(false);
    }
  }

  async function handleDelete(p: PersonReadManagement) {
    const ok = await confirm({
      title: "Delete person",
      body: `Delete ${p.full_name}?`,
      danger: true,
    });
    if (!ok) return;
    setError(null);
    try {
      await deletePerson(p.id);
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Delete failed";
      // The backend returns 409 with a JSON body when the person is still
      // linked to topics; surface that to the curator instead of the raw text.
      const match = msg.match(/link_count[":\s]+(\d+)/);
      if (match) {
        setError(
          `Cannot delete ${p.full_name}: still linked to ${match[1]} topic(s). Unlink them first via the technology card.`,
        );
      } else {
        setError(msg);
      }
    }
  }

  if (loading) return <LoadingState>Loading people…</LoadingState>;

  return (
    <div className={styles.subPage}>
      <div className={styles.header}>
        <h1>People</h1>
        <p>
          The shared registry of people who appear on technology cards. Editing
          here updates them everywhere they are linked. People still linked to a
          topic cannot be deleted; remove their link from the card first.
        </p>
      </div>

      <StatusBanner
        variant="error"
        message={error}
        onDismiss={() => setError(null)}
      />

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>All people ({persons.length})</h2>
          {!creating && !editing && (
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={startCreate}
            >
              Add person
            </button>
          )}
        </div>
        <div className={styles.toolbar}>
          <input
            type="search"
            className={styles.inputSm}
            placeholder="Search…"
            aria-label="Search people"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minWidth: 280 }}
          />
        </div>

        {(creating || editing) && (
          <form
            onSubmit={(e) => void handleSave(e)}
            className={`${styles.inlineForm} ${styles.formGrid}`}
          >
            <label className={styles.fieldLabel}>
              Full name *
              <input
                className={styles.input}
                value={form.full_name}
                onChange={(e) =>
                  setForm((f) => ({ ...f, full_name: e.target.value }))
                }
                required
              />
            </label>
            <label className={styles.fieldLabel}>
              Company *
              <input
                className={styles.input}
                value={form.company}
                onChange={(e) =>
                  setForm((f) => ({ ...f, company: e.target.value }))
                }
                required
              />
            </label>
            <label className={styles.fieldLabel}>
              Role
              <input
                className={styles.input}
                value={form.role}
                onChange={(e) =>
                  setForm((f) => ({ ...f, role: e.target.value }))
                }
                placeholder="e.g. Lead Architect"
              />
            </label>
            <label className={styles.fieldLabel}>
              Department
              <input
                className={styles.input}
                value={form.department}
                onChange={(e) =>
                  setForm((f) => ({ ...f, department: e.target.value }))
                }
              />
            </label>
            <label className={`${styles.fieldLabel} ${styles.spanAll}`}>
              Email
              <input
                type="email"
                className={styles.input}
                value={form.email}
                onChange={(e) =>
                  setForm((f) => ({ ...f, email: e.target.value }))
                }
              />
            </label>
            <label className={`${styles.fieldLabel} ${styles.spanAll}`}>
              Notes
              <textarea
                className={styles.input}
                value={form.notes}
                onChange={(e) =>
                  setForm((f) => ({ ...f, notes: e.target.value }))
                }
                rows={3}
              />
            </label>
            <div className={`${styles.formActions} ${styles.spanAll}`}>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={closeForm}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={styles.btnPrimary}
                disabled={saving}
              >
                {saving
                  ? "Saving…"
                  : editing
                    ? "Save changes"
                    : "Create person"}
              </button>
            </div>
          </form>
        )}

        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Name</th>
                <th>Company</th>
                <th>Role</th>
                <th>Department</th>
                <th>Email</th>
                <th>Linked account</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="nd-table__empty">
                    {persons.length === 0
                      ? "No people yet. Add your first person to enable autocomplete on technology cards."
                      : "No matches for your search."}
                  </td>
                </tr>
              ) : (
                filtered.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.full_name}</strong>
                    </td>
                    <td>{p.company}</td>
                    <td>{p.role ?? ""}</td>
                    <td>{p.department ?? ""}</td>
                    <td>{p.email ?? ""}</td>
                    <td>
                      <select
                        className={styles.inputSm}
                        aria-label={`Linked account for ${p.full_name}`}
                        value={p.user_id ?? ""}
                        onChange={(e) =>
                          void handleLink(p, e.target.value || null)
                        }
                      >
                        <option value="">None</option>
                        {users.map((u) => (
                          <option
                            key={u.id}
                            value={u.id}
                            disabled={
                              u.id !== p.user_id && linkedUserIds.has(u.id)
                            }
                          >
                            {u.username}
                            {u.id !== p.user_id && linkedUserIds.has(u.id)
                              ? " (linked)"
                              : ""}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className={styles.rowAction}
                          onClick={() => startEdit(p)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className={styles.rowAction}
                          onClick={() => {
                            setMergeSource(p);
                            setMergeTargetId("");
                          }}
                        >
                          Merge
                        </button>
                        <button
                          type="button"
                          className={styles.rowActionDanger}
                          onClick={() => void handleDelete(p)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <Modal
        open={mergeSource !== null}
        onClose={() => setMergeSource(null)}
        title={mergeSource ? `Merge ${mergeSource.full_name}` : "Merge person"}
      >
        {mergeSource && (
          <div className={styles.dialogForm}>
            <p className={styles.sectionDesc}>
              Move <strong>{mergeSource.full_name}</strong>'s topic links and
              account onto another record, then delete this one. This cannot be
              undone.
            </p>
            <label className={styles.fieldLabel}>
              Merge into
              <select
                className={styles.input}
                aria-label="Merge target"
                value={mergeTargetId}
                onChange={(e) => setMergeTargetId(e.target.value)}
              >
                <option value="">Select a person</option>
                {persons
                  .filter((p) => p.id !== mergeSource.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name}
                      {p.company ? `, ${p.company}` : ""}
                    </option>
                  ))}
              </select>
            </label>
            <div className="nd-dialog__actions">
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setMergeSource(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={merging || !mergeTargetId}
                onClick={() => void handleMerge()}
              >
                {merging ? "Merging…" : "Merge"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
