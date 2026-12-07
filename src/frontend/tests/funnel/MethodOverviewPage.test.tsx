import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MethodOverviewPage from "../../src/funnel/MethodOverviewPage";
import { MethodViewer } from "../../src/funnel/MethodViewer";
import { ProcessMapDialog } from "../../src/funnel/ProcessMapDialog";
import { FunnelSidebar } from "../../src/funnel/FunnelSidebar";
import { EMPTY_FILTERS } from "../../src/funnel/funnelFilters";
import type { MethodDefinition } from "../../src/funnel/methodTypes";
import bundled from "../fixtures/five-phase-funnel.nodus-method.json";

const definition = bundled as unknown as MethodDefinition;

const auth = vi.hoisted(() => ({ isAdmin: false, isWriter: false }));
const api = vi.hoisted(() => ({
  listMethods: vi.fn(),
  getPublishedVersion: vi.fn(),
}));

vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => auth,
}));
vi.mock("../../src/api/methods", () => ({
  listMethods: api.listMethods,
  getPublishedVersion: api.getPublishedVersion,
}));

function summary(key: string, name: string) {
  return {
    key,
    name,
    published_version: { version: 3 },
    draft_version: null,
  };
}

function version(
  key: string,
  name: string,
  def: MethodDefinition = definition,
) {
  return {
    id: `${key}-v3`,
    version: 3,
    status: "published",
    label: null,
    change_summary: null,
    created_at: "2026-12-01T09:00:00Z",
    created_by_name: null,
    published_at: "2026-12-03T09:00:00Z",
    published_by_name: null,
    method_key: key,
    method_name: name,
    definition: def,
    issues: [],
  };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.search}</output>;
}

function renderPage(url = "/projects/method") {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="/projects/method"
          element={
            <>
              <MethodOverviewPage />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth.isAdmin = false;
  api.listMethods.mockReset();
  api.getPublishedVersion.mockReset();
  api.listMethods.mockResolvedValue([
    summary("five-phase-funnel", "Five-phase innovation funnel"),
  ]);
  api.getPublishedVersion.mockImplementation(async (key: string) =>
    version(key, "Five-phase innovation funnel"),
  );
});

describe("MethodOverviewPage", () => {
  it("shows a loading state first", () => {
    api.listMethods.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText("Loading the process…")).toBeInTheDocument();
  });

  it("explains the whole process from the published definition", async () => {
    renderPage();
    expect(
      await screen.findByRole("heading", {
        level: 3,
        name: "Ideation",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "How the process works" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Five-phase innovation funnel"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/This process takes an idea from a first description/),
    ).toBeInTheDocument();

    const journey = screen.getByRole("list", {
      name: "The journey at a glance",
    });
    const stops = within(journey).getAllByRole("listitem");
    expect(stops).toHaveLength(5);
    expect(within(stops[0]!).getByRole("link")).toHaveAttribute(
      "href",
      "#phase-ideation",
    );
    expect(stops[0]).toHaveTextContent("Business owner");
    expect(stops[1]).toHaveTextContent("Decision board");

    const ideation = document.getElementById("phase-ideation")!;
    expect(ideation).toHaveTextContent("Phase 1 of 5");
    expect(
      within(ideation).getByRole("heading", { level: 4, name: "What you do" }),
    ).toBeInTheDocument();
    expect(within(ideation).getByText("Problem statement")).toBeInTheDocument();
    expect(
      within(ideation).getAllByText("About this step").length,
    ).toBeGreaterThan(0);
    expect(
      within(ideation).getByRole("heading", {
        level: 5,
        name: "Ideation decision",
      }),
    ).toBeInTheDocument();
    expect(
      within(ideation).getByText(
        "Your team submits this checkpoint and the business owner decides.",
      ),
    ).toBeInTheDocument();
    const outcomes = within(ideation).getByRole("list", {
      name: "Possible outcomes",
    });
    expect(outcomes).toHaveTextContent("Go to Exploration");
    expect(outcomes).toHaveTextContent("Moves to Exploration");

    const exploration = document.getElementById("phase-exploration")!;
    expect(exploration).toHaveTextContent(
      "Architecture and security self-assessment",
    );
    expect(exploration).toHaveTextContent("6 questions.");
    expect(exploration).toHaveTextContent("Objection window5 working days");
    expect(exploration).toHaveTextContent("Time-boxed to a few weeks");

    const demonstration = document.getElementById("phase-demonstration")!;
    expect(within(demonstration).getByText("Route: Build")).toBeInTheDocument();
  });

  it("covers who decides, endings, routes and the version", async () => {
    renderPage();
    await screen.findByRole("heading", { level: 2, name: "Who decides what" });
    expect(
      screen.getByRole("table", { name: "Who decides in each phase" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Roles in a project" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Operates the result once it is in use."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "How a project can end" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Stopping early is a normal result/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Routes" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/The route is chosen at Exploration decision\./),
    ).toBeInTheDocument();
    expect(
      screen.getByText("This page describes version 3, published 3 Dec 2026."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Edit this process" }),
    ).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Process" })).toBeNull();
    const toc = screen.getByRole("navigation", { name: "On this page" });
    expect(
      within(toc).getByRole("link", { name: "3. Demonstration" }),
    ).toHaveAttribute("href", "#phase-demonstration");
  });

  it("never shows notes for editors or keys", async () => {
    const withNotes = structuredClone(definition);
    withNotes.meta.editor_note = "Secret meta note";
    withNotes.phases[0]!.editor_note = "Secret phase note";
    withNotes.phases[0]!.steps![0]!.editor_note = "Secret step note";
    withNotes.phases[0]!.checkpoints![0]!.editor_note =
      "Secret checkpoint note";
    withNotes.questionnaires![0]!.editor_note = "Secret questionnaire note";
    api.getPublishedVersion.mockResolvedValue(
      version("five-phase-funnel", "Five-phase innovation funnel", withNotes),
    );
    renderPage();
    await screen.findByRole("heading", { level: 3, name: "Ideation" });
    for (const details of document.querySelectorAll("details")) {
      details.open = true;
    }
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/Secret/);
    for (const key of [
      "way_forward",
      "decision-board",
      "architecture-security",
      "five-phase-funnel",
      "lean-business-case-document",
    ]) {
      expect(text).not.toContain(key);
    }
  });

  it("generates an introduction when the method has no overview", async () => {
    const plain = structuredClone(definition);
    plain.meta.overview = null;
    api.getPublishedVersion.mockResolvedValue(
      version("five-phase-funnel", "Five-phase innovation funnel", plain),
    );
    renderPage();
    expect(
      await screen.findByText(
        /This process has five phases: Ideation, Exploration, Demonstration, Evaluation and Implementation\./,
      ),
    ).toBeInTheDocument();
  });

  it("links admins to the editor", async () => {
    auth.isAdmin = true;
    renderPage();
    expect(
      await screen.findByRole("link", { name: "Edit this process" }),
    ).toHaveAttribute("href", "/manage/process/five-phase-funnel/edit");
  });

  it("offers a picker only when several processes are published", async () => {
    api.listMethods.mockResolvedValue([
      summary("five-phase-funnel", "Five-phase innovation funnel"),
      summary("second", "Second process"),
    ]);
    api.getPublishedVersion.mockImplementation(async (key: string) =>
      version(
        key,
        key === "second" ? "Second process" : "Five-phase innovation funnel",
      ),
    );
    renderPage("/projects/method?process=second");
    const picker = await screen.findByRole("combobox", { name: "Process" });
    expect(picker).toHaveValue("second");
    await waitFor(() =>
      expect(api.getPublishedVersion).toHaveBeenCalledWith("second"),
    );
    expect(
      await screen.findByText("Second process", { selector: "p" }),
    ).toBeInTheDocument();
    fireEvent.change(picker, { target: { value: "five-phase-funnel" } });
    expect(screen.getByTestId("where")).toHaveTextContent(
      "?process=five-phase-funnel",
    );
    await waitFor(() =>
      expect(api.getPublishedVersion).toHaveBeenLastCalledWith(
        "five-phase-funnel",
      ),
    );
  });

  it("explains when nothing is published, with a link for admins", async () => {
    api.listMethods.mockResolvedValue([
      { ...summary("draft-only", "Draft"), published_version: null },
    ]);
    renderPage();
    expect(
      await screen.findByText(/No process has been published yet/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("An administrator can publish one."),
    ).toBeInTheDocument();
    expect(api.getPublishedVersion).not.toHaveBeenCalled();
  });

  it("links admins to Manage when nothing is published", async () => {
    auth.isAdmin = true;
    api.listMethods.mockResolvedValue([]);
    renderPage();
    expect(
      await screen.findByRole("link", { name: "Publish a process in Manage" }),
    ).toHaveAttribute("href", "/manage/process");
  });

  it("shows an error when the process cannot be loaded", async () => {
    api.getPublishedVersion.mockRejectedValue(new Error("boom"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The process could not be loaded.",
    );
  });

  it("reveals the detailed diagram on request", async () => {
    renderPage();
    const toggle = await screen.findByRole("button", {
      name: "Show the detailed diagram",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("button", { name: "Phase 1: Ideation" }),
    ).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("button", { name: "Phase 1: Ideation" }),
    ).toBeInTheDocument();
  });

  it("opens every disclosure for printing and closes them after", async () => {
    renderPage();
    await screen.findByRole("heading", { level: 3, name: "Ideation" });
    const details = [...document.querySelectorAll("details")];
    expect(details.length).toBeGreaterThan(0);
    expect(details.every((d) => !d.open)).toBe(true);
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    expect(details.every((d) => d.open)).toBe(true);
    act(() => {
      window.dispatchEvent(new Event("afterprint"));
    });
    expect(details.every((d) => !d.open)).toBe(true);
  });
});

describe("track preselection", () => {
  const withTracks: MethodDefinition = {
    ...definition,
    tracks: [
      { key: "light", label: "Light" },
      { key: "full", label: "Full" },
    ],
  };

  it("preselects a track in the diagram", () => {
    render(<MethodViewer definition={withTracks} track="full" />);
    expect(screen.getByRole("combobox", { name: "Track" })).toHaveValue("full");
  });

  it("ignores an unknown track", () => {
    render(<MethodViewer definition={withTracks} track="gone" />);
    expect(screen.getByRole("combobox", { name: "Track" })).toHaveValue("");
  });

  it("passes the project's track from the process map", () => {
    render(
      <MemoryRouter>
        <ProcessMapDialog
          open
          onClose={vi.fn()}
          definition={withTracks}
          trackLabel="Light"
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("combobox", { name: "Track" })).toHaveValue(
      "light",
    );
  });
});

describe("FunnelSidebar", () => {
  it("links to the page that explains the process", () => {
    render(
      <MemoryRouter>
        <FunnelSidebar
          filters={EMPTY_FILTERS}
          view="my-work"
          methods={[]}
          definition={null}
          onViewChange={vi.fn()}
          onChange={vi.fn()}
          onReset={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole("link", { name: "How the process works" }),
    ).toHaveAttribute("href", "/projects/method");
  });
});
