import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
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
    render(
      <MemoryRouter>
        <GuidePage />
      </MemoryRouter>,
    );
    const nav = screen.getByRole("navigation", { name: /guide chapters/i });
    expect(within(nav).queryByText("Projects")).toBeNull();
    expect(screen.queryByText("How the process works here")).toBeNull();
    expect(api.listMethods).not.toHaveBeenCalled();
  });

  it("shows the chapter and a teaser of the process when on", async () => {
    access.canView = true;
    render(
      <MemoryRouter>
        <GuidePage />
      </MemoryRouter>,
    );
    const nav = screen.getByRole("navigation", { name: /guide chapters/i });
    expect(
      within(nav).getByRole("button", { name: "Projects" }),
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
    const journey = screen.getByRole("list", {
      name: "The phases of Five-phase funnel",
    });
    expect(within(journey).getAllByRole("listitem")).toHaveLength(5);
    expect(journey).toHaveTextContent("Ideation");
    expect(
      screen.getByText(/This process has five phases: Ideation, Exploration/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Read how the process works, phase by phase",
      }),
    ).toHaveAttribute("href", "/projects/method");
    const section = screen.getByRole("region", {
      name: "How the process works here",
    });
    expect(within(section).queryByRole("heading", { level: 4 })).toBeNull();
    expect(within(section).queryByText("Problem statement")).toBeNull();
  });

  it("links to the right process when several are published", async () => {
    access.canView = true;
    api.listMethods.mockResolvedValue([
      { key: "five-phase-funnel", published_version: { version: 1 } },
      { key: "second", published_version: { version: 2 } },
    ]);
    api.getPublishedVersion.mockImplementation(async (key: string) => ({
      method_key: key,
      method_name: key === "second" ? "Second process" : "Five-phase funnel",
      definition,
      issues: [],
    }));
    render(
      <MemoryRouter>
        <GuidePage />
      </MemoryRouter>,
    );
    const links = await screen.findAllByRole("link", {
      name: "Read how the process works, phase by phase",
    });
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/projects/method?process=five-phase-funnel",
      "/projects/method?process=second",
    ]);
  });
});
