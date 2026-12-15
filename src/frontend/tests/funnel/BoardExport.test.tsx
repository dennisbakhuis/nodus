import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { projectRowsToCsv } from "../../src/funnel/projectRowsCsv";
import { Layout } from "../../src/shared/Layout";
import { project } from "./FunnelPageFixtures";

vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({
    isWriter: true,
    isAuthenticated: true,
    canViewList: true,
    canViewFunnel: true,
  }),
}));
vi.mock("../../src/api/settings", () => ({
  getSetting: () => Promise.reject(new Error("not found")),
}));
vi.mock("../../src/shared/RadarCycleContext", () => ({
  useRadarCycle: () => ({ fullBleed: false, setFullBleed: vi.fn() }),
}));
vi.mock("../../src/shared/ExportContext", () => ({
  useExportTarget: () => ({
    target: { mode: "projects", fileBase: "projects", rows: [project()] },
    setTarget: vi.fn(),
  }),
}));
vi.mock("../../src/shared/AddActionContext", () => ({
  useAddAction: () => ({ target: null }),
}));
vi.mock("../../src/shared/DemoModeContext", () => ({
  useDemoMode: () => ({ target: null }),
}));
vi.mock("../../src/help/HelpButton", () => ({ HelpButton: () => <div /> }));
vi.mock("../../src/help/HelpPanel", () => ({ HelpPanel: () => <div /> }));
vi.mock("../../src/shared/AuthMenu", () => ({ AuthMenu: () => <div /> }));
vi.mock("../../src/funnel/useFunnelBadge", () => ({
  useFunnelBadge: () => 0,
}));

describe("projects export in the header", () => {
  it("shows an export button for the projects mode", () => {
    render(
      <MemoryRouter>
        <Layout>
          <div>content</div>
        </Layout>
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
  });

  it("serialises rows with the server's columns", () => {
    const csv = projectRowsToCsv([
      project({ title: '=Danger, "quoted"' }) as unknown as Record<
        string,
        unknown
      >,
    ]);
    const [head, row] = csv.split("\r\n");
    expect(head?.startsWith("identifier,title,summary")).toBe(true);
    expect(row).toContain('"\'=Danger, ""quoted"""');
  });

  it("adds the strategic priorities and the next decision date", () => {
    const csv = projectRowsToCsv([
      project({
        strategic_priorities: [
          { id: "a", name: "Net zero" },
          { id: "b", name: "Resilience" },
        ],
        next_decision_date: "2026-12-20",
      }) as unknown as Record<string, unknown>,
    ]);
    const [head, row] = csv.split("\r\n");
    expect(head).toContain("strategic_priorities,next_decision_date");
    expect(row).toContain('"Net zero; Resilience",2026-12-20');
  });
});
