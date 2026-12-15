import { useEffect, useState } from "react";
import { Button } from "./Button";
import { Input } from "./Input";
import { Modal } from "./Modal";
import { useAuth } from "./AuthContext";
import { buildAuthHeaders } from "./tokenStore";

type Props = {
  open: boolean;
  onClose: () => void;
};

type SetupResponse = {
  secret: string;
  provisioning_uri: string;
  qr_data_url: string;
};

function authHeader(): Record<string, string> {
  return buildAuthHeaders() as Record<string, string>;
}

export function MfaSetupPanel({ open, onClose }: Props) {
  const { user, refreshUser } = useAuth();
  const [setup, setSetup] = useState<SetupResponse | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setSetup(null);
      setCode("");
      setPassword("");
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const enrolled = user?.mfa_enabled ?? false;

  async function startSetup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/mfa/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ password }),
      });
      if (res.status === 401) throw new Error("Wrong password.");
      if (!res.ok) throw new Error(await res.text());
      const body = (await res.json()) as SetupResponse;
      setPassword("");
      setSetup(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to start MFA setup");
    } finally {
      setBusy(false);
    }
  }

  async function confirmEnable(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/mfa/enable", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ code }),
      });
      if (!res.ok) throw new Error("Invalid authenticator code.");
      await refreshUser();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to enable MFA");
    } finally {
      setBusy(false);
    }
  }

  async function disableMfa(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/mfa/disable", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) throw new Error("Wrong password.");
      await refreshUser();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to disable MFA");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Two-factor authentication">
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-4)",
        }}
      >
        {enrolled ? (
          <form
            onSubmit={disableMfa}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <p
              style={{
                margin: 0,
                fontSize: "var(--type-body)",
                color: "var(--neutral-ink)",
              }}
            >
              Two-factor authentication is currently <strong>enabled</strong>.
              To disable it, confirm your password.
            </p>
            <Input
              label="Password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {error && <span className="nd-field__error">{error}</span>}
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "var(--space-2)",
              }}
            >
              <Button
                variant="secondary"
                type="button"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                type="submit"
                disabled={busy || !password}
              >
                {busy ? "Disabling…" : "Disable 2FA"}
              </Button>
            </div>
          </form>
        ) : !setup ? (
          <form
            onSubmit={startSetup}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <p
              style={{
                margin: 0,
                fontSize: "var(--type-body)",
                color: "var(--neutral-ink)",
              }}
            >
              Add a time-based one-time-password (TOTP) authenticator to your
              account. You'll be asked for a 6-digit code in addition to your
              password when signing in. Confirm your password to start.
            </p>
            <Input
              label="Password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {error && <span className="nd-field__error">{error}</span>}
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "var(--space-2)",
              }}
            >
              <Button
                variant="secondary"
                type="button"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                type="submit"
                disabled={busy || !password}
              >
                {busy ? "Generating…" : "Generate secret"}
              </Button>
            </div>
          </form>
        ) : (
          <form
            onSubmit={confirmEnable}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <p
              style={{
                margin: 0,
                fontSize: "var(--type-body)",
                color: "var(--neutral-ink)",
              }}
            >
              Scan the QR code below with your authenticator app and enter the
              6-digit code it generates to confirm.
            </p>
            <div
              style={{
                display: "flex",
                gap: "var(--space-4)",
                alignItems: "center",
              }}
            >
              <img
                src={setup.qr_data_url}
                alt="TOTP QR code"
                width={160}
                height={160}
                style={{
                  border: "1px solid var(--neutral-hairline)",
                  borderRadius: "var(--radius-md)",
                  background: "var(--neutral-page)",
                  padding: 8,
                }}
              />
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                  minWidth: 0,
                }}
              >
                <span className="nd-label">Secret (manual entry)</span>
                <code
                  className="nd-mono"
                  style={{
                    background: "var(--surface-code)",
                    borderRadius: "var(--radius-md)",
                    padding: "6px 8px",
                    wordBreak: "break-all",
                  }}
                >
                  {setup.secret}
                </code>
              </div>
            </div>
            <Input
              label="6-digit code"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) =>
                setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              required
            />
            {error && <span className="nd-field__error">{error}</span>}
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "var(--space-2)",
              }}
            >
              <Button
                variant="secondary"
                type="button"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                type="submit"
                disabled={busy || code.length !== 6}
              >
                {busy ? "Enabling…" : "Enable 2FA"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
