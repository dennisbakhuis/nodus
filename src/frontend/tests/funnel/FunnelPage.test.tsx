import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FunnelPage } from "../../src/funnel/FunnelPage";
import { action, myWork, project } from "./FunnelPageFixtures";
import { proposal } from "./ProposalFixtures";

const listProjects = vi.fn();
const getMyWork = vi.fn();
const listMethods = vi.fn();
const getPublishedVersion = vi.fn();
const getFunnelSummary = vi.fn();
const setAddTarget = vi.fn();
const getIntake = vi.fn();
let isWriter = true;
let isAdmin = false;

vi.mock("../../src/api/funnel", () => ({
  listProjects: (q: unknown) => listProjects(q),
  getMyWork: () => getMyWork(),
  getFunnelSummary: () => getFunnelSummary(),
  exportProjectsCsv: vi.fn(),
  createProject: vi.fn(),
  searchPersonOptions: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../src/api/proposals", () => ({
  listProposals: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  getIntake: () => getIntake(),
}));
vi.mock("../../src/funnel/DecisionsView", () => ({
  DecisionsView: () => <div>Decisions view</div>,
}));
vi.mock("../../src/api/methods", () => ({
  listMethods: () => listMethods(),
  getPublishedVersion: (k: string) => getPublishedVersion(k),
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isWriter, isAdmin }),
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

function renderPage(url = "/projects") {
  render(
    <MemoryRouter initialEntries={[url]}>
      <FunnelPage />
      <Search />
    </MemoryRouter>,
  );
}

const search = () => screen.getByTestId("search").textContent;

function intakeMethod(mode: "direct" | "validated") {
  return {
    key: `m-${mode}`,
    name: `Method ${mode}`,
    item_word: "project",
    mode,
    who_may_start: "reader",
    can_start: true,
    tracks: [],
    intake: null,
  };
}

describe("FunnelPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isWriter = true;
    isAdmin = false;
    getIntake.mockResolvedValue({ methods: [] });
    listProjects.mockResolvedValue({ items: [project()], total: 1 });
    getMyWork.mockResolvedValue(myWork());
    getFunnelSummary.mockResolvedValue({ methods: [] });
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
    fireEvent.click(screen.getByRole("button", { name: "Funnel board" }));
    expect(await screen.findByText("Grid digital twin")).toBeInTheDocument();
    expect(search()).toBe("?view=board");
    expect(
      screen
        .getByRole("button", { name: "Funnel board" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(listProjects).toHaveBeenCalledWith(
      expect.objectContaining({ method: "five-phase", limit: 200 }),
    );
  });

  it("opens the board from the URL with the filters applied", async () => {
    renderPage("/projects?view=board&stale=1");
    await screen.findByText("Grid digital twin");
    expect(listProjects).toHaveBeenCalledWith(
      expect.objectContaining({ stale: true }),
    );
  });

  it("reads filters from the URL into the query and the sidebar", async () => {
    renderPage(
      "/projects?status=active&status=on_hold&mine=1&sort=-title&q=grid",
    );
    await screen.findByText("1 project");
    expect(listProjects).toHaveBeenLastCalledWith({
      status: ["active", "on_hold"],
      mine: true,
      sort: "-title",
      q: "grid",
    });
    expect(screen.getByLabelText("Only mine")).toBeChecked();
    expect(screen.getByRole("button", { name: "Active" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Search projects")).toHaveValue("grid");
  });

  it("writes a toggled filter to the URL and refetches", async () => {
    renderPage("/projects?view=all");
    await screen.findByText("1 project");
    fireEvent.click(screen.getByRole("button", { name: "On hold" }));
    await waitFor(() => expect(search()).toContain("status=on_hold"));
    await waitFor(() =>
      expect(listProjects).toHaveBeenLastCalledWith({ status: ["on_hold"] }),
    );
  });

  it("offers phases and tracks from the published method", async () => {
    renderPage("/projects?view=all");
    expect(await screen.findByLabelText("1 · Ideation")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("2 · Exploration"));
    await waitFor(() => expect(search()).toContain("phase=exploration"));
    expect(screen.getByLabelText("Track")).toBeInTheDocument();
    expect(screen.queryByLabelText("Process")).toBeNull();
  });

  it("debounces the search into the URL", async () => {
    renderPage("/projects?view=all");
    await screen.findByText("1 project");
    fireEvent.change(screen.getByLabelText("Search projects"), {
      target: { value: "twin" },
    });
    await waitFor(() => expect(search()).toContain("q=twin"));
  });

  it("resets the filters", async () => {
    renderPage("/projects?view=all&status=active&mine=1");
    await screen.findByText("1 project");
    fireEvent.click(screen.getByRole("button", { name: "Reset all filters" }));
    await waitFor(() => expect(search()).toBe("?view=all"));
  });

  it("opens the board on the process with the most projects", async () => {
    getFunnelSummary.mockResolvedValue({
      methods: [
        {
          method_key: "a",
          method_name: "A",
          total: 1,
          phases: [],
          by_status: {},
        },
        {
          method_key: "b",
          method_name: "B",
          total: 9,
          phases: [],
          by_status: {},
        },
      ],
    });
    listMethods.mockResolvedValue([
      { key: "a", name: "Method A", published_version: { version: 1 } },
      { key: "b", name: "Method B", published_version: { version: 1 } },
    ]);
    renderPage("/projects?view=board");
    await waitFor(() =>
      expect(listProjects).toHaveBeenCalledWith(
        expect.objectContaining({ method: "b" }),
      ),
    );
    expect(screen.getByLabelText("Process")).toHaveValue("b");
    expect(screen.queryByRole("option", { name: "All processes" })).toBeNull();
  });

  it("shows the process picker only for the board and the table", async () => {
    listMethods.mockResolvedValue([
      { key: "a", name: "Method A", published_version: { version: 1 } },
      { key: "b", name: "Method B", published_version: { version: 1 } },
    ]);
    renderPage("/projects?view=decisions");
    await screen.findByText("Decisions view");
    expect(screen.queryByLabelText("Process")).toBeNull();
  });

  it("offers a writer the intake, not the path without questions", async () => {
    getIntake.mockResolvedValue({ methods: [intakeMethod("direct")] });
    renderPage();
    await screen.findByRole("heading", { name: "All projects" });
    await waitFor(() =>
      expect(setAddTarget).toHaveBeenLastCalledWith(
        expect.objectContaining({ label: "Start a project" }),
      ),
    );
    expect(setAddTarget).not.toHaveBeenCalledWith(
      expect.objectContaining({ label: "Add a project" }),
    );
  });

  it("offers the intake in the empty list for everyone who may start", async () => {
    isWriter = false;
    getIntake.mockResolvedValue({ methods: [intakeMethod("validated")] });
    listProjects.mockResolvedValue({ items: [], total: 0 });
    renderPage("/projects?view=all");
    expect(
      await screen.findByRole("link", { name: "Propose a project" }),
    ).toHaveAttribute("href", "/projects/propose");
  });

  it("keeps the path without questions to admins, in the Actions menu", async () => {
    isAdmin = true;
    renderPage("/projects?view=all");
    await screen.findByRole("heading", { name: "All projects" });
    fireEvent.click(screen.getByRole("button", { name: /Actions/ }));
    expect(
      screen.getByRole("menuitem", { name: "Add without the questions" }),
    ).toBeInTheDocument();
  });

  it("gives writers who are not admins no Actions menu", async () => {
    renderPage("/projects?view=all");
    await screen.findByRole("heading", { name: "All projects" });
    expect(screen.queryByRole("button", { name: /Actions/ })).toBeNull();
  });

  it("offers readers to propose a project", async () => {
    isWriter = false;
    getIntake.mockResolvedValue({ methods: [intakeMethod("validated")] });
    renderPage();
    await screen.findByRole("heading", { name: "All projects" });
    await waitFor(() => expect(getIntake).toHaveBeenCalled());
    expect(setAddTarget).toHaveBeenLastCalledWith(
      expect.objectContaining({ label: "Propose a project" }),
    );
  });

  it("offers readers to start a project when every method they may start is direct", async () => {
    isWriter = false;
    getIntake.mockResolvedValue({
      methods: [
        intakeMethod("direct"),
        { ...intakeMethod("validated"), key: "w", can_start: false },
      ],
    });
    renderPage();
    await waitFor(() =>
      expect(setAddTarget).toHaveBeenLastCalledWith(
        expect.objectContaining({ label: "Start a project" }),
      ),
    );
  });

  it("offers readers nothing to add when they may start no project", async () => {
    isWriter = false;
    getIntake.mockResolvedValue({
      methods: [{ ...intakeMethod("direct"), can_start: false }],
    });
    renderPage();
    await waitFor(() => expect(setAddTarget).toHaveBeenLastCalledWith(null));
  });

  it("offers readers the form when no process is published, which then says so", async () => {
    isWriter = false;
    getIntake.mockResolvedValue({ methods: [] });
    renderPage();
    await screen.findByRole("heading", { name: "All projects" });
    await waitFor(() => expect(getIntake).toHaveBeenCalled());
    expect(setAddTarget).toHaveBeenLastCalledWith(
      expect.objectContaining({ label: "Propose a project" }),
    );
  });

  it("says the processes could not be loaded rather than that none is published", async () => {
    isAdmin = true;
    listMethods.mockRejectedValue(new Error("offline"));
    renderPage("/projects?view=all");
    await screen.findByRole("heading", { name: "All projects" });
    fireEvent.click(screen.getByRole("button", { name: /Actions/ }));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Add without the questions" }),
    );
    expect(
      await screen.findByText("The processes could not be loaded"),
    ).toBeInTheDocument();
    expect(screen.queryByText("No process is published yet")).toBeNull();
  });

  it("offers a writer the intake whatever the mode", async () => {
    getIntake.mockResolvedValue({ methods: [intakeMethod("validated")] });
    renderPage();
    await screen.findByRole("heading", { name: "All projects" });
    await waitFor(() => expect(getIntake).toHaveBeenCalled());
    expect(setAddTarget).toHaveBeenLastCalledWith(
      expect.objectContaining({ label: "Propose a project" }),
    );
  });

  it("lists the views as a vertical switch with badges", async () => {
    getMyWork.mockResolvedValue(
      myWork({
        actions: [action()],
        counts: {
          ...myWork().counts,
          decisions_waiting: 3,
          proposals_to_validate: 2,
        } as never,
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "My work" });
    const group = screen.getByRole("group", { name: "View" });
    const labels = Array.from(group.querySelectorAll("button")).map(
      (b) => b.querySelector("span")?.textContent,
    );
    expect(labels).toEqual([
      "My work",
      "Funnel board",
      "Overview",
      "All projects",
      "Decisions",
      "Proposals",
      "Radar check",
    ]);
    expect(
      screen.getByRole("button", { name: /Decisions/ }).textContent,
    ).toContain("3");
    expect(
      screen.getByRole("button", { name: /Proposals/ }).textContent,
    ).toContain("2");
    expect(screen.getByLabelText("3 waiting")).toBeInTheDocument();
  });

  it("leaves Proposals out of the views when every process starts directly", async () => {
    getIntake.mockResolvedValue({ methods: [intakeMethod("direct")] });
    renderPage("/projects?view=decisions");
    expect(await screen.findByText("Decisions view")).toBeInTheDocument();
    const group = screen.getByRole("group", { name: "View" });
    await waitFor(() => expect(getIntake).toHaveBeenCalled());
    expect(
      Array.from(group.querySelectorAll("button")).map(
        (b) => b.querySelector("span")?.textContent,
      ),
    ).not.toContain("Proposals");
  });

  it("opens My work on a saved draft and keeps Proposals out of the views", async () => {
    getIntake.mockResolvedValue({ methods: [intakeMethod("direct")] });
    getMyWork.mockResolvedValue(
      myWork({
        my_proposals: [proposal({ status: "draft", title: "Cable robot" })],
        counts: { ...myWork().counts, my_open_proposals: 1 },
      }),
    );
    renderPage();
    expect(
      await screen.findByRole("region", { name: "Drafts" }),
    ).toHaveTextContent("Cable robot");
    await waitFor(() => expect(getIntake).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Proposals" })).toBeNull();
  });

  it("opens the decisions and proposals views without the filter block", async () => {
    getIntake.mockResolvedValue({ methods: [intakeMethod("validated")] });
    renderPage("/projects?view=decisions");
    expect(await screen.findByText("Decisions view")).toBeInTheDocument();
    expect(screen.queryByLabelText("Search projects")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Proposals" }));
    expect(
      await screen.findByRole("heading", { name: "Proposals" }),
    ).toBeInTheDocument();
    expect(search()).toBe("?view=proposals");
    expect(screen.queryByLabelText("Search projects")).toBeNull();
  });

  it("shows the method picker only with several published methods", async () => {
    listMethods.mockResolvedValue([
      { key: "a", name: "Method A", published_version: { version: 1 } },
      { key: "b", name: "Method B", published_version: { version: 1 } },
      { key: "c", name: "Draft only", published_version: null },
    ]);
    renderPage("/projects?view=all");
    const picker = await screen.findByLabelText("Process");
    expect(picker.querySelectorAll("option")).toHaveLength(3);
  });
});
