import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FunnelPage } from "../../src/funnel/FunnelPage";
import { action, myWork, project } from "./FunnelPageFixtures";

const listProjects = vi.fn();
const getMyWork = vi.fn();
const listMethods = vi.fn();
const getPublishedVersion = vi.fn();
const setAddTarget = vi.fn();
let isWriter = true;

vi.mock("../../src/api/funnel", () => ({
  listProjects: (q: unknown) => listProjects(q),
  getMyWork: () => getMyWork(),
  getFunnelSummary: () => Promise.resolve({ methods: [] }),
  exportProjectsCsv: vi.fn(),
  createProject: vi.fn(),
  searchPersonOptions: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../src/api/methods", () => ({
  listMethods: () => listMethods(),
  getPublishedVersion: (k: string) => getPublishedVersion(k),
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isWriter }),
}));
vi.mock("../../src/shared/RadarCycleContext", () => ({
  useRadarCycle: () => ({ setFullBleed: vi.fn() }),
}));
vi.mock("../../src/shared/ExportContext", () => ({
  useExportTarget: () => ({ target: null, setTarget: vi.fn() }),
}));
vi.mock("../../src/shared/AddActionContext", () => ({
  useAddAction: () => ({ target: null, setTarget: setAddTarget }),
}));

function Search() {
  return <div data-testid="search">{useLocation().search}</div>;
}

function renderPage(url = "/funnel") {
  render(
    <MemoryRouter initialEntries={[url]}>
      <FunnelPage />
      <Search />
    </MemoryRouter>,
  );
}

const search = () => screen.getByTestId("search").textContent;

describe("FunnelPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isWriter = true;
    listProjects.mockResolvedValue({ items: [project()], total: 1 });
    getMyWork.mockResolvedValue(myWork());
    listMethods.mockResolvedValue([
      {
        key: "five-phase",
        name: "Five-phase funnel",
        published_version: { version: 1 },
      },
    ]);
    getPublishedVersion.mockResolvedValue({
      definition: {
        tracks: [{ key: "tech", label: "Technical services" }],
        phases: [
          { key: "ideation", label: "Ideation" },
          { key: "exploration", label: "Exploration" },
        ],
      },
    });
  });

  it("opens My work when something waits for the caller", async () => {
    getMyWork.mockResolvedValue(myWork({ actions: [action()] }));
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "My work" }),
    ).toBeInTheDocument();
    expect(listProjects).not.toHaveBeenCalled();
  });

  it("opens the table when My work is empty", async () => {
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "All projects" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("1 project")).toBeInTheDocument();
  });

  it("switches views and keeps the choice in the URL", async () => {
    getMyWork.mockResolvedValue(myWork({ actions: [action()] }));
    renderPage();
    await screen.findByRole("heading", { name: "My work" });
    fireEvent.click(screen.getByRole("button", { name: "All projects" }));
    expect(await screen.findByText("1 project")).toBeInTheDocument();
    expect(search()).toBe("?view=all");
  });

  it("round-trips the board view through the URL", async () => {
    getMyWork.mockResolvedValue(myWork({ actions: [action()] }));
    renderPage();
    await screen.findByRole("heading", { name: "My work" });
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    expect(await screen.findByText("Grid digital twin")).toBeInTheDocument();
    expect(search()).toBe("?view=board");
    expect(
      screen
        .getByRole("button", { name: "Board" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(listProjects).toHaveBeenCalledWith(
      expect.objectContaining({ method: "five-phase", limit: 200 }),
    );
  });

  it("opens the board from the URL with the filters applied", async () => {
    renderPage("/funnel?view=board&stale=1");
    await screen.findByText("Grid digital twin");
    expect(listProjects).toHaveBeenCalledWith(
      expect.objectContaining({ stale: true }),
    );
  });

  it("reads filters from the URL into the query and the sidebar", async () => {
    renderPage(
      "/funnel?status=active&status=on_hold&mine=1&sort=-title&q=grid",
    );
    await screen.findByText("1 project");
    expect(listProjects).toHaveBeenLastCalledWith({
      status: ["active", "on_hold"],
      mine: true,
      sort: "-title",
      q: "grid",
    });
    expect(screen.getByLabelText("Only mine")).toBeChecked();
    expect(screen.getByLabelText("Active")).toBeChecked();
    expect(screen.getByLabelText("Search projects")).toHaveValue("grid");
  });

  it("writes a toggled filter to the URL and refetches", async () => {
    renderPage("/funnel?view=all");
    await screen.findByText("1 project");
    fireEvent.click(screen.getByLabelText("On hold"));
    await waitFor(() => expect(search()).toContain("status=on_hold"));
    await waitFor(() =>
      expect(listProjects).toHaveBeenLastCalledWith({ status: ["on_hold"] }),
    );
  });

  it("offers phases and tracks from the published method", async () => {
    renderPage("/funnel?view=all");
    expect(await screen.findByLabelText("1 · Ideation")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("2 · Exploration"));
    await waitFor(() => expect(search()).toContain("phase=exploration"));
    expect(screen.getByLabelText("Track")).toBeInTheDocument();
    expect(screen.queryByLabelText("Method")).toBeNull();
  });

  it("debounces the search into the URL", async () => {
    renderPage("/funnel?view=all");
    await screen.findByText("1 project");
    fireEvent.change(screen.getByLabelText("Search projects"), {
      target: { value: "twin" },
    });
    await waitFor(() => expect(search()).toContain("q=twin"));
  });

  it("resets the filters", async () => {
    renderPage("/funnel?view=all&status=active&mine=1");
    await screen.findByText("1 project");
    fireEvent.click(screen.getByRole("button", { name: "Reset all filters" }));
    await waitFor(() => expect(search()).toBe("?view=all"));
  });

  it("offers the add action to a writer", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "All projects" });
    expect(setAddTarget).toHaveBeenCalledWith(
      expect.objectContaining({ label: "Add a project" }),
    );
  });

  it("does not offer the add action to a reader", async () => {
    isWriter = false;
    renderPage();
    await screen.findByRole("heading", { name: "All projects" });
    expect(setAddTarget).not.toHaveBeenCalled();
  });

  it("shows the method picker only with several published methods", async () => {
    listMethods.mockResolvedValue([
      { key: "a", name: "Method A", published_version: { version: 1 } },
      { key: "b", name: "Method B", published_version: { version: 1 } },
      { key: "c", name: "Draft only", published_version: null },
    ]);
    renderPage("/funnel?view=all");
    const picker = await screen.findByLabelText("Method");
    expect(picker.querySelectorAll("option")).toHaveLength(3);
  });
});
