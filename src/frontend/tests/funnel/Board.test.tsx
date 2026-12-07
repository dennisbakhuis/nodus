import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BoardCard } from "../../src/funnel/BoardCard";
import { Board } from "../../src/funnel/Board";
import { EMPTY_FILTERS } from "../../src/funnel/funnelFilters";
import type { MethodDefinition } from "../../src/funnel/methodTypes";
import { project } from "./FunnelPageFixtures";

const listProjects = vi.fn();
const getFunnelSummary = vi.fn();
const setExportTarget = vi.fn();
const listMethods = vi.fn();
const auth = { isAdmin: false };

vi.mock("../../src/api/funnel", () => ({
  listProjects: (q: unknown) => listProjects(q),
  getFunnelSummary: () => getFunnelSummary(),
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => auth,
}));
vi.mock("../../src/api/methods", () => ({
  listMethods: () => listMethods(),
}));
vi.mock("../../src/shared/ExportContext", () => ({
  useExportTarget: () => ({ target: null, setTarget: setExportTarget }),
}));

const definition = {
  phases: [
    { key: "ideation", label: "Ideation", group: "Discover" },
    { key: "exploration", label: "Exploration", group: "Discover" },
    { key: "pilot", label: "Pilot", group: "Prove" },
  ],
} as unknown as MethodDefinition;

function renderBoard(props: Partial<React.ComponentProps<typeof Board>> = {}) {
  render(
    <MemoryRouter>
      <Board
        filters={EMPTY_FILTERS}
        method="five-phase"
        definition={definition}
        isWriter
        needsMethod={false}
        {...props}
      />
    </MemoryRouter>,
  );
}

const items = [
  project({
    id: "1",
    identifier: "INN-1",
    title: "Alpha",
    phase_key: "ideation",
    phase_index: 0,
    my_level: "owner",
    can_record: true,
  }),
  project({
    id: "2",
    identifier: "INN-2",
    title: "Beta",
    phase_key: "ideation",
    phase_index: 0,
    status: "planned",
  }),
  project({
    id: "3",
    identifier: "INN-3",
    title: "Gamma",
    phase_key: "exploration",
    is_stale: true,
    track_label: "Technical",
  }),
  project({
    id: "4",
    identifier: "INN-4",
    title: "Delta",
    phase_key: "exploration",
    status: "on_hold",
    status_reason: "Waiting for budget",
  }),
  project({
    id: "5",
    identifier: "INN-5",
    title: "Epsilon",
    phase_key: "pilot",
    status: "stopped",
    status_reason: "No sponsor",
  }),
  project({
    id: "6",
    identifier: "INN-6",
    title: "Zeta",
    phase_key: "pilot",
    status: "completed",
  }),
];

describe("Board", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.isAdmin = false;
    listMethods.mockResolvedValue([]);
    listProjects.mockResolvedValue({ items, total: items.length });
    getFunnelSummary.mockResolvedValue({
      methods: [
        {
          method_key: "five-phase",
          method_name: "Five-phase funnel",
          item_word: "project",
          total: 6,
          stale: 1,
          by_status: {},
          phases: [
            {
              key: "ideation",
              label: "Ideation",
              group: "Discover",
              total: 2,
              by_status: {},
            },
            {
              key: "exploration",
              label: "Exploration",
              group: "Discover",
              total: 1,
              by_status: {},
            },
            {
              key: "pilot",
              label: "Pilot",
              group: "Prove",
              total: 0,
              by_status: {},
            },
          ],
        },
      ],
    });
  });

  it("shows phase columns in method order with active counts", async () => {
    renderBoard();
    await screen.findByText("Alpha");
    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings.map((h) => h.textContent)).toEqual([
      "1 · Ideation",
      "2 · Exploration",
      "3 · Pilot",
      "Completed (1)",
    ]);
    expect(headings[0]?.parentElement).toHaveTextContent("2");
    expect(headings[1]?.parentElement).toHaveTextContent("1");
    expect(screen.getAllByText("Discover")).toHaveLength(1);
    expect(screen.getByText("Prove")).toBeInTheDocument();
  });

  it("puts cards in their column with marks and the record link", async () => {
    renderBoard();
    await screen.findByText("Alpha");
    const ideation = screen.getByRole("group", { name: "Ideation" });
    expect(within(ideation).getByText("Alpha")).toBeInTheDocument();
    expect(within(ideation).getByText("Beta")).toBeInTheDocument();
    expect(within(ideation).queryByText("Gamma")).toBeNull();
    expect(
      within(ideation).getByRole("link", { name: "Alpha" }),
    ).toHaveAttribute("href", "/projects/INN-1");
    const record = within(ideation).getAllByText("Record result");
    expect(record).toHaveLength(1);
    expect(record[0]).toHaveAttribute("href", "/projects/INN-1#phase");
    const exploration = screen.getByRole("group", { name: "Exploration" });
    expect(within(exploration).getByText("Needs review")).toBeInTheDocument();
    expect(within(exploration).getByText("Technical")).toBeInTheDocument();
  });

  it("collapses on-hold and stopped projects into strips", async () => {
    renderBoard();
    await screen.findByText("Alpha");
    const exploration = screen.getByRole("group", { name: "Exploration" });
    expect(within(exploration).queryByText("Delta")).toBeNull();
    fireEvent.click(
      within(exploration).getByRole("button", { name: "On hold (1)" }),
    );
    expect(within(exploration).getByText("Delta")).toBeInTheDocument();
    expect(
      within(exploration).getByText("Waiting for budget"),
    ).toBeInTheDocument();
    const pilot = screen.getByRole("group", { name: "Pilot" });
    fireEvent.click(
      within(pilot).getByRole("button", { name: "Stopped here (1)" }),
    );
    expect(within(pilot).getByText("No sponsor")).toBeInTheDocument();
  });

  it("keeps completed projects in a collapsed final column", async () => {
    renderBoard();
    await screen.findByText("Alpha");
    const completed = screen.getByRole("group", { name: "Completed" });
    expect(within(completed).queryByText("Zeta")).toBeNull();
    fireEvent.click(within(completed).getByRole("button"));
    expect(within(completed).getByText("Zeta")).toBeInTheDocument();
  });

  it("applies the filters to the list request and pages through it", async () => {
    renderBoard({ filters: { ...EMPTY_FILTERS, stale: true, q: "alpha" } });
    await screen.findByText("Alpha");
    expect(listProjects).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "five-phase",
        stale: true,
        q: "alpha",
        limit: 200,
        offset: 0,
      }),
    );
  });

  it("notes when the cap is reached", async () => {
    const page = (offset: number, n: number) =>
      Array.from({ length: n }, (_, i) =>
        project({
          id: `x${offset + i}`,
          identifier: `INN-${offset + i}`,
          title: `T${offset + i}`,
        }),
      );
    listProjects
      .mockResolvedValueOnce({ items: page(0, 200), total: 800 })
      .mockResolvedValueOnce({ items: page(200, 200), total: 800 })
      .mockResolvedValueOnce({ items: page(400, 100), total: 800 });
    renderBoard();
    await screen.findByRole("note");
    expect(listProjects).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("note")).toHaveTextContent("first 500 of 800");
  });

  it("shows the empty state with the writer hint", async () => {
    listProjects.mockResolvedValue({ items: [], total: 0 });
    renderBoard();
    await screen.findByText("No projects yet");
    expect(screen.getByText(/to add the first project/)).toBeInTheDocument();
  });

  it("hides the writer hint for readers", async () => {
    listProjects.mockResolvedValue({ items: [], total: 0 });
    renderBoard({ isWriter: false });
    await screen.findByText("No projects yet");
    expect(screen.queryByText(/to add the first project/)).toBeNull();
  });

  it("tells readers that projects run on an earlier version", async () => {
    listMethods.mockResolvedValue([
      {
        key: "five-phase",
        published_version: { version: 3 },
        projects_by_version: [
          { version: 3, count: 5, running: 5 },
          { version: 2, count: 4, running: 2 },
          { version: 1, count: 2, running: 1 },
        ],
      },
    ]);
    renderBoard();
    expect(
      await screen.findByText(
        /3 projects still run on an earlier version of this process\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Process page/ })).toBeNull();
  });

  it("links admins to the Process page from the strip", async () => {
    auth.isAdmin = true;
    listMethods.mockResolvedValue([
      {
        key: "five-phase",
        published_version: { version: 2 },
        projects_by_version: [{ version: 1, count: 1, running: 1 }],
      },
    ]);
    renderBoard();
    expect(await screen.findByText(/1 project still runs/)).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Open the Process page" })
        .getAttribute("href"),
    ).toBe("/manage/process");
  });

  it("shows no strip when everything runs on the published version", async () => {
    listMethods.mockResolvedValue([
      {
        key: "five-phase",
        published_version: { version: 2 },
        projects_by_version: [
          { version: 2, count: 3, running: 3 },
          { version: 1, count: 2, running: 0 },
        ],
      },
    ]);
    renderBoard();
    await screen.findByText("Alpha");
    expect(screen.queryByText(/still run/)).toBeNull();
  });

  it("shows an error", async () => {
    listProjects.mockRejectedValue(new Error("boom"));
    renderBoard();
    await waitFor(() => expect(screen.getByText("boom")).toBeInTheDocument());
  });

  it("renders the funnel summary", async () => {
    renderBoard();
    const summary = await screen.findByRole("list", { name: "Funnel summary" });
    expect(within(summary).getAllByRole("listitem")).toHaveLength(3);
  });
});

describe("BoardCard marks", () => {
  it("shows path chips and a waiting-for-decision mark", () => {
    render(
      <MemoryRouter>
        <BoardCard
          item={project({
            paths: { way: "buy_it" },
            open_attempt: {
              id: "a1",
              checkpoint_key: "board",
              checkpoint_label: "Board decision",
              submitted_at: "2026-12-01T09:00:00Z",
            },
          })}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Buy it")).toBeInTheDocument();
    expect(
      screen.getByText("Waiting for decision: Board decision"),
    ).toBeInTheDocument();
  });

  it("shows Record result only when the server says the caller can record", () => {
    const { rerender } = render(
      <MemoryRouter>
        <BoardCard item={project({ my_level: "owner", can_record: false })} />
      </MemoryRouter>,
    );
    expect(screen.queryByText("Record result")).toBeNull();
    rerender(
      <MemoryRouter>
        <BoardCard item={project({ can_record: true })} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Record result")).toBeInTheDocument();
  });
});
