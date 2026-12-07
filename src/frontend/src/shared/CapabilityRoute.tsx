import { useEffect, useState, type ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { getSetting } from "../api/settings";
import { useAuth } from "./AuthContext";

type Capability = "canViewList" | "canBrowseCycles" | "canViewFunnel";

type Props = {
  capability: Capability;
  redirectTo?: string;
  children: ReactNode;
};

export const DEFAULT_FUNNEL_TAB_LABEL = "Projects";

export type FunnelAccess = {
  /** The `funnel.enabled` setting; false until read, and while the caller lacks `funnel_view`. */
  enabled: boolean;
  /** Caller holds the `funnel_view` capability AND `funnel.enabled` is true. */
  canView: boolean;
  /** Value of `funnel.tab_label`, default "Projects". */
  tabLabel: string;
  /** True while the settings are still being read. */
  isLoading: boolean;
};

function isTruthySetting(value: string | undefined): boolean {
  const v = (value ?? "").trim().toLowerCase();
  return v === "true" || v === "1";
}

/**
 * Funnel visibility for the current caller.
 *
 * Combines the `funnel_view` capability (via `useAuth().canViewFunnel`) with
 * the `funnel.enabled` and `funnel.tab_label` settings. Missing capability or
 * setting means false / default, so it is safe before the backend knows them.
 * Settings are only fetched when the capability is held.
 */
export const FUNNEL_SETTINGS_CHANGED_EVENT = "nodus:funnel-settings-changed";

export function notifyFunnelSettingsChanged(): void {
  window.dispatchEvent(new Event(FUNNEL_SETTINGS_CHANGED_EVENT));
}

export function useFunnelAccess(): FunnelAccess {
  const { canViewFunnel } = useAuth();
  const hasCapability = !!canViewFunnel;
  const [state, setState] = useState<{
    enabled: boolean;
    tabLabel: string;
    loaded: boolean;
  }>({ enabled: false, tabLabel: DEFAULT_FUNNEL_TAB_LABEL, loaded: false });
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const onChange = () => setReloadToken((n) => n + 1);
    window.addEventListener(FUNNEL_SETTINGS_CHANGED_EVENT, onChange);
    return () =>
      window.removeEventListener(FUNNEL_SETTINGS_CHANGED_EVENT, onChange);
  }, []);

  useEffect(() => {
    if (!hasCapability) return;
    let cancelled = false;
    Promise.all([
      getSetting("funnel.enabled").catch(() => ({ key: "", value: "" })),
      getSetting("funnel.tab_label").catch(() => ({ key: "", value: "" })),
    ]).then(([enabledRow, labelRow]) => {
      if (cancelled) return;
      setState({
        enabled: isTruthySetting(enabledRow.value),
        tabLabel: labelRow.value.trim() || DEFAULT_FUNNEL_TAB_LABEL,
        loaded: true,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [hasCapability, reloadToken]);

  const enabled = hasCapability && state.enabled;
  return {
    enabled,
    canView: enabled,
    tabLabel: hasCapability ? state.tabLabel : DEFAULT_FUNNEL_TAB_LABEL,
    isLoading: hasCapability && !state.loaded,
  };
}

/**
 * Route guard for the admin-configurable view capabilities (e.g. whether the
 * current role may open the list view). Redirects to `redirectTo` when the
 * capability is absent. `canViewFunnel` additionally requires the
 * `funnel.enabled` setting.
 *
 * Rendering nothing while auth/capabilities are still loading avoids a
 * redirect-flash before an admin's overrides are known.
 */
export function CapabilityRoute({
  capability,
  redirectTo = "/radar",
  children,
}: Props) {
  const auth = useAuth();
  const funnel = useFunnelAccess();
  if (auth.isLoading) return null;
  if (capability === "canViewFunnel") {
    if (funnel.isLoading) return null;
    if (!funnel.canView) return <Navigate to={redirectTo} replace />;
    return <>{children}</>;
  }
  if (!auth[capability]) return <Navigate to={redirectTo} replace />;
  return <>{children}</>;
}
