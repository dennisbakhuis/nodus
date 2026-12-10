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
import type { FunnelSummaryMethod } from "../../src/funnel/projectTypes";
import { project } from "./FunnelPageFixtures";

const listProjects = vi.fn();
const listMethods = vi.fn();
const auth = { isAdmin: false };

vi.mock("../../src/api/funnel", () => ({
  listProjects: (q: unknown) => listProjects(q),
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => auth,
}));
const getIntake = vi.fn();
vi.mock("../../src/api/proposals", () => ({
  getIntake: () => getIntake(),
}));
vi.mock("../../src/api/methods", () => ({
  listMethods: () => listMethods(),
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
        summary={summary}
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

const none = { planned: 0, active: 0, on_hold: 0, stopped: 0, completed: 0 };

const summary: FunnelSummaryMethod[] = [
  {
    method_key: "five-phase",
    method_name: "Five-phase funnel",
    item_word: "project",
    total: 6,
    stale: 1,
    by_status: { planned: 0, active: 4, on_hold: 1, stopped: 1, completed: 1 },
    phases: [
      {
        key: "ideation",
        label: "Ideation",
        group: "Discover",
        total: 2,
        by_status: none,
      },
      {
        key: "exploration",
        label: "Exploration",
        group: "Discover",
        total: 1,
        by_status: none,
      },
      {
        key: "pilot",
        label: "Pilot",
        group: "Prove",
        total: 0,
        by_status: none,
      },
    ],
  },
];

describe("Board", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.isAdmin = false;
    listMethods.mockResolvedValue([]);
    getIntake.mockResolvedValue({ methods: [] });
    listProjects.mockResolvedValue({ items, total: items.length });
  });

  it("shows phase columns in method order with counts in the headers", async () => {
    renderBoard();
    await screen.findByText("Alpha");
    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings.map((h) => h.textContent)).toEqual([
      "1. Ideation",
      "2. Exploration",
      "3. Pilot",
    ]);
    expect(headings[0]?.parentElement).toHaveTextContent("2");
    expect(headings[1]?.parentElement).toHaveTextContent("1");
    expect(screen.getAllByText("Discover")).toHaveLength(1);
    expect(screen.getByText("Prove")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Funnel board" }),
    ).toBeInTheDocument();
  });

  it("puts cards in their column with marks and the record link", async () => {
    renderBoard();
    await screen.findByText("Alpha");
    const ideation = screen.getByRole("region", { name: "Ideation" });
    expect(within(ideation).getByText("Alpha")).toBeInTheDocument();
    expect(within(ideation).getByText("Beta")).toBeInTheDocument();
    expect(within(ideation).queryByText("Gamma")).toBeNull();
    expect(
      within(ideation).getByRole("link", { name: "Alpha" }),
    ).toHaveAttribute("href", "/projects/INN-1");
    const record = within(ideation).getAllByText("Record: Exploration gate");
    expect(record).toHaveLength(1);
    expect(record[0]).toHaveAttribute("href", "/projects/INN-1#phase");
    const exploration = screen.getByRole("region", { name: "Exploration" });
    expect(
      within(exploration).getByText("Not checked recently"),
    ).toBeInTheDocument();
    expect(within(exploration).getByText("Technical")).toBeInTheDocument();
  });

  it("collapses on-hold projects into a strip", async () => {
    renderBoard();
    await screen.findByText("Alpha");
    const exploration = screen.getByRole("region", { name: "Exploration" });
    expect(within(exploration).queryByText("Delta")).toBeNull();
    fireEvent.click(
      within(exploration).getByRole("button", { name: "On hold (1)" }),
    );
    expect(within(exploration).getByText("Delta")).toBeInTheDocument();
    expect(
      within(exploration).getByText("Waiting for budget"),
    ).toBeInTheDocument();
  });

  it("keeps stopped and completed projects in one collapsed lane", async () => {
    renderBoard();
    await screen.findByText("Alpha");
    expect(screen.queryByText("Zeta")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Stopped / Completed (2)" }),
    );
    expect(screen.getByText("Zeta")).toBeInTheDocument();
    expect(screen.getByText("No sponsor")).toBeInTheDocument();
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

  it("shows the empty state", async () => {
    listProjects.mockResolvedValue({ items: [], total: 0 });
    getIntake.mockResolvedValue({ methods: [] });
    renderBoard();
    expect(await screen.findByText("No projects yet")).toBeInTheDocument();
  });

  it("offers the start link in the empty state", async () => {
    listProjects.mockResolvedValue({ items: [], total: 0 });
    getIntake.mockResolvedValue({
      methods: [
        {
          key: "five-phase",
          label: "Five phase",
          mode: "direct",
          can_start: true,
        },
      ],
    });
    renderBoard();
    const link = await screen.findByRole("link", { name: "Start a project" });
    expect(link).toHaveAttribute("href", "/projects/propose");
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

  it("draws the funnel with a stopped tail", async () => {
    renderBoard();
    const graphic = await screen.findByRole("list", {
      name: "Projects per phase",
    });
    const rows = within(graphic).getAllByRole("listitem");
    expect(rows).toHaveLength(5);
    expect(rows[3]).toHaveTextContent("Stopped");
    expect(rows[3]).toHaveTextContent("1");
  });

  it("downloads the CSV from the view header", async () => {
    const createObjectURL = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    renderBoard();
    await screen.findByText("Alpha");
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(createObjectURL).toHaveBeenCalled();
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
              rule: "authority_decides",
              working_days_left: null,
            },
          })}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Buy it")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Waiting for the decision-maker to decide on Board decision.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Record: Exploration gate")).toBeNull();
  });

  it("shows the record link only when the server says the caller can record", () => {
    const { rerender } = render(
      <MemoryRouter>
        <BoardCard item={project({ my_level: "owner", can_record: false })} />
      </MemoryRouter>,
    );
    expect(screen.queryByText("Record: Exploration gate")).toBeNull();
    rerender(
      <MemoryRouter>
        <BoardCard item={project({ can_record: true })} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Record: Exploration gate")).toBeInTheDocument();
  });

  it("shows one muted decision line only when a date is set", () => {
    const { rerender } = render(
      <MemoryRouter>
        <BoardCard item={project()} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/Decision expected/)).toBeNull();
    rerender(
      <MemoryRouter>
        <BoardCard item={project({ next_decision_date: "2026-12-20" })} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Decision expected 20 Dec 2026")).toBeVisible();
  });

  it("names the checkpoint on the button and in the status line", () => {
    const base = project();
    render(
      <MemoryRouter>
        <BoardCard
          item={project({
            can_record: true,
            next_step: {
              ...base.next_step,
              checkpoint: {
                key: "poc",
                label: "PoC self-check",
                rule: "team_records",
                deciders: [],
                has_assessment: false,
              },
            },
          })}
        />
      </MemoryRouter>,
    );
    expect(
      screen.getByText(
        "The project team records the result of PoC self-check.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Record: PoC self-check for INN-0001" }),
    ).toBeInTheDocument();
  });

  it("says when a project is on hold", () => {
    render(
      <MemoryRouter>
        <BoardCard item={project({ status: "on_hold" })} />
      </MemoryRouter>,
    );
    expect(screen.getByText("This project is on hold.")).toBeInTheDocument();
  });
});
