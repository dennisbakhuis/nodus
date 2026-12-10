import { useState } from "react";
import { useAuth } from "./AuthContext";
import { Button } from "./Button";
import { Modal } from "./Modal";
import { Field } from "./Field";
import { changeMyPassword } from "../api/password";
import { ApiError } from "../api/client";

const MIN_LENGTH = 4;

/**
 * Blocking popup shown while the signed-in account is marked "must change
 * password" (set by an admin when creating the account or resetting its
 * password). The user cannot dismiss it; a successful change clears the flag.
 */
export function PasswordChangeModal() {
  const { user, isAuthenticated, refreshUser, logout } = useAuth();
  const open = isAuthenticated && user?.must_change_password === true;

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (next.length < MIN_LENGTH) {
      setError(`The new password needs at least ${MIN_LENGTH} characters.`);
      return;
    }
    if (next !== repeat) {
      setError("The two new passwords are not the same.");
      return;
    }
    if (next === current) {
      setError("Choose a password that differs from the current one.");
      return;
    }
    setSaving(true);
    try {
      await changeMyPassword(current, next);
      setCurrent("");
      setNext("");
      setRepeat("");
      await refreshUser();
    } catch (err) {
      const detail = err instanceof ApiError ? err.detail : undefined;
      setError(
        typeof detail === "string" ? detail : "Could not change the password.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {}}
      dismissible={false}
      title="Choose a new password"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-4)",
        }}
      >
        <p style={{ margin: 0, color: "var(--neutral-ink-muted)" }}>
          Your password was set by an administrator. Choose your own before you
          continue.
        </p>
        <Field label="Current password" required>
          {({ id, required }) => (
            <input
              id={id}
              type="password"
              autoComplete="current-password"
              className="nd-input nd-input--md"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              aria-required={required}
            />
          )}
        </Field>
        <Field label="New password" required>
          {({ id, required }) => (
            <input
              id={id}
              type="password"
              autoComplete="new-password"
              className="nd-input nd-input--md"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              aria-required={required}
            />
          )}
        </Field>
        <Field label="New password again" required>
          {({ id, required }) => (
            <input
              id={id}
              type="password"
              autoComplete="new-password"
              className="nd-input nd-input--md"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
              aria-required={required}
            />
          )}
        </Field>
        {error && (
          <span role="alert" className="nd-field__error">
            {error}
          </span>
        )}
        <div className="nd-actions" style={{ marginTop: 0 }}>
          <Button type="submit" disabled={saving || !current || !next}>
            {saving ? "Saving…" : "Change password"}
          </Button>
          <button
            type="button"
            className="nd-action"
            onClick={() => void logout()}
          >
            Sign out
          </button>
        </div>
      </form>
    </Modal>
  );
}
