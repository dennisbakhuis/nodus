import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  createUser,
  deleteUser,
  getEntraConfig,
  getPersonCandidates,
  getSetting,
  getUserLinkedPerson,
  listUsers,
  resetUserPassword,
  updateUser,
  upsertSetting,
  type EntraAdminConfig,
  type UserAdminCreatePayload,
  type UserAdminRead,
  type UserLinkedPerson,
} from "./api";
import { ApiError } from "../api/client";
import type { PersonReadManagement } from "../manage/types";
import { Field } from "../shared/Field";
import { LoadingState } from "../shared/LoadingState";
import { Modal } from "../shared/Modal";
import { StatusBanner } from "../shared/StatusBanner";
import { useAuth } from "../shared/AuthContext";
import styles from "./ManagePage.module.css";

const HIDE_LOCAL_ADMIN_BADGE_KEY = "auth.hide_local_admin_badge";

// `public_reader` is intentionally absent: it is the implicit role of anonymous
// visitors and is rejected by the backend if assigned to an account.
const ROLE_OPTIONS: { value: string; label: string }[] = [
  { value: "reader", label: "Reader" },
  { value: "writer", label: "Writer" },
  { value: "admin", label: "Admin" },
];

const ROLE_LABEL: Record<string, string> = {
  public_reader: "Public reader",
  reader: "Reader",
  writer: "Writer",
  admin: "Admin",
};

const MAX_TEAM_CHIPS = 3;
const TEAM_FILTER_ALL = "";
const TEAM_FILTER_NONE = "__none__";

type EditForm = {
  username: string;
  first_name: string;
  last_name: string;
};

function emptyForm(): UserAdminCreatePayload {
  return {
    username: "",
    first_name: "",
    last_name: "",
    role: "reader",
    initial_password: "",
    must_change_password: true,
  };
}

type DeleteState = {
  user: UserAdminRead;
  info: UserLinkedPerson | null;
  action: "keep" | "delete";
  note: string;
  forceUnlink: boolean;
};

export function UsersPage() {
  const { authEnabled, providers } = useAuth();
  const entraEnabled = providers.includes("entra");
  const [users, setUsers] = useState<UserAdminRead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState<UserAdminCreatePayload>(emptyForm);
  const [creating, setCreating] = useState(false);
  const [resetTarget, setResetTarget] = useState<UserAdminRead | null>(null);
  const [resetPwd, setResetPwd] = useState("");
  const [resetSaving, setResetSaving] = useState(false);
  const [editTarget, setEditTarget] = useState<UserAdminRead | null>(null);
  const [editForm, setEditForm] = useState<EditForm>({
    username: "",
    first_name: "",
    last_name: "",
  });
  const [editSaving, setEditSaving] = useState(false);
  const [candidatePrompt, setCandidatePrompt] = useState<
    PersonReadManagement[] | null
  >(null);
  const [deleteState, setDeleteState] = useState<DeleteState | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [entraConfig, setEntraConfig] = useState<EntraAdminConfig | null>(null);
  const [teamFilter, setTeamFilter] = useState(TEAM_FILTER_ALL);
  const [hideBadge, setHideBadge] = useState(false);
  const [savedHideBadge, setSavedHideBadge] = useState(false);
  const [savingBadge, setSavingBadge] = useState(false);
  const [badgeStatus, setBadgeStatus] = useState<{
    kind: "ok" | "err";
    msg: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSetting(HIDE_LOCAL_ADMIN_BADGE_KEY)
      .then((s) => {
        if (cancelled) return;
        const on = s.value === "true";
        setHideBadge(on);
        setSavedHideBadge(on);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!entraEnabled) return;
    let cancelled = false;
    getEntraConfig()
      .then((cfg) => {
        if (!cancelled) setEntraConfig(cfg);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [entraEnabled]);

  async function handleSaveBadge() {
    setSavingBadge(true);
    setBadgeStatus(null);
    try {
      const row = await upsertSetting(
        HIDE_LOCAL_ADMIN_BADGE_KEY,
        hideBadge ? "true" : "false",
      );
      const on = row.value === "true";
      setHideBadge(on);
      setSavedHideBadge(on);
      setBadgeStatus({ kind: "ok", msg: "Saved. Reload to see the change." });
    } catch (e) {
      setBadgeStatus({
        kind: "err",
        msg: e instanceof Error ? e.message : "Save failed",
      });
    } finally {
      setSavingBadge(false);
    }
  }

  const teamOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const u of users) {
      for (const t of u.teams ?? []) byId.set(t.id, t.name);
    }
    return [...byId.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [users]);

  const visibleUsers = useMemo(() => {
    if (teamFilter === TEAM_FILTER_ALL) return users;
    if (teamFilter === TEAM_FILTER_NONE) {
      return users.filter((u) => (u.teams ?? []).length === 0);
    }
    return users.filter((u) =>
      (u.teams ?? []).some((t) => t.id === teamFilter),
    );
  }, [users, teamFilter]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setUsers(await listUsers());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load users");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const candidates = await getPersonCandidates(
        form.first_name,
        form.last_name,
      );
      if (candidates.length > 0) {
        setCandidatePrompt(candidates);
        return;
      }
      await finalizeCreate({});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
    } finally {
      setCreating(false);
    }
  }

  async function finalizeCreate(extra: Partial<UserAdminCreatePayload>) {
    setCreating(true);
    setError(null);
    try {
      await createUser({ ...form, ...extra });
      setShowCreate(false);
      setForm(emptyForm());
      setCandidatePrompt(null);
      await load();
    } catch (err) {
      // Backstop: the backend also refuses a silent duplicate and returns the
      // matching candidates, so surface the same prompt.
      const detail = err instanceof ApiError ? err.detail : undefined;
      if (
        detail &&
        typeof detail === "object" &&
        (detail as { reason?: string }).reason === "person_match"
      ) {
        setCandidatePrompt(
          (detail as { candidates?: PersonReadManagement[] }).candidates ?? [],
        );
      } else {
        setError(err instanceof Error ? err.message : "Failed to create user");
      }
    } finally {
      setCreating(false);
    }
  }

  async function handleRoleChange(user: UserAdminRead, role: string) {
    setError(null);
    try {
      await updateUser(user.id, { role });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to change role");
    }
  }

  async function handleToggleActive(user: UserAdminRead) {
    setError(null);
    try {
      await updateUser(user.id, { is_active: !user.is_active });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update user");
    }
  }

  function openDelete(user: UserAdminRead) {
    setDeleteState({
      user,
      info: null,
      action: "keep",
      note: "",
      forceUnlink: false,
    });
    void getUserLinkedPerson(user.id)
      .then((info) =>
        setDeleteState((s) =>
          s && s.user.id === user.id ? { ...s, info } : s,
        ),
      )
      .catch(() => undefined);
  }

  async function submitDelete() {
    if (!deleteState) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteUser(deleteState.user.id, {
        person_action: deleteState.action,
        note: deleteState.note.trim() || undefined,
        force_unlink_topics: deleteState.forceUnlink,
      });
      setDeleteState(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete user");
    } finally {
      setDeleting(false);
    }
  }

  function openEdit(user: UserAdminRead) {
    setEditTarget(user);
    setEditForm({
      username: user.username,
      first_name: user.first_name,
      last_name: user.last_name,
    });
  }

  async function handleEditSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setEditSaving(true);
    setError(null);
    try {
      await updateUser(editTarget.id, {
        username: editForm.username,
        first_name: editForm.first_name,
        last_name: editForm.last_name,
      });
      setEditTarget(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update user");
    } finally {
      setEditSaving(false);
    }
  }

  async function handleResetSubmit() {
    if (!resetTarget || resetPwd.length < 4) return;
    setResetSaving(true);
    setError(null);
    try {
      await resetUserPassword(resetTarget.id, resetPwd, true);
      setResetTarget(null);
      setResetPwd("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to reset password");
    } finally {
      setResetSaving(false);
    }
  }

  if (loading) return <LoadingState>Loading users…</LoadingState>;

  return (
    <div className={styles.subPage}>
      <div className={styles.header}>
        <h1>Users</h1>
        <p>
          Create users, edit their details, change roles, reset passwords,
          deactivate, or permanently delete accounts.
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
          <h2 className={styles.sectionTitle}>All users</h2>
          {!showCreate && (
            <button
              className={styles.btnPrimary}
              type="button"
              onClick={() => setShowCreate(true)}
            >
              Add user
            </button>
          )}
        </div>

        {showCreate && (
          <form
            onSubmit={(e) => void handleCreate(e)}
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "var(--space-3)",
              marginBottom: "var(--space-4)",
              padding: "var(--space-4)",
              border: "1px dashed var(--color-ring-boundary)",
              borderRadius: 6,
            }}
          >
            <Field label="Username" required>
              {({ id, invalid, required }) => (
                <input
                  id={id}
                  className={styles.input}
                  value={form.username}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, username: e.target.value }))
                  }
                  required={required}
                  aria-invalid={invalid}
                  style={{ width: "100%" }}
                />
              )}
            </Field>
            <Field label="Role">
              {({ id }) => (
                <select
                  id={id}
                  className={styles.input}
                  value={form.role}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, role: e.target.value }))
                  }
                  style={{ width: "100%" }}
                >
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="First name" required>
              {({ id, invalid, required }) => (
                <input
                  id={id}
                  className={styles.input}
                  value={form.first_name}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, first_name: e.target.value }))
                  }
                  required={required}
                  aria-invalid={invalid}
                  style={{ width: "100%" }}
                />
              )}
            </Field>
            <Field label="Last name" required>
              {({ id, invalid, required }) => (
                <input
                  id={id}
                  className={styles.input}
                  value={form.last_name}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, last_name: e.target.value }))
                  }
                  required={required}
                  aria-invalid={invalid}
                  style={{ width: "100%" }}
                />
              )}
            </Field>
            <div style={{ gridColumn: "1 / -1" }}>
              <Field label="Initial password" required>
                {({ id, invalid, required }) => (
                  <input
                    id={id}
                    className={styles.input}
                    type="password"
                    value={form.initial_password}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        initial_password: e.target.value,
                      }))
                    }
                    required={required}
                    aria-invalid={invalid}
                    minLength={4}
                    style={{ width: "100%" }}
                  />
                )}
              </Field>
            </div>
            <label
              style={{
                gridColumn: "1 / -1",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <input
                type="checkbox"
                checked={form.must_change_password ?? true}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    must_change_password: e.target.checked,
                  }))
                }
              />
              Force password change on first login
            </label>
            <div className={styles.actionsRow} style={{ gridColumn: "1 / -1" }}>
              <button
                type="submit"
                className={styles.btnPrimary}
                disabled={creating}
              >
                {creating ? "Creating…" : "Create user"}
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => {
                  setShowCreate(false);
                  setForm(emptyForm());
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div style={{ margin: "0 0 var(--space-3)" }}>
          <label>
            <span className={styles.sectionDesc}>Team </span>
            <select
              className={styles.input}
              aria-label="Filter by team"
              value={teamFilter}
              onChange={(e) => setTeamFilter(e.target.value)}
            >
              <option value={TEAM_FILTER_ALL}>All teams</option>
              {teamOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
              <option value={TEAM_FILTER_NONE}>In no team</option>
            </select>
          </label>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Username</th>
                <th>Name</th>
                <th>Role</th>
                <th>Teams</th>
                <th>Status</th>
                <th>Flags</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {visibleUsers.map((u) => {
                const isEntra = u.entra_oid != null;
                return (
                  <tr key={u.id}>
                    <td>{u.username}</td>
                    <td>
                      {u.first_name} {u.last_name}
                    </td>
                    <td>
                      {isEntra ? (
                        (ROLE_LABEL[u.role] ?? u.role)
                      ) : (
                        <select
                          className={styles.input}
                          value={u.role}
                          aria-label={`Role for ${u.username}`}
                          onChange={(e) =>
                            void handleRoleChange(u, e.target.value)
                          }
                        >
                          {ROLE_OPTIONS.map((r) => (
                            <option key={r.value} value={r.value}>
                              {ROLE_LABEL[r.value]}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: "var(--space-1)",
                        }}
                      >
                        {(u.teams ?? []).slice(0, MAX_TEAM_CHIPS).map((t) => (
                          <Link
                            key={t.id}
                            className={styles.chip}
                            style={{ textDecoration: "none" }}
                            to={`/manage/teams?member=${encodeURIComponent(u.id)}`}
                            title={`Teams of ${u.first_name} ${u.last_name}`}
                          >
                            {t.name}
                          </Link>
                        ))}
                        {(u.teams ?? []).length > MAX_TEAM_CHIPS && (
                          <Link
                            className={`${styles.chip} ${styles.chipMuted}`}
                            style={{ textDecoration: "none" }}
                            to={`/manage/teams?member=${encodeURIComponent(u.id)}`}
                            title={(u.teams ?? [])
                              .slice(MAX_TEAM_CHIPS)
                              .map((t) => t.name)
                              .join(", ")}
                          >
                            +{(u.teams ?? []).length - MAX_TEAM_CHIPS}
                          </Link>
                        )}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`${styles.chip} ${u.is_active ? "" : styles.chipMuted}`}
                      >
                        {u.is_active ? "active" : "inactive"}
                      </span>
                    </td>
                    <td>
                      {isEntra && <span className={styles.chip}>Entra</span>}{" "}
                      {u.mfa_enabled && (
                        <span className={styles.chip}>MFA</span>
                      )}{" "}
                      {u.must_change_password && (
                        <span className={styles.chip}>must-reset</span>
                      )}
                    </td>
                    <td>
                      {isEntra ? (
                        <span className={styles.sectionDesc}>
                          Managed in Entra
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={styles.btnSecondary}
                            onClick={() => openEdit(u)}
                          >
                            Edit
                          </button>{" "}
                          <button
                            type="button"
                            className={styles.btnSecondary}
                            onClick={() => {
                              setResetTarget(u);
                              setResetPwd("");
                            }}
                          >
                            Reset password
                          </button>{" "}
                          <button
                            type="button"
                            className={styles.btnSecondary}
                            onClick={() => void handleToggleActive(u)}
                          >
                            {u.is_active ? "Deactivate" : "Reactivate"}
                          </button>{" "}
                          <button
                            type="button"
                            className={styles.btnDanger}
                            onClick={() => openDelete(u)}
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {entraEnabled && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Entra role mapping</h2>
          <p className={styles.sectionDesc}>
            Users signing in through Microsoft Entra are provisioned
            automatically and their role is re-synced on every login, so their
            profile is read-only here. The role comes from the token's app-role
            claim first; the group mapping below is used only when that claim is
            absent.
          </p>
          <p className={styles.sectionDesc}>
            <strong>App roles (primary).</strong> Assigned in Entra on the app
            registration, so they need no server configuration and are never
            suppressed for users in many groups. These claim values are
            recognised:
          </p>
          {entraConfig && entraConfig.app_role_values.length > 0 && (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>App role claim value</th>
                </tr>
              </thead>
              <tbody>
                {entraConfig.app_role_values.map((value) => (
                  <tr key={value}>
                    <td>{ROLE_LABEL[value] ?? value}</td>
                    <td>
                      <code>{value}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className={styles.sectionDesc}>
            <strong>Group object IDs (fallback).</strong> Configured via
            environment variables on the server.
          </p>
          {entraConfig && entraConfig.groups.length > 0 ? (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Entra group object ID</th>
                </tr>
              </thead>
              <tbody>
                {entraConfig.groups.map((g) => (
                  <tr key={g.role}>
                    <td>{ROLE_LABEL[g.role] ?? g.role}</td>
                    <td>
                      <code>{g.group_id}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className={styles.sectionDesc}>
              No Entra group→role mapping is configured.
            </p>
          )}
        </section>
      )}

      {!authEnabled && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Auth-disabled banner</h2>
          <p className={styles.sectionDesc}>
            When the server runs with <code>NODUS_AUTH_DISABLED</code>, the
            header shows an orange <em>Auth disabled — local admin</em> badge so
            it's obvious every request is acting as the synthetic admin. Hiding
            it is useful for clean screenshots and demos. The setting is
            persisted and included in backup/restore.
          </p>

          <div style={{ marginBottom: "var(--space-3)" }}>
            <Field
              label="Hide the 'Auth disabled — local admin' badge"
              helper="Takes effect on the next page reload."
            >
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  type="checkbox"
                  checked={hideBadge}
                  onChange={(e) => setHideBadge(e.target.checked)}
                  style={{ width: 18, height: 18 }}
                />
              )}
            </Field>
          </div>

          <StatusBanner
            variant={badgeStatus?.kind === "ok" ? "success" : "error"}
            message={badgeStatus ? badgeStatus.msg : null}
            onDismiss={() => setBadgeStatus(null)}
          />
          <div className={styles.actionsRow}>
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={() => void handleSaveBadge()}
              disabled={savingBadge || hideBadge === savedHideBadge}
            >
              {savingBadge ? "Saving…" : "Save"}
            </button>
          </div>
        </section>
      )}

      <Modal
        open={editTarget !== null}
        onClose={() => setEditTarget(null)}
        title={editTarget ? `Edit ${editTarget.username}` : "Edit user"}
      >
        <form onSubmit={(e) => void handleEditSubmit(e)}>
          <Field label="Username" required>
            {({ id, invalid, required }) => (
              <input
                id={id}
                className={styles.input}
                value={editForm.username}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, username: e.target.value }))
                }
                required={required}
                aria-invalid={invalid}
                style={{ width: "100%" }}
                autoFocus
              />
            )}
          </Field>
          <Field label="First name" required>
            {({ id, invalid, required }) => (
              <input
                id={id}
                className={styles.input}
                value={editForm.first_name}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, first_name: e.target.value }))
                }
                required={required}
                aria-invalid={invalid}
                style={{ width: "100%" }}
              />
            )}
          </Field>
          <Field label="Last name" required>
            {({ id, invalid, required }) => (
              <input
                id={id}
                className={styles.input}
                value={editForm.last_name}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, last_name: e.target.value }))
                }
                required={required}
                aria-invalid={invalid}
                style={{ width: "100%" }}
              />
            )}
          </Field>
          <div className={styles.actionsRow}>
            <button
              type="submit"
              className={styles.btnPrimary}
              disabled={editSaving}
            >
              {editSaving ? "Saving…" : "Save changes"}
            </button>
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => setEditTarget(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {resetTarget && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.4)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
          }}
          onClick={() => setResetTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "var(--color-white)",
              padding: "var(--space-6)",
              borderRadius: 8,
              minWidth: 360,
            }}
          >
            <h2 className={styles.sectionTitle}>
              Reset password for {resetTarget.username}
            </h2>
            <p className={styles.sectionDesc}>
              The user will be required to change this on their next login.
            </p>
            <input
              className={styles.input}
              type="password"
              value={resetPwd}
              onChange={(e) => setResetPwd(e.target.value)}
              placeholder="New password (min 4 chars)"
              style={{ width: "100%" }}
              autoFocus
            />
            <div className={styles.actionsRow}>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={resetSaving || resetPwd.length < 4}
                onClick={() => void handleResetSubmit()}
              >
                {resetSaving ? "Saving…" : "Set password"}
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setResetTarget(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <Modal
        open={candidatePrompt !== null}
        onClose={() => setCandidatePrompt(null)}
        title="Existing people match this name"
      >
        <p className={styles.sectionDesc}>
          One or more People records match{" "}
          <strong>
            {form.first_name} {form.last_name}
          </strong>
          . Link the new account to an existing record, or create a fresh
          profile.
        </p>
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {candidatePrompt?.map((c) => (
            <li
              key={c.id}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "var(--space-3)",
                padding: "var(--space-2) 0",
                borderBottom: "1px solid var(--color-border)",
              }}
            >
              <span>
                <strong>{c.full_name}</strong>
                {c.company ? ` — ${c.company}` : ""}
                {c.email ? ` · ${c.email}` : ""}
              </span>
              <button
                type="button"
                className={styles.btnSecondary}
                disabled={creating}
                onClick={() => void finalizeCreate({ person_id: c.id })}
              >
                Link this person
              </button>
            </li>
          ))}
        </ul>
        <div className={styles.actionsRow}>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={creating}
            onClick={() => void finalizeCreate({ create_new_person: true })}
          >
            Create new profile
          </button>
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => setCandidatePrompt(null)}
          >
            Cancel
          </button>
        </div>
      </Modal>

      <Modal
        open={deleteState !== null}
        onClose={() => setDeleteState(null)}
        title={
          deleteState ? `Delete ${deleteState.user.username}?` : "Delete user"
        }
      >
        {deleteState && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <p className={styles.sectionDesc}>
              This permanently removes the account and revokes its sessions and
              API keys. This cannot be undone.
            </p>
            {deleteState.info?.person ? (
              <div>
                Linked profile:{" "}
                <strong>{deleteState.info.person.full_name}</strong>
                {deleteState.info.topic_link_count > 0 && (
                  <> · linked to {deleteState.info.topic_link_count} topic(s)</>
                )}
              </div>
            ) : (
              <div className={styles.sectionDesc}>
                No linked People profile.
              </div>
            )}
            <fieldset
              style={{
                border: "none",
                padding: 0,
                margin: 0,
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input
                  type="radio"
                  name="person_action"
                  checked={deleteState.action === "keep"}
                  onChange={() =>
                    setDeleteState((s) => s && { ...s, action: "keep" })
                  }
                />
                Keep the People profile (unlink from the account)
              </label>
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input
                  type="radio"
                  name="person_action"
                  checked={deleteState.action === "delete"}
                  onChange={() =>
                    setDeleteState((s) => s && { ...s, action: "delete" })
                  }
                />
                Also delete the People profile
              </label>
            </fieldset>
            {deleteState.action === "keep" && (
              <Field label="Note (optional)">
                {({ id }) => (
                  <textarea
                    id={id}
                    className={styles.input}
                    rows={2}
                    value={deleteState.note}
                    onChange={(e) =>
                      setDeleteState((s) => s && { ...s, note: e.target.value })
                    }
                    style={{ width: "100%" }}
                  />
                )}
              </Field>
            )}
            {deleteState.action === "delete" &&
              (deleteState.info?.topic_link_count ?? 0) > 0 && (
                <label
                  style={{ display: "flex", gap: 6, alignItems: "center" }}
                >
                  <input
                    type="checkbox"
                    checked={deleteState.forceUnlink}
                    onChange={(e) =>
                      setDeleteState(
                        (s) => s && { ...s, forceUnlink: e.target.checked },
                      )
                    }
                  />
                  Remove the person from {deleteState.info?.topic_link_count}{" "}
                  topic(s) first
                </label>
              )}
            <div className={styles.actionsRow}>
              <button
                type="button"
                className={styles.btnDanger}
                disabled={
                  deleting ||
                  (deleteState.action === "delete" &&
                    (deleteState.info?.topic_link_count ?? 0) > 0 &&
                    !deleteState.forceUnlink)
                }
                onClick={() => void submitDelete()}
              >
                {deleting ? "Deleting…" : "Delete user"}
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setDeleteState(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
