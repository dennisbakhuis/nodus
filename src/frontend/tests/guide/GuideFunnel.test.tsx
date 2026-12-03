import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GuidePage } from "../../src/guide/GuidePage";
import type { MethodDefinition } from "../../src/funnel/methodTypes";
import bundled from "../fixtures/five-phase-funnel.nodus-method.json";

const definition = bundled as unknown as MethodDefinition;

const access = vi.hoisted(() => ({ canView: false }));
const api = vi.hoisted(() => ({
  listMethods: vi.fn(),
  getPublishedVersion: vi.fn(),
}));

vi.mock("../../src/shared/CapabilityRoute", () => ({
  useFunnelAccess: () => ({
    enabled: access.canView,
    canView: access.canView,
    tabLabel: "Funnel",
    isLoading: false,
  }),
}));
vi.mock("../../src/api/methods", () => ({
  listMethods: api.listMethods,
  getPublishedVersion: api.getPublishedVersion,
}));

beforeAll(() => {
  class IO {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", IO);
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  api.listMethods.mockReset();
  api.getPublishedVersion.mockReset();
  api.listMethods.mockResolvedValue([
    { key: "five-phase-funnel", published_version: { version: 1 } },
  ]);
  api.getPublishedVersion.mockResolvedValue({
    method_key: "five-phase-funnel",
    method_name: "Five-phase funnel",
    definition,
    issues: [],
  });
});

describe("Guide funnel chapter", () => {
  it("is hidden when the funnel is off", () => {
    access.canView = false;
    render(<GuidePage />);
    const nav = screen.getByRole("navigation", { name: /guide chapters/i });
    expect(within(nav).queryByText("Innovation funnel")).toBeNull();
    expect(screen.queryByText("How the process works here")).toBeNull();
    expect(api.listMethods).not.toHaveBeenCalled();
  });

  it("shows the chapter and the generated section when on", async () => {
    access.canView = true;
    render(<GuidePage />);
    const nav = screen.getByRole("navigation", { name: /guide chapters/i });
    expect(
      within(nav).getByRole("button", { name: "Innovation funnel" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", {
        level: 2,
        name: "How the process works here",
      }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(nav).getByRole("button", { name: "Five-phase funnel" }),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("heading", { level: 4, name: "1. Ideation" }),
    ).toBeInTheDocument();
  });
});
