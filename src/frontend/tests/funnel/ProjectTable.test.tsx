import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectTable } from "../../src/funnel/ProjectTable";
import { EMPTY_FILTERS } from "../../src/funnel/funnelFilters";
import { readPreference, writePreference } from "../../src/shared/prefsStore";
import { project } from "./FunnelPageFixtures";

const listProjects = vi.fn();
const exportProjectsCsv = vi.fn();

vi.mock("../../src/api/funnel", () => ({
  listProjects: (q: unknown) => listProjects(q),
  exportProjectsCsv: (q: unknown) => exportProjectsCsv(q),
}));

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function renderTable(
  filters = EMPTY_FILTERS,
  onSortChange = vi.fn(),
  extra: {
    startLabel?: string | null;
    onAddWithoutQuestions?: () => void;
  } = {},
) {
  render(
    <MemoryRouter>
      <ProjectTable filters={filters} onSortChange={onSortChange} {...extra} />
      <Where />
    </MemoryRouter>,
  );
  return onSortChange;
}

describe("ProjectTable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const mem: Record<string, string> = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => (k in mem ? mem[k] : null),
      setItem: (k: string, v: string) => {
        mem[k] = v;
      },
    });
    listProjects.mockResolvedValue({
      items: [
        project(),
        project({
          id: "p2",
          identifier: "INN-0002",
          title: "Edge sensors",
          is_stale: true,
          last_reviewed_at: null,
          track_key: "tech",
          track_label: "Technical",
          status: "on_hold",
        }),
      ],
      total: 2,
    });
  });

  it("renders the default columns with a stepper, chips, links and the count", async () => {
    renderTable();
    expect(
      await screen.findByRole("link", { name: "Grid digital twin" }),
    ).toHaveAttribute("href", "/projects/INN-0001");
    expect(screen.getByText("2 projects")).toBeInTheDocument();
    expect(
      screen
        .getAllByRole("columnheader")
        .map((h) => h.textContent?.replace(/[↑↓]/, "").trim()),
    ).toEqual([
      "ID",
      "Title",
      "Phase",
      "Status",
      "Next step",
      "Business owner",
      "Updated",
    ]);
    expect(
      screen.getAllByRole("img", { name: "Phase 2 of 5: Exploration" }),
    ).toHaveLength(2);
    expect(screen.getAllByText("On hold")).toHaveLength(1);
    expect(screen.getByText("This project is on hold.")).toBeInTheDocument();
    expect(screen.getAllByText("Alex Business")[0]).toBeInTheDocument();
    expect(screen.getAllByText("2 Nov 2026")[0]).toBeInTheDocument();
    expect(screen.getAllByText("INN-0001")[0]).toBeInTheDocument();
  });

  it("offers the next decision and priorities columns with an overdue chip", async () => {
    listProjects.mockResolvedValue({
      items: [
        project({
          next_decision_date: "2026-11-20",
          next_decision_overdue: true,
          strategic_priorities: [
            { id: "a", name: "Net zero" },
            { id: "b", name: "Resilience" },
          ],
        }),
        project({ id: "p2", identifier: "INN-0002" }),
      ],
      total: 2,
    });
    const onSortChange = renderTable();
    await screen.findByText("2 projects");
    expect(
      screen.queryByRole("columnheader", { name: /Next decision/ }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    fireEvent.click(screen.getByLabelText("Next decision"));
    fireEvent.click(screen.getByLabelText("Strategic priorities"));
    expect(screen.getByText("20 Nov 2026")).toBeInTheDocument();
    expect(screen.getByText("Overdue")).toBeInTheDocument();
    expect(screen.getByText("Net zero, Resilience")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Next decision/ }));
    expect(onSortChange).toHaveBeenCalledWith("next_decision_date");
  });

  it("opens a project from anywhere in its row", async () => {
    renderTable();
    const row = (await screen.findAllByText("Alex Business"))[0]!.closest(
      "tr",
    )!;
    fireEvent.click(row);
    expect(screen.getByTestId("where")).toHaveTextContent("/projects/INN-0001");
  });

  it("keeps the rest of the columns behind a picker and remembers the choice", async () => {
    renderTable();
    await screen.findByText("2 projects");
    expect(screen.queryByRole("columnheader", { name: "Track" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    expect(screen.getByLabelText("ID")).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Track"));
    fireEvent.click(screen.getByLabelText("Next step"));
    expect(
      screen.getByRole("columnheader", { name: "Track" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("columnheader", { name: "Next step" }),
    ).toBeNull();
    expect(readPreference<string[]>("funnel.table.columns", [])).toContain(
      "track",
    );
  });

  it("reads the chosen columns from storage", async () => {
    writePreference("funnel.table.columns", [
      "identifier",
      "title",
      "division",
    ]);
    renderTable();
    expect(
      await screen.findByRole("columnheader", { name: "Division" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Status" })).toBeNull();
  });

  it("queries the API with the filters", async () => {
    renderTable({
      ...EMPTY_FILTERS,
      status: ["active"],
      q: "grid",
      mine: true,
      sort: "title",
    });
    await waitFor(() => expect(listProjects).toHaveBeenCalled());
    expect(listProjects).toHaveBeenLastCalledWith({
      status: ["active"],
      q: "grid",
      mine: true,
      sort: "title",
    });
  });

  it("asks to sort ascending, then descending", async () => {
    const onSortChange = renderTable();
    await screen.findByText("2 projects");
    fireEvent.click(screen.getByRole("button", { name: /^Title/ }));
    expect(onSortChange).toHaveBeenLastCalledWith("title");
  });

  it("flips an active ascending sort to descending", async () => {
    const onSortChange = renderTable({ ...EMPTY_FILTERS, sort: "title" });
    await screen.findByText("2 projects");
    expect(screen.getByRole("columnheader", { name: /Title/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    fireEvent.click(screen.getByRole("button", { name: /^Title/ }));
    expect(onSortChange).toHaveBeenLastCalledWith("-title");
  });

  it("shows the empty state with the start button", async () => {
    listProjects.mockResolvedValue({ items: [], total: 0 });
    renderTable(EMPTY_FILTERS, vi.fn(), { startLabel: "Start a project" });
    expect(await screen.findByText("No projects yet.")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Start a project" }),
    ).toHaveAttribute("href", "/projects/propose");
  });

  it("says the filters match nothing, and offers no start without a label", async () => {
    listProjects.mockResolvedValue({ items: [], total: 0 });
    renderTable({ ...EMPTY_FILTERS, stale: true });
    expect(
      await screen.findByText("No projects match the current filters."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /project$/ })).toBeNull();
  });

  it("names the access right Project lead in the column picker", async () => {
    renderTable();
    await screen.findByText("2 projects");
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    expect(screen.getByLabelText("Project lead")).toBeInTheDocument();
    expect(screen.queryByLabelText("Owner")).toBeNull();
    fireEvent.click(screen.getByLabelText("Project lead"));
    expect(
      screen.getByRole("columnheader", { name: "Project lead" }),
    ).toBeInTheDocument();
  });

  it("shows the Actions menu only when the path without questions is given", async () => {
    const add = vi.fn();
    renderTable(EMPTY_FILTERS, vi.fn(), { onAddWithoutQuestions: add });
    await screen.findByText("2 projects");
    fireEvent.click(screen.getByRole("button", { name: /Actions/ }));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Add without the questions" }),
    );
    expect(add).toHaveBeenCalled();
  });

  it("has no Actions menu by default", async () => {
    renderTable();
    await screen.findByText("2 projects");
    expect(screen.queryByRole("button", { name: /Actions/ })).toBeNull();
  });

  it("shows an error banner", async () => {
    listProjects.mockRejectedValue(new Error("API error 500"));
    renderTable();
    expect(await screen.findByRole("alert")).toHaveTextContent("API error 500");
  });

  it("has one Export button that downloads the CSV with the filters", async () => {
    const createObjectURL = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    exportProjectsCsv.mockResolvedValue({
      blob: new Blob(["a"]),
      filename: "projects.csv",
    });
    renderTable({ ...EMPTY_FILTERS, stale: true });
    await screen.findByText("2 projects");
    expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(exportProjectsCsv).toHaveBeenCalledWith(
        expect.objectContaining({ stale: true }),
      ),
    );
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
  });
});
