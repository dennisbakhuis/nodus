import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { loadHelpContent } from "../../src/help/loadHelpContent";
import { routeToHelp } from "../../src/help/routeToHelp";

vi.mock("../../src/shared/AuthContext", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useAuth: () => ({
    isWriter: true,
    isAdmin: false,
    isAuthenticated: true,
    isLoading: false,
    canViewFunnel: true,
  }),
}));
vi.mock("../../src/shared/Layout", () => ({
  Layout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("../../src/shared/CapabilityRoute", () => ({
  CapabilityRoute: ({ children }: { children: ReactNode }) => <>{children}</>,
  useFunnelAccess: () => ({ canView: true }),
}));
vi.mock("../../src/help/HelpContext", () => ({
  HelpProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("../../src/shared/RadarCycleContext", () => ({
  RadarCycleProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("../../src/funnel/FunnelPage", () => ({
  FunnelPage: () => <div>funnel page</div>,
}));
vi.mock("../../src/funnel/ProjectPage", () => ({
  default: () => <div>project page</div>,
}));
vi.mock("../../src/funnel/AssessmentPage", () => ({
  default: () => <div>assessment page</div>,
}));
vi.mock("../../src/funnel/ReviewPage", () => ({
  default: () => <div>review page</div>,
}));

import { App } from "../../src/App";

function renderAt(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <App />
    </MemoryRouter>,
  );
}

describe("assessment routes", () => {
  it("opens the self-assessment, not the project", async () => {
    renderAt("/funnel/INN-0001/assess/pilot-check");
    expect(await screen.findByText("assessment page")).toBeInTheDocument();
    expect(screen.queryByText("project page")).toBeNull();
  });

  it("opens the review, not the project", async () => {
    renderAt("/funnel/INN-0001/review/abc");
    expect(await screen.findByText("review page")).toBeInTheDocument();
    expect(screen.queryByText("project page")).toBeNull();
  });

  it("still opens the project by identifier", async () => {
    renderAt("/funnel/INN-0001");
    expect(await screen.findByText("project page")).toBeInTheDocument();
  });
});

describe("assessment help", () => {
  it("maps both routes to the assessment page", () => {
    expect(routeToHelp("/funnel/INN-0001/assess/pilot-check").slug).toBe(
      "funnel-assessment",
    );
    expect(routeToHelp("/funnel/INN-0001/review/abc").slug).toBe(
      "funnel-assessment",
    );
    expect(routeToHelp("/funnel/INN-0001").slug).toBe("funnel-project");
  });

  it("ships the content", () => {
    expect(loadHelpContent("funnel-assessment")).toContain(
      "# Self-assessment and review",
    );
    expect(loadHelpContent("funnel-decisions")).toContain(
      "Reviews waiting for me",
    );
  });
});
