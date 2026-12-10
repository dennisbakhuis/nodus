import { Fragment, useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { useRadarCycle } from "./RadarCycleContext";
import { useAuth } from "./AuthContext";
import { AuthMenu } from "./AuthMenu";
import { useExportTarget } from "./ExportContext";
import { useAddAction } from "./AddActionContext";
import { useDemoMode } from "./DemoModeContext";
import { ExportMenu } from "../radar/ExportMenu";
import { DataExportMenu } from "../radar/DataExportMenu";
import { prepareTreeExportSvg } from "../tree/treeExport";
import { HelpButton } from "../help/HelpButton";
import { HelpPanel } from "../help/HelpPanel";
import { ProfileCompletionModal } from "./ProfileCompletionModal";
import { PasswordChangeModal } from "./PasswordChangeModal";
import { useFunnelAccess } from "./CapabilityRoute";
import { downloadProjectsCsv } from "../funnel/projectRowsCsv";
import { useFunnelBadge } from "../funnel/useFunnelBadge";
import { projectsPath } from "../funnel/paths";

export type NavGroup = "radar" | "funnel" | "manage";

export type NavItem = {
  label: string;
  to: string;
  group: NavGroup;
  /** When provided, the item is only shown while this is true. */
  visible?: boolean;
  /** Optional count badge rendered after the label. */
  count?: number;
};

/** Keeps visible items and records where a divider belongs: between two
 * adjacent items whose groups differ and are both radar/funnel. */
export function buildNavEntries(
  items: NavItem[],
): Array<{ item: NavItem; dividerBefore: boolean }> {
  const shown = items.filter((i) => i.visible !== false);
  return shown.map((item, index) => {
    const prev = shown[index - 1];
    const dividerBefore =
      !!prev &&
      prev.group !== item.group &&
      prev.group !== "manage" &&
      item.group !== "manage";
    return { item, dividerBefore };
  });
}

function usePrefersReducedMotion(): boolean {
  const [prefers, setPrefers] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefers(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefers(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return prefers;
}

type Props = {
  children: ReactNode;
};

export function Layout({ children }: Props) {
  const [navOpen, setNavOpen] = useState(false);
  const { fullBleed } = useRadarCycle();
  const { isWriter, isAuthenticated, canViewList } = useAuth();
  const { target: exportTarget } = useExportTarget();
  const { target: addTarget } = useAddAction();
  const { target: demoTarget } = useDemoMode();
  const reducedMotion = usePrefersReducedMotion();
  const showDemoBtn = !!demoTarget && !reducedMotion && isAuthenticated;
  const funnel = useFunnelAccess();
  const funnelBadge = useFunnelBadge(funnel.canView);
  const navItems: NavItem[] = [
    { label: "Radar", to: "/radar", group: "radar" },
    { label: "Tree", to: "/tree", group: "radar", visible: canViewList },
    { label: "List", to: "/list", group: "radar", visible: canViewList },
    {
      label: funnel.tabLabel,
      to: projectsPath(),
      group: "funnel",
      visible: funnel.canView,
      count: funnelBadge > 0 ? funnelBadge : undefined,
    },
    { label: "Manage", to: "/manage", group: "manage", visible: isWriter },
    { label: "Guide", to: "/guide", group: "manage" },
  ];
  const navEntries = buildNavEntries(navItems);

  return (
    <div
      className="app-shell"
      style={{ height: "100vh", display: "flex", flexDirection: "column" }}
    >
      <header
        className="app-header"
        style={{
          backgroundColor: "var(--header-bg)",
          color: "var(--header-fg)",
          borderBottom: "1px solid var(--header-border)",
          padding: "0 var(--space-6)",
          display: "flex",
          alignItems: "center",
          gap: "var(--space-8)",
          height: "56px",
          flexShrink: 0,
          position: "sticky",
          top: 0,
          zIndex: "var(--z-above)",
        }}
      >
        <div
          className="app-header__brand"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-2)",
          }}
        >
          <img
            src="/nodus_mark.svg"
            alt=""
            aria-hidden="true"
            style={{ height: "28px", width: "28px", display: "block" }}
          />
          <span
            style={{
              fontSize: "var(--font-size-lg)",
              fontWeight: "var(--font-weight-semibold)",
              letterSpacing: "-0.01em",
              color: "var(--header-fg)",
            }}
          >
            Nodus
          </span>
        </div>

        <button
          className="app-header__menu-toggle"
          aria-label={navOpen ? "Close navigation" : "Open navigation"}
          aria-expanded={navOpen}
          aria-controls="app-nav"
          onClick={() => setNavOpen((o) => !o)}
          style={{
            display: "none",
            background: "none",
            border: "none",
            color: "var(--header-fg)",
            cursor: "pointer",
            padding: "var(--space-2)",
            marginLeft: "auto",
            borderRadius: "var(--radius-md)",
          }}
        >
          <Icon name={navOpen ? "close" : "menu"} size={20} />
        </button>

        <div
          className="app-header__panel"
          style={{
            display: "flex",
            alignItems: "stretch",
            alignSelf: "stretch",
            justifyContent: "space-between",
            flex: 1,
            minWidth: 0,
            gap: "var(--space-5)",
          }}
        >
          <nav
            id="app-nav"
            aria-label="Main navigation"
            className="app-header__nav"
            style={{
              display: "flex",
              alignItems: "stretch",
              gap: "var(--space-1)",
            }}
          >
            {navEntries.map(({ item, dividerBefore }) => (
              <Fragment key={item.to}>
                {dividerBefore && (
                  <span
                    role="separator"
                    aria-orientation="vertical"
                    className="app-header__divider"
                    style={{
                      width: 1,
                      alignSelf: "stretch",
                      margin: "18px var(--space-2)",
                      backgroundColor: "var(--header-rule)",
                    }}
                  />
                )}
                <NavLink
                  to={item.to}
                  className="nd-nav-link"
                  onClick={() => setNavOpen(false)}
                >
                  {item.label}
                  {item.count !== undefined && (
                    <span
                      className="app-header__count"
                      style={{
                        marginLeft: 6,
                        minWidth: 18,
                        padding: "0 5px",
                        borderRadius: "var(--radius-round)",
                        background: "var(--header-hover)",
                        fontSize: "var(--font-size-xs)",
                        lineHeight: "18px",
                        textAlign: "center",
                        fontWeight: "var(--font-weight-medium)",
                        color: "var(--header-muted)",
                      }}
                    >
                      {item.count}
                    </span>
                  )}
                </NavLink>
              </Fragment>
            ))}
          </nav>
          <div
            className="app-header__actions"
            style={{
              minWidth: 150,
              display: "flex",
              justifyContent: "flex-end",
              alignItems: "center",
              gap: "var(--space-2)",
            }}
          >
            {showDemoBtn && demoTarget && (
              <div
                className="app-header__demo"
                style={{ position: "relative", display: "inline-flex" }}
              >
                <Button
                  type="button"
                  variant="header"
                  size="xs"
                  active={demoTarget.running}
                  onClick={demoTarget.onClick}
                  title={
                    demoTarget.running
                      ? "Stop presentation mode"
                      : "Start presentation mode"
                  }
                  aria-label={
                    demoTarget.running
                      ? "Stop presentation mode"
                      : "Start presentation mode"
                  }
                >
                  <Icon
                    name={demoTarget.running ? "pause" : "play"}
                    size={14}
                  />
                  {demoTarget.running ? "Stop" : "Demo"}
                </Button>
                {demoTarget.dwell && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      bottom: -6,
                      height: 3,
                      background: "var(--header-hover)",
                      overflow: "hidden",
                      pointerEvents: "none",
                    }}
                  >
                    <div
                      key={demoTarget.dwell.key}
                      style={{
                        height: "100%",
                        width: "100%",
                        background: "var(--brand-accent)",
                        transformOrigin: "left center",
                        animation: `nodus-demo-timer ${demoTarget.dwell.duration}ms linear forwards`,
                      }}
                    />
                  </div>
                )}
              </div>
            )}
            {addTarget && (isWriter || Boolean(addTarget.text)) && (
              <Button
                type="button"
                variant="header"
                size="xs"
                onClick={addTarget.onClick}
                title={addTarget.label ?? "Add a new technology"}
              >
                {addTarget.text ?? "Add"}
              </Button>
            )}
            {isAuthenticated && exportTarget?.mode === "radar" && (
              <ExportMenu
                svgRef={exportTarget.svgRef}
                data={exportTarget.data}
                variant="header"
              />
            )}
            {isAuthenticated && exportTarget?.mode === "tree" && (
              <ExportMenu
                svgRef={exportTarget.svgRef}
                data={exportTarget.data}
                fileBase={exportTarget.fileBase}
                prepare={prepareTreeExportSvg}
                variant="header"
              />
            )}
            {isAuthenticated && exportTarget?.mode === "data" && (
              <DataExportMenu
                data={exportTarget.data}
                filteredEntries={exportTarget.filteredEntries}
                selectedEntries={exportTarget.selectedEntries}
                variant="header"
              />
            )}
            {isAuthenticated && exportTarget?.mode === "projects" && (
              <Button
                type="button"
                variant="header"
                size="xs"
                onClick={() =>
                  downloadProjectsCsv(exportTarget.fileBase, exportTarget.rows)
                }
                title="Download the projects shown as CSV"
              >
                Export
              </Button>
            )}
            <HelpButton />
            <AuthMenu />
          </div>
        </div>
      </header>

      <main
        className="app-main"
        style={{
          position: "relative",
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          padding: fullBleed ? 0 : "var(--space-6)",
          maxWidth: fullBleed ? "none" : "1440px",
          width: "100%",
          margin: fullBleed ? 0 : "0 auto",
          overflow: "hidden",
        }}
      >
        {children}
      </main>

      <HelpPanel />
      <PasswordChangeModal />
      <ProfileCompletionModal />

      <style>{`
        @keyframes nodus-demo-timer {
          from { transform: scaleX(1); }
          to { transform: scaleX(0); }
        }
        @media (max-width: 900px) {
          .app-header {
            gap: var(--space-3) !important;
            z-index: calc(var(--z-dropdown) - 1) !important;
          }
          .app-header__menu-toggle {
            display: inline-flex !important;
            order: 2;
            margin-left: 0 !important;
          }
          .app-header__panel { order: 1; justify-content: flex-end !important; }
          .app-header__divider { display: none !important; }
          #app-nav {
            display: ${navOpen ? "flex" : "none"} !important;
            flex-direction: column;
            position: absolute;
            top: 56px;
            left: 0;
            right: 0;
            transform: none !important;
            background-color: var(--header-bg);
            border-bottom: 1px solid var(--header-border);
            padding: var(--space-2) var(--space-3) var(--space-3);
            z-index: var(--z-dropdown);
            box-shadow: var(--shadow-lg);
          }
          #app-nav .nd-nav-link {
            min-height: 40px;
            border-radius: var(--radius-md);
          }
          #app-nav .nd-nav-link::after { display: none; }
          #app-nav .nd-nav-link[aria-current="page"] {
            background: var(--header-hover);
          }
        }
        @media (max-width: 640px) {
          .app-header { padding: 0 var(--space-4) !important; }
          .app-header__menu-toggle { margin-left: auto !important; }
          .app-header__panel {
            display: ${navOpen ? "flex" : "none"} !important;
            flex: none !important;
            flex-direction: column;
            align-items: stretch !important;
            position: absolute;
            top: 56px;
            left: 0;
            right: 0;
            background-color: var(--header-bg);
            border-bottom: 1px solid var(--header-border);
            box-shadow: var(--shadow-lg);
            z-index: var(--z-dropdown);
          }
          #app-nav {
            position: static;
            border-bottom: none;
            box-shadow: none;
          }
          .app-header__actions {
            position: relative;
            flex-wrap: wrap;
            padding: var(--space-3) var(--space-4) var(--space-4);
            border-top: 1px solid var(--header-rule);
          }
          .app-header__actions > div:not(.app-header__demo) {
            position: static !important;
          }
        }
      `}</style>
    </div>
  );
}
