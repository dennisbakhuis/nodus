import { Fragment, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  createTeam,
  deleteTeam,
  listTeams,
  searchTeamMemberOptions,
  setTeamMembers,
  updateTeam,
  type Team,
  type TeamMember,
} from "../api/teams";
import { ApiError } from "../api/client";
import { Button } from "../shared/Button";
import { useConfirm } from "../shared/ConfirmDialog";
import { EmptyState } from "../shared/EmptyState";
import { Field } from "../shared/Field";
import { LoadingState } from "../shared/LoadingState";
import { Modal } from "../shared/Modal";
import { StatusBanner } from "../shared/StatusBanner";
import { Table } from "../shared/Table";
import styles from "./ManagePage.module.css";

const SEARCH_DEBOUNCE_MS = 250;
const PREVIEW_MEMBERS = 3;

type EditorState = { team: Team | null };

function errorMessage(e: unknown, fallback: string): string {
  if (e instanceof ApiError && typeof e.detail === "string") return e.detail;
  return e instanceof Error ? e.message : fallback;
}

function highlight(text: string, needle: string) {
  const term = needle.trim();
  if (!term) return text;
  const lower = text.toLowerCase();
  const target = term.toLowerCase();
  const parts: React.ReactNode[] = [];
  let from = 0;
  let at = lower.indexOf(target, from);
  while (at !== -1) {
    if (at > from) parts.push(text.slice(from, at));
    parts.push(<mark key={at}>{text.slice(at, at + target.length)}</mark>);
    from = at + target.length;
    at = lower.indexOf(target, from);
  }
  if (from === 0) return text;
  if (from < text.length) parts.push(text.slice(from));
  return <>{parts}</>;
}

function memberPreview(team: Team): string {
  const names = team.members
    .slice(0, PREVIEW_MEMBERS)
    .map((m) => m.display_name);
  const rest = team.members.length - names.length;
  if (names.length === 0) return "No members";
  return rest > 0 ? `${names.join(", ")} +${rest} more` : names.join(", ");
}

type EditorProps = {
  state: EditorState;
  onClose: () => void;
  onSaved: () => Promise<void>;
};

function TeamEditor({ state, onClose, onSaved }: EditorProps) {
  const { team } = state;
  const [name, setName] = useState(team?.name ?? "");
  const [description, setDescription] = useState(team?.description ?? "");
  const [members, setMembers] = useState<TeamMember[]>(team?.members ?? []);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<TeamMember[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const text = query.trim();
    if (!text) {
      setOptions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      searchTeamMemberOptions(text)
        .then((found) => {
          if (!cancelled) setOptions(found);
        })
        .catch((e) => {
          if (!cancelled) setError(errorMessage(e, "Search failed"));
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const memberIds = new Set(members.map((m) => m.user_id));
  const candidates = options.filter((o) => !memberIds.has(o.user_id));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: trimmed,
        description: description.trim() || null,
      };
      const saved = team
        ? await updateTeam(team.id, payload)
        : await createTeam(payload);
      if (team || members.length > 0) {
        await setTeamMembers(
          saved.id,
          members.map((m) => m.user_id),
        );
      }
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
              rows={2}
              style={{ width: "100%" }}
            />
          )}
        </Field>
      </div>
      <div style={{ marginTop: "var(--space-3)" }}>
        <Field label="Members">
          {({ id }) => (
            <ul
              id={id}
              aria-label="Current members"
              style={{ listStyle: "none", margin: 0, padding: 0 }}
            >
              {members.length === 0 && (
                <li className={styles.sectionDesc}>No members yet.</li>
              )}
              {members.map((m) => (
                <li
                  key={m.user_id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "var(--space-1) 0",
                  }}
                >
                  <span>
                    {m.display_name}
                    {m.department ? ` (${m.department})` : ""}
                  </span>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    aria-label={`Remove ${m.display_name}`}
                    onClick={() =>
                      setMembers((cur) =>
                        cur.filter((x) => x.user_id !== m.user_id),
                      )
                    }
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Field>
      </div>
      <div style={{ marginTop: "var(--space-3)" }}>
        <Field label="Add member" helper="Search accounts by name.">
          {({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              type="search"
              className={styles.input}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ width: "100%" }}
            />
          )}
        </Field>
        {candidates.length > 0 && (
          <ul
            aria-label="Search results"
            style={{
              listStyle: "none",
              margin: "var(--space-2) 0 0",
              padding: 0,
            }}
          >
            {candidates.map((o) => (
              <li
                key={o.user_id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "var(--space-1) 0",
                }}
              >
                <span>
                  {o.display_name}
                  {o.department ? ` (${o.department})` : ""}
                </span>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  aria-label={`Add ${o.display_name}`}
                  onClick={() => setMembers((cur) => [...cur, o])}
                >
                  Add
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={styles.actionsRow}>
        <button type="submit" className={styles.btnPrimary} disabled={saving}>
          {saving ? "Saving…" : team ? "Save" : "Create team"}
        </button>
        <button type="button" className={styles.btnSecondary} onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function TeamsPage() {
  const confirm = useConfirm();
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const memberId = searchParams.get("member") ?? "";
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [memberName, setMemberName] = useState<string | null>(null);

  useEffect(() => {
    const handle = window.setTimeout(
      () => setDebouncedSearch(search.trim()),
      SEARCH_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(handle);
  }, [search]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await listTeams({
        q: debouncedSearch || undefined,
        member: memberId || undefined,
      });
      setTeams(result);
      if (memberId) {
        const found = result
          .flatMap((t) => t.members)
          .find((m) => m.user_id === memberId);
        if (found) setMemberName(found.display_name);
      }
    } catch (e) {
      setError(errorMessage(e, "Failed to load teams"));
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, memberId]);

  useEffect(() => {
    void load();
  }, [load]);

  function clearMember() {
    const next = new URLSearchParams(searchParams);
    next.delete("member");
    setSearchParams(next);
    setMemberName(null);
  }

  function toggleExpanded(id: string) {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const filtering = debouncedSearch !== "" || memberId !== "";

  async function handleDelete(team: Team) {
    const ok = await confirm({
      title: "Delete team",
      body: `Delete team "${team.name}"?`,
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteTeam(team.id);
      await load();
    } catch (e) {
      setError(errorMessage(e, "Delete failed"));
    }
  }

  if (loading) return <LoadingState>Loading teams…</LoadingState>;

  return (
    <div className={styles.subPage}>
      <div className={styles.header}>
        <h1>Teams</h1>
        <p>
          A team is a named set of user accounts, such as a decision board or a
          security review team. A person can be in several teams.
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
          <h2 className={styles.sectionTitle}>All teams</h2>
          <Button variant="primary" onClick={() => setEditor({ team: null })}>
            New team
          </Button>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "var(--space-2)",
            marginBottom: "var(--space-3)",
          }}
        >
          <input
            type="search"
            className={styles.input}
            aria-label="Search teams"
            placeholder="Search by team or member name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minWidth: 280 }}
          />
          {search !== "" && (
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => {
                setSearch("");
                setDebouncedSearch("");
              }}
            >
              Clear search
            </button>
          )}
          {memberId && (
            <span className={styles.chip}>
              Teams of {memberName ?? "this person"}{" "}
              <button
                type="button"
                aria-label="Remove member filter"
                onClick={clearMember}
                style={{
                  border: 0,
                  background: "transparent",
                  cursor: "pointer",
                  color: "inherit",
                }}
              >
                ×
              </button>
            </span>
          )}
        </div>
        {debouncedSearch !== "" && (
          <p
            role="status"
            className={styles.sectionDesc}
            style={{ marginTop: 0 }}
          >
            {teams.length} {teams.length === 1 ? "team" : "teams"} with a name
            or member matching &lsquo;{debouncedSearch}&rsquo;
          </p>
        )}

        {teams.length === 0 && filtering ? (
          <EmptyState>No teams match the current filter.</EmptyState>
        ) : teams.length === 0 ? (
          <EmptyState>
            Teams group user accounts, for example a decision board, so that
            later features can ask a whole team to approve a checkpoint.
          </EmptyState>
        ) : (
          <Table
            caption="Teams"
            rows={teams}
            getRowKey={(t) => t.id}
            columns={[
              {
                key: "name",
                header: "Name",
                render: (t) => <strong>{t.name}</strong>,
              },
              {
                key: "description",
                header: "Description",
                render: (t) => t.description ?? "",
              },
              {
                key: "count",
                header: "Members",
                render: (t) => t.members.length,
              },
              {
                key: "preview",
                header: "Who",
                render: (t) => {
                  const open = expanded.has(t.id);
                  const canExpand = t.members.length > PREVIEW_MEMBERS;
                  const shown = open
                    ? t.members
                    : t.members.slice(0, PREVIEW_MEMBERS);
                  if (!filtering && !canExpand) return memberPreview(t);
                  return (
                    <div>
                      {shown.map((m, i) => (
                        <Fragment key={m.user_id}>
                          {i > 0 && ", "}
                          {highlight(m.display_name, debouncedSearch)}
                        </Fragment>
                      ))}
                      {t.members.length === 0 && "No members"}
                      {canExpand && (
                        <>
                          {" "}
                          <button
                            type="button"
                            className={styles.btnSecondary}
                            aria-expanded={open}
                            aria-label={`${open ? "Hide" : "Show all"} members of ${t.name}`}
                            onClick={() => toggleExpanded(t.id)}
                          >
                            {open
                              ? "Show fewer"
                              : `+${t.members.length - PREVIEW_MEMBERS} more`}
                          </button>
                        </>
                      )}
                    </div>
                  );
                },
              },
              {
                key: "actions",
                header: "",
                render: (t) => (
                  <div style={{ display: "flex", gap: "var(--space-2)" }}>
                    <button
                      type="button"
                      className={styles.btnSecondary}
                      aria-label={`Edit ${t.name}`}
                      onClick={() => setEditor({ team: t })}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={styles.btnSecondary}
                      aria-label={`Delete ${t.name}`}
                      onClick={() => void handleDelete(t)}
                    >
                      Delete
                    </button>
                  </div>
                ),
              },
            ]}
          />
        )}
      </section>

      <Modal
        open={editor !== null}
        onClose={() => setEditor(null)}
        title={editor?.team ? `Edit ${editor.team.name}` : "New team"}
      >
        {editor && (
          <TeamEditor
            key={editor.team?.id ?? "new"}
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
