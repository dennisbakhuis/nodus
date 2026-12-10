import { useEffect, useState, type ReactNode } from "react";
import {
  createInitiative,
  deleteInitiative,
  listInitiatives,
  updateInitiative,
} from "../api/initiatives";
import { createPerson, listPersons } from "../api/persons";
import {
  INITIATIVE_STATUSES,
  INITIATIVE_STATUS_DISPLAY,
  type InitiativeRead,
  type InitiativeStatus,
  type PersonReadManagement,
} from "../manage/types";
import { Modal } from "../shared/Modal";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import css from "./TopicDetail.module.css";

type Props = {
  technologyId: string;
  /** When true, render add/edit/delete affordances. When false, read-only display. */
  editable?: boolean;
  /** Optional callback invoked after any mutation completes. */
  onChange?: () => void;
  /** Extra content under each read-only initiative (funnel links). */
  renderItemExtra?: (item: InitiativeRead) => ReactNode;
  /** Initiatives that are not listed, e.g. because they show as a project. */
  hiddenItemIds?: ReadonlySet<string>;
  /** Section heading, defaults to "Initiatives". */
  heading?: string;
  /** Text shown when nothing is listed, defaults to "No initiatives yet.". */
  emptyText?: string;
  /** List items rendered before the initiatives (``<li>`` elements). */
  leadingRows?: ReactNode;
};

type DraftInitiative = {
  title: string;
  description: string;
  status: InitiativeStatus;
  contact_person_id: string | null;
  contact_person_name: string;
};

function emptyDraft(): DraftInitiative {
  return {
    title: "",
    description: "",
    status: "Idea",
    contact_person_id: null,
    contact_person_name: "",
  };
}

const STATUS_TONES: Record<InitiativeStatus, string> = {
  Idea: "quiet",
  Scoping: "neutral",
  Pilot: "info",
  InProduction: "success",
  Paused: "warning",
  Dropped: "danger",
};

function StatusPill({ status }: { status: InitiativeStatus }) {
  return (
    <span className="nd-status" data-tone={STATUS_TONES[status]}>
      {INITIATIVE_STATUS_DISPLAY[status]}
    </span>
  );
}

function ContactSearchInput({
  value,
  onChange,
  onRequestCreate,
}: {
  value: { id: string | null; name: string };
  onChange: (next: { id: string | null; name: string }) => void;
  onRequestCreate: (presetName: string) => void;
}) {
  const [results, setResults] = useState<PersonReadManagement[]>([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);

  async function runSearch(q: string) {
    if (!q.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const r = await listPersons({ search: q, limit: 8 });
      setResults(r);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  }

  return (
    <div style={{ position: "relative" }}>
      <input
        type="text"
        className="nd-input"
        value={value.name}
        onChange={(e) => {
          onChange({ id: null, name: e.target.value });
          void runSearch(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          window.setTimeout(() => setOpen(false), 120);
        }}
        placeholder="Search a contact…"
        style={{ width: "100%" }}
      />
      {open && (results.length > 0 || searching || value.name.trim()) && (
        <ul
          className="nd-menu"
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            right: 0,
            zIndex: 30,
            margin: 0,
            listStyle: "none",
            maxHeight: 200,
            overflowY: "auto",
          }}
        >
          {searching && (
            <li
              className="nd-menu__item"
              style={{ color: "var(--neutral-ink-muted)", cursor: "default" }}
            >
              Searching…
            </li>
          )}
          {results.map((p) => (
            <li
              key={p.id}
              className="nd-menu__item"
              onMouseDown={(e) => {
                e.preventDefault();
                onChange({ id: p.id, name: p.full_name });
                setOpen(false);
              }}
            >
              {p.full_name}
              <span style={{ color: "var(--neutral-ink-muted)" }}>
                {p.company}
              </span>
            </li>
          ))}
          {value.name.trim() && !searching && results.length === 0 && (
            <>
              <li
                className="nd-menu__item"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onRequestCreate(value.name.trim());
                  setOpen(false);
                }}
                style={{ color: "var(--brand-link)" }}
              >
                <Icon name="plus" size={14} />
                Create new person “{value.name.trim()}”
              </li>
              <li
                className="nd-menu__item"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange({ id: null, name: "" });
                  setOpen(false);
                }}
                style={{ color: "var(--neutral-ink-muted)" }}
              >
                No match, clear contact
              </li>
            </>
          )}
        </ul>
      )}
    </div>
  );
}

type CreatePersonTarget = "draft" | "edit";

type CreatePersonDraft = {
  full_name: string;
  email: string;
  company: string;
  department: string;
};

export function InitiativeEditor({
  technologyId,
  editable = true,
  onChange,
  renderItemExtra,
  hiddenItemIds,
  heading = "Initiatives",
  emptyText = "No initiatives yet.",
  leadingRows,
}: Props) {
  const [items, setItems] = useState<InitiativeRead[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftOpen, setDraftOpen] = useState(false);
  const [draft, setDraft] = useState<DraftInitiative>(emptyDraft());
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<DraftInitiative>(emptyDraft());
  const [contactNames, setContactNames] = useState<Record<string, string>>({});
  // Create-new-person popup state.
  const [createPersonTarget, setCreatePersonTarget] =
    useState<CreatePersonTarget | null>(null);
  const [createPersonDraft, setCreatePersonDraft] = useState<CreatePersonDraft>(
    {
      full_name: "",
      email: "",
      company: "",
      department: "",
    },
  );
  const [creatingPerson, setCreatingPerson] = useState(false);
  const [createPersonError, setCreatePersonError] = useState<string | null>(
    null,
  );

  function openCreatePerson(target: CreatePersonTarget, presetName: string) {
    setCreatePersonTarget(target);
    setCreatePersonDraft({
      full_name: presetName,
      email: "",
      company: "",
      department: "",
    });
    setCreatePersonError(null);
  }

  function closeCreatePerson() {
    setCreatePersonTarget(null);
    setCreatePersonError(null);
  }

  async function handleCreateAndSelectPerson() {
    if (
      !createPersonDraft.full_name.trim() ||
      !createPersonDraft.company.trim() ||
      !createPersonDraft.email.trim()
    ) {
      setCreatePersonError("Full name, company, and email are required.");
      return;
    }
    setCreatingPerson(true);
    setCreatePersonError(null);
    try {
      const created = await createPerson({
        full_name: createPersonDraft.full_name.trim(),
        company: createPersonDraft.company.trim(),
        email: createPersonDraft.email.trim(),
        department: createPersonDraft.department.trim() || null,
      });
      const next = { id: created.id, name: created.full_name };
      if (createPersonTarget === "draft") {
        setDraft((d) => ({
          ...d,
          contact_person_id: next.id,
          contact_person_name: next.name,
        }));
      } else if (createPersonTarget === "edit") {
        setEditDraft((d) => ({
          ...d,
          contact_person_id: next.id,
          contact_person_name: next.name,
        }));
      }
      setContactNames((map) => ({ ...map, [created.id]: created.full_name }));
      closeCreatePerson();
    } catch (e) {
      setCreatePersonError(
        e instanceof Error ? e.message : "Failed to create person",
      );
    } finally {
      setCreatingPerson(false);
    }
  }

  async function refetch() {
    setLoading(true);
    setError(null);
    try {
      const rows = await listInitiatives(technologyId);
      setItems(rows);
      const ids = rows
        .map((r) => r.contact_person_id)
        .filter((v): v is string => !!v);
      if (ids.length > 0) {
        try {
          const persons = await listPersons({ limit: 200 });
          const byId = new Map(persons.map((p) => [p.id, p.full_name]));
          const next: Record<string, string> = {};
          for (const id of ids) {
            const name = byId.get(id);
            if (name) next[id] = name;
          }
          setContactNames(next);
        } catch {
          // Non-fatal — just don't show names.
        }
      } else {
        setContactNames({});
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load initiatives");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [technologyId]);

  async function handleCreate() {
    if (!draft.title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await createInitiative(technologyId, {
        title: draft.title.trim(),
        description: draft.description,
        status: draft.status,
        contact_person_id: draft.contact_person_id,
        display_order: items.length,
      });
      setDraft(emptyDraft());
      setDraftOpen(false);
      await refetch();
      onChange?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create initiative");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveEdit(id: string) {
    if (!editDraft.title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await updateInitiative(id, {
        title: editDraft.title.trim(),
        description: editDraft.description,
        status: editDraft.status,
        contact_person_id: editDraft.contact_person_id,
      });
      setEditingId(null);
      await refetch();
      onChange?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    setError(null);
    try {
      await deleteInitiative(id);
      await refetch();
      onChange?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete");
    }
  }

  function beginEdit(item: InitiativeRead) {
    setEditingId(item.id);
    setEditDraft({
      title: item.title,
      description: item.description,
      status: (item.status as InitiativeStatus) ?? "Idea",
      contact_person_id: item.contact_person_id ?? null,
      contact_person_name: item.contact_person_id
        ? (contactNames[item.contact_person_id] ?? "")
        : "",
    });
  }

  const inputStyle: React.CSSProperties = {
    width: "100%",
  };

  function initiativeForm(
    value: DraftInitiative,
    setValue: (next: DraftInitiative) => void,
    target: CreatePersonTarget,
    actions: React.ReactNode,
  ) {
    return (
      <div style={{ display: "grid", gap: "var(--space-2)" }}>
        <input
          type="text"
          className="nd-input"
          value={value.title}
          onChange={(e) => setValue({ ...value, title: e.target.value })}
          placeholder="Title"
          aria-label="Title"
          style={inputStyle}
        />
        <textarea
          className="nd-input"
          value={value.description}
          onChange={(e) => setValue({ ...value, description: e.target.value })}
          placeholder="Description"
          aria-label="Description"
          style={{ ...inputStyle, minHeight: 60 }}
        />
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "var(--space-2)",
          }}
        >
          <label className="nd-field">
            <span className="nd-field__label">Status</span>
            <select
              className="nd-input"
              value={value.status}
              onChange={(e) =>
                setValue({
                  ...value,
                  status: e.target.value as InitiativeStatus,
                })
              }
              style={inputStyle}
            >
              {INITIATIVE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {INITIATIVE_STATUS_DISPLAY[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="nd-field">
            <span className="nd-field__label">Contact</span>
            <ContactSearchInput
              value={{
                id: value.contact_person_id,
                name: value.contact_person_name,
              }}
              onChange={(v) =>
                setValue({
                  ...value,
                  contact_person_id: v.id,
                  contact_person_name: v.name,
                })
              }
              onRequestCreate={(name) => openCreatePerson(target, name)}
            />
          </label>
        </div>
        <div className="nd-actions" style={{ marginTop: 0 }}>
          {actions}
        </div>
      </div>
    );
  }

  function personField(
    label: string,
    key: keyof CreatePersonDraft,
    type: "text" | "email" = "text",
    autoFocus = false,
  ) {
    return (
      <label className="nd-field">
        <span className="nd-field__label">{label}</span>
        <input
          type={type}
          className="nd-input nd-input--md"
          value={createPersonDraft[key]}
          onChange={(e) =>
            setCreatePersonDraft({
              ...createPersonDraft,
              [key]: e.target.value,
            })
          }
          autoFocus={autoFocus}
        />
      </label>
    );
  }

  const visibleItems = hiddenItemIds
    ? items.filter((item) => !hiddenItemIds.has(item.id))
    : items;

  return (
    <section className={css.section}>
      <div className={css.headingRow}>
        <h3 className={css.heading}>{heading}</h3>
        {editable && !draftOpen && (
          <button
            type="button"
            className="nd-action"
            onClick={() => setDraftOpen(true)}
          >
            <Icon name="plus" size={14} />
            Add initiative
          </button>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className={css.error}
          style={{ margin: "0 0 var(--space-2) 0" }}
        >
          {error}
        </p>
      )}

      {loading && items.length === 0 && <p className={css.muted}>Loading…</p>}

      {!loading && visibleItems.length === 0 && !leadingRows && !draftOpen && (
        <p className={css.muted}>{emptyText}</p>
      )}

      {(visibleItems.length > 0 || Boolean(leadingRows)) && (
        <ul className={css.rows}>
          {leadingRows}
          {visibleItems.map((item) =>
            editingId === item.id ? (
              <li key={item.id} className={css.row}>
                {initiativeForm(
                  editDraft,
                  setEditDraft,
                  "edit",
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleSaveEdit(item.id)}
                      disabled={saving || !editDraft.title.trim()}
                    >
                      {saving ? "Saving…" : "Save"}
                    </Button>
                  </>,
                )}
              </li>
            ) : (
              <li key={item.id} className={css.row}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    justifyContent: "space-between",
                    gap: "var(--space-3)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "baseline",
                      flexWrap: "wrap",
                      gap: "var(--space-1) var(--space-3)",
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    <strong
                      style={{
                        fontSize: "var(--type-body)",
                        fontWeight: "var(--font-weight-semibold)",
                      }}
                    >
                      {item.title}
                    </strong>
                    <StatusPill
                      status={(item.status as InitiativeStatus) ?? "Idea"}
                    />
                  </div>
                  {editable && (
                    <div style={{ display: "flex", gap: "var(--space-3)" }}>
                      <button
                        type="button"
                        className="nd-action"
                        onClick={() => beginEdit(item)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="nd-action"
                        onClick={() => void handleDelete(item.id)}
                        aria-label={`Delete initiative ${item.title}`}
                        style={{ color: "var(--color-danger-text)" }}
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
                {item.description && (
                  <p
                    style={{
                      margin: "var(--space-1) 0 0 0",
                      maxWidth: "72ch",
                      fontSize: "var(--font-size-sm)",
                      lineHeight: 1.5,
                      color: "var(--neutral-ink)",
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    {item.description}
                  </p>
                )}
                {item.contact_person_id &&
                  contactNames[item.contact_person_id] && (
                    <p
                      className={css.rowMeta}
                      style={{ margin: "var(--space-1) 0 0 0" }}
                    >
                      Contact: {contactNames[item.contact_person_id]}
                    </p>
                  )}
                {renderItemExtra?.(item)}
              </li>
            ),
          )}
        </ul>
      )}

      {editable && draftOpen && (
        <div className={css.well}>
          {initiativeForm(
            draft,
            setDraft,
            "draft",
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setDraftOpen(false);
                  setDraft(emptyDraft());
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleCreate()}
                disabled={saving || !draft.title.trim()}
              >
                {saving ? "Saving…" : "Add"}
              </Button>
            </>,
          )}
        </div>
      )}
      <Modal
        open={createPersonTarget !== null}
        onClose={closeCreatePerson}
        title="Create new person"
        size="default"
      >
        <div style={{ display: "grid", gap: "var(--space-3)" }}>
          {createPersonError && (
            <div role="alert" className="nd-banner" data-tone="error">
              <Icon name="warning" />
              <span className="nd-banner__text">{createPersonError}</span>
            </div>
          )}
          {personField("Full name", "full_name", "text", true)}
          {personField("Email", "email", "email")}
          {personField("Company", "company")}
          {personField("Department", "department")}
          <div className="nd-dialog__actions">
            <Button
              type="button"
              variant="secondary"
              onClick={closeCreatePerson}
              disabled={creatingPerson}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleCreateAndSelectPerson()}
              disabled={creatingPerson}
            >
              {creatingPerson ? "Creating…" : "Create and select"}
            </Button>
          </div>
        </div>
      </Modal>
    </section>
  );
}
