import { useEffect, useRef, useState } from "react";
import { listPersons, createPerson } from "../api/client";
import type { PersonCreate, PersonReadManagement } from "../api/client";
import { Button } from "./Button";
import { Icon } from "./Icon";

type Props = {
  onSelect: (person: PersonReadManagement) => void;
  onCancel?: () => void;
  searchDelayMs?: number;
};

const DEFAULT_DELAY_MS = 200;

export function PersonPicker({
  onSelect,
  onCancel,
  searchDelayMs = DEFAULT_DELAY_MS,
}: Props) {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<PersonReadManagement[]>([]);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<"search" | "create">("search");
  const [createForm, setCreateForm] = useState<PersonCreate>({
    full_name: "",
    company: "",
    email: null,
    department: null,
    role: null,
    notes: null,
    user_id: null,
  });
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (mode !== "search") return;
    if (searchTimerRef.current !== null) {
      clearTimeout(searchTimerRef.current);
    }
    setLoading(true);
    searchTimerRef.current = setTimeout(() => {
      void listPersons({ search: search || null })
        .then((rows) => setResults(rows))
        .finally(() => setLoading(false));
    }, searchDelayMs);
    return () => {
      if (searchTimerRef.current !== null) {
        clearTimeout(searchTimerRef.current);
      }
    };
  }, [search, mode, searchDelayMs]);

  async function handleCreate() {
    if (
      createForm.full_name.trim() === "" ||
      createForm.company.trim() === ""
    ) {
      setCreateError("Full name and company are required");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createPerson(createForm);
      onSelect(created);
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : "Create failed");
    } finally {
      setCreating(false);
    }
  }

  if (mode === "create") {
    return (
      <div
        role="dialog"
        aria-label="Create new person"
        className="nd-card"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-2)",
          padding: "var(--space-3)",
        }}
      >
        <input
          type="text"
          placeholder="Full name *"
          value={createForm.full_name}
          onChange={(e) =>
            setCreateForm({ ...createForm, full_name: e.target.value })
          }
          aria-label="Full name"
          className="nd-input"
        />
        <input
          type="text"
          placeholder="Company *"
          value={createForm.company}
          onChange={(e) =>
            setCreateForm({ ...createForm, company: e.target.value })
          }
          aria-label="Company"
          className="nd-input"
        />
        <input
          type="email"
          placeholder="Email (optional)"
          value={createForm.email ?? ""}
          onChange={(e) =>
            setCreateForm({
              ...createForm,
              email: e.target.value === "" ? null : e.target.value,
            })
          }
          aria-label="Email"
          className="nd-input"
        />
        <input
          type="text"
          placeholder="Department (optional)"
          value={createForm.department ?? ""}
          onChange={(e) =>
            setCreateForm({
              ...createForm,
              department: e.target.value === "" ? null : e.target.value,
            })
          }
          aria-label="Department"
          className="nd-input"
        />
        <input
          type="text"
          placeholder="Role (optional)"
          value={createForm.role ?? ""}
          onChange={(e) =>
            setCreateForm({
              ...createForm,
              role: e.target.value === "" ? null : e.target.value,
            })
          }
          aria-label="Role"
          className="nd-input"
        />
        {createError !== null && (
          <span role="alert" className="nd-field__error">
            {createError}
          </span>
        )}
        <div style={{ display: "flex", gap: "var(--space-2)" }}>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              void handleCreate();
            }}
            disabled={creating}
          >
            {creating ? "Creating…" : "Create"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setMode("search");
              setCreateError(null);
            }}
          >
            Back to search
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-2)",
      }}
    >
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search by name or company…"
        aria-label="Person search"
        className="nd-input"
      />
      <div
        role="listbox"
        aria-label="Person results"
        className="nd-listbox"
        style={{ maxHeight: 200 }}
      >
        {loading && (
          <div className="nd-listbox__note">Searching…</div>
        )}
        {!loading && results.length === 0 && (
          <div className="nd-listbox__note">No matches</div>
        )}
        {!loading &&
          results.map((p) => (
            <button
              key={p.id}
              type="button"
              role="option"
              aria-selected="false"
              onClick={() => onSelect(p)}
              className="nd-listbox__option"
            >
              <span style={{ fontWeight: "var(--font-weight-medium)" }}>
                {p.full_name}
              </span>
              <span
                style={{
                  fontSize: "var(--font-size-xs)",
                  color: "var(--neutral-ink-muted)",
                }}
              >
                {p.company}
                {p.role !== null && `, ${p.role}`}
              </span>
            </button>
          ))}
      </div>
      <div style={{ display: "flex", gap: "var(--space-2)" }}>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => setMode("create")}
        >
          <Icon name="plus" size={14} />
          Create new person
        </Button>
        {onCancel != null && (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}
