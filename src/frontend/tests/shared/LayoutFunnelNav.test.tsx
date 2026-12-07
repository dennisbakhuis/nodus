import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { Layout } from "../../src/shared/Layout";

type MockAuth = {
  isWriter: boolean;
  isAuthenticated: boolean;
  canViewList: boolean;
  canViewFunnel: boolean;
};
let mockAuth: MockAuth;
const settings: Record<string, string> = {};

vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => mockAuth,
}));
vi.mock("../../src/api/settings", () => ({
  getSetting: (key: string) =>
    key in settings
      ? Promise.resolve({ key, value: settings[key] })
      : Promise.reject(new Error("not found")),
}));
vi.mock("../../src/shared/RadarCycleContext", () => ({
  useRadarCycle: () => ({ fullBleed: false, setFullBleed: vi.fn() }),
}));
vi.mock("../../src/shared/ExportContext", () => ({
  useExportTarget: () => ({ target: null }),
}));
vi.mock("../../src/shared/AddActionContext", () => ({
  useAddAction: () => ({ target: null }),
}));
vi.mock("../../src/shared/DemoModeContext", () => ({
  useDemoMode: () => ({ target: null }),
}));
vi.mock("../../src/radar/ExportMenu", () => ({ ExportMenu: () => <div /> }));
vi.mock("../../src/radar/DataExportMenu", () => ({
  DataExportMenu: () => <div />,
}));
vi.mock("../../src/help/HelpButton", () => ({ HelpButton: () => <div /> }));
vi.mock("../../src/help/HelpPanel", () => ({ HelpPanel: () => <div /> }));
vi.mock("../../src/shared/AuthMenu", () => ({ AuthMenu: () => <div /> }));

function renderLayout() {
  return render(
    <MemoryRouter>
      <Layout>
        <div>content</div>
      </Layout>
    </MemoryRouter>,
  );
}

function navLinks() {
  const nav = screen.getByRole("navigation", { name: "Main navigation" });
  return Array.from(nav.querySelectorAll("a")).map((a) => [
    a.textContent,
    a.getAttribute("href"),
  ]);
}

describe("Layout header with the funnel off", () => {
  beforeEach(() => {
    for (const key of Object.keys(settings)) delete settings[key];
    mockAuth = {
      isWriter: true,
      isAuthenticated: true,
      canViewList: true,
      canViewFunnel: true,
    };
  });

  it("lists today's items with no divider or badge", async () => {
    renderLayout();
    await new Promise((r) => setTimeout(r, 0));
    expect(navLinks()).toEqual([
      ["Radar", "/radar"],
      ["Tree", "/tree"],
      ["List", "/list"],
      ["Manage", "/manage"],
      ["Guide", "/guide"],
    ]);
    expect(screen.queryByRole("separator")).toBeNull();
    expect(document.querySelector(".app-header__count")).toBeNull();
  });

  it("hides the Funnel item when the setting is on but the capability is off", async () => {
    settings["funnel.enabled"] = "true";
    mockAuth.canViewFunnel = false;
    renderLayout();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("link", { name: "Projects" })).toBeNull();
  });
});

describe("Layout header with the funnel on", () => {
  beforeEach(() => {
    for (const key of Object.keys(settings)) delete settings[key];
    settings["funnel.enabled"] = "true";
    mockAuth = {
      isWriter: true,
      isAuthenticated: true,
      canViewList: true,
      canViewFunnel: true,
    };
  });

  it("places Funnel after List and before Manage with a divider", async () => {
    renderLayout();
    await screen.findByRole("link", { name: "Projects" });
    expect(navLinks()).toEqual([
      ["Radar", "/radar"],
      ["Tree", "/tree"],
      ["List", "/list"],
      ["Projects", "/projects"],
      ["Manage", "/manage"],
      ["Guide", "/guide"],
    ]);
    expect(screen.getAllByRole("separator")).toHaveLength(1);
    const funnel = screen.getByRole("link", { name: "Projects" });
    expect(funnel.previousElementSibling).toBe(screen.getByRole("separator"));
  });

  it("uses the configured tab label", async () => {
    settings["funnel.tab_label"] = "Pipeline";
    renderLayout();
    expect(
      await screen.findByRole("link", { name: "Pipeline" }),
    ).toHaveAttribute("href", "/projects");
  });
});
