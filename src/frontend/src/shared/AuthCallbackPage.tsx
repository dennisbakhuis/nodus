import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "./AuthContext";

/**
 * Landing page for the Entra OIDC redirect.
 *
 * The backend ``/api/auth/entra/callback`` validates the ID token, issues a
 * local session, keeps its token in a short-lived HttpOnly cookie, and 302s
 * the browser here. This component collects the token once with
 * ``POST /api/auth/entra/complete``, hands it to AuthContext, and navigates
 * back to the radar. The token is never read from the URL, so a link cannot
 * sign the browser in to someone else's account.
 */
export function AuthCallbackPage() {
  const navigate = useNavigate();
  const { adoptToken } = useAuth();
  const [status, setStatus] = useState<"working" | "error">("working");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let token: string | null = null;
      try {
        const res = await fetch("/api/auth/entra/complete", {
          method: "POST",
          credentials: "same-origin",
        });
        if (res.ok) {
          token = ((await res.json()) as { token?: string }).token ?? null;
        }
      } catch {
        token = null;
      }
      if (cancelled) return;
      if (!token) {
        setStatus("error");
        return;
      }
      await adoptToken(token);
      if (cancelled) return;
      navigate("/radar", { replace: true });
    })();
    return () => {
      cancelled = true;
    };
  }, [adoptToken, navigate]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        height: "60vh",
        gap: "var(--space-3)",
        fontFamily: "var(--font-family)",
        color: "var(--neutral-ink)",
      }}
    >
      {status === "working" ? (
        <>
          <div style={{ fontSize: "var(--font-size-body)" }}>
            Signing you in…
          </div>
          <div
            style={{
              fontSize: "var(--font-size-sm)",
              color: "var(--neutral-ink-muted)",
            }}
          >
            One moment while we finalise your session.
          </div>
        </>
      ) : (
        <>
          <div style={{ fontSize: "var(--font-size-body)" }}>
            Sign-in failed.
          </div>
          <a href="/radar" className="nd-action">
            Return to the radar
          </a>
        </>
      )}
    </div>
  );
}
