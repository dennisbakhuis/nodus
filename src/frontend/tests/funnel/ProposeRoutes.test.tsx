import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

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
vi.mock("../../src/funnel/ProposePage", () => ({
  default: () => <div>propose page</div>,
}));
vi.mock("../../src/funnel/DecisionSessionPage", () => ({
  default: () => <div>session page</div>,
}));

import { App } from "../../src/App";

function renderAt(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <App />
    </MemoryRouter>,
  );
}

describe("funnel routes", () => {
  it("opens the proposal form, not a project called propose", async () => {
    renderAt("/projects/propose");
    expect(await screen.findByText("propose page")).toBeInTheDocument();
    expect(screen.queryByText("project page")).toBeNull();
  });

  it("opens a proposal", async () => {
    renderAt("/projects/proposals/abc");
    expect(await screen.findByText("propose page")).toBeInTheDocument();
  });

  it("opens a decision session, not a project", async () => {
    renderAt("/projects/sessions/s1");
    expect(await screen.findByText("session page")).toBeInTheDocument();
    expect(screen.queryByText("project page")).toBeNull();
  });

  it("still opens projects by identifier", async () => {
    renderAt("/projects/INN-0001");
    expect(await screen.findByText("project page")).toBeInTheDocument();
  });
});
