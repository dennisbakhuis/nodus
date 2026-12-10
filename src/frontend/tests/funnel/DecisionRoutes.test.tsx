import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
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
vi.mock("../../src/funnel/AssessmentPage", () => ({
  default: () => <div>assessment page</div>,
}));
vi.mock("../../src/funnel/ReviewPage", () => ({
  default: () => <div>review page</div>,
}));
vi.mock("../../src/funnel/DecisionPage", () => ({
  default: () => <div>decision page</div>,
}));

import { App } from "../../src/App";

describe("decision route", () => {
  it("opens the decision page at the path the e-mail uses", async () => {
    render(
      <MemoryRouter initialEntries={["/projects/INN-0001/decide/board"]}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText("decision page")).toBeInTheDocument();
    expect(screen.queryByText("project page")).toBeNull();
  });
});
