import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Layout } from "../../src/shared/Layout";
import { myWork } from "./FunnelPageFixtures";

const getMyWork = vi.fn();
let canViewFunnel = true;

vi.mock("../../src/api/funnel", () => ({ getMyWork: () => getMyWork() }));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({
    isWriter: true,
    isAuthenticated: true,
    canViewList: true,
    canViewFunnel,
  }),
}));
vi.mock("../../src/shared/CapabilityRoute", () => ({
  useFunnelAccess: () => ({
    enabled: canViewFunnel,
    canView: canViewFunnel,
    tabLabel: "Projects",
    isLoading: false,
  }),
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

function badgeData(badge: number) {
  const data = myWork();
  data.counts.badge = badge;
  return data;
}

function renderLayout() {
  return render(
    <MemoryRouter>
      <Layout>
        <div>content</div>
      </Layout>
    </MemoryRouter>,
  );
}

describe("Funnel nav badge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    canViewFunnel = true;
  });

  it("shows the my-work badge count on the Projects item", async () => {
    getMyWork.mockResolvedValue(badgeData(5));
    renderLayout();
    const link = screen.getByRole("link", { name: /^Projects/ });
    await waitFor(() => expect(link).toHaveTextContent("Projects5"));
  });

  it("hides the badge at zero", async () => {
    getMyWork.mockResolvedValue(badgeData(0));
    renderLayout();
    await waitFor(() => expect(getMyWork).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("link", { name: "Projects" })).toBeInTheDocument();
  });

  it("refreshes when the window regains focus", async () => {
    getMyWork
      .mockResolvedValueOnce(badgeData(1))
      .mockResolvedValue(badgeData(3));
    renderLayout();
    const link = screen.getByRole("link", { name: /^Projects/ });
    await waitFor(() => expect(link).toHaveTextContent("Projects1"));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(link).toHaveTextContent("Projects3"));
  });

  it("makes no request when the funnel is off", async () => {
    canViewFunnel = false;
    renderLayout();
    await Promise.resolve();
    expect(getMyWork).not.toHaveBeenCalled();
  });
});
