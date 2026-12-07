import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectTable } from "../../src/funnel/ProjectTable";
import { EMPTY_FILTERS } from "../../src/funnel/funnelFilters";
import { project } from "./FunnelPageFixtures";

const listProjects = vi.fn();
const exportProjectsCsv = vi.fn();
const setExportTarget = vi.fn();

vi.mock("../../src/api/funnel", () => ({
  listProjects: (q: unknown) => listProjects(q),
  exportProjectsCsv: (q: unknown) => exportProjectsCsv(q),
}));
vi.mock("../../src/shared/ExportContext", () => ({
  useExportTarget: () => ({ target: null, setTarget: setExportTarget }),
}));

function renderTable(filters = EMPTY_FILTERS, onSortChange = vi.fn()) {
  render(
    <MemoryRouter>
      <ProjectTable filters={filters} onSortChange={onSortChange} />
    </MemoryRouter>,
  );
  return onSortChange;
}

describe("ProjectTable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it("renders rows, chips, links and the count", async () => {
    renderTable();
    expect(
      await screen.findByRole("link", { name: "Grid digital twin" }),
    ).toHaveAttribute("href", "/projects/INN-0001");
    expect(screen.getByText("2 projects")).toBeInTheDocument();
    expect(screen.getAllByText("2 · Exploration")).toHaveLength(2);
    expect(screen.getByText("On hold")).toBeInTheDocument();
    expect(screen.getByText("Needs review")).toBeInTheDocument();
    expect(screen.getByText("Technical")).toBeInTheDocument();
    expect(screen.getAllByText("Olive Owner")[0]).toBeInTheDocument();
    expect(screen.getByText("2026-11-01")).toBeInTheDocument();
  });

  it("hides the track column when no project has a track", async () => {
    listProjects.mockResolvedValue({ items: [project()], total: 1 });
    renderTable();
    await screen.findByText("1 project");
    expect(screen.queryByRole("columnheader", { name: "Track" })).toBeNull();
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

  it("shows the empty state", async () => {
    listProjects.mockResolvedValue({ items: [], total: 0 });
    renderTable();
    expect(
      await screen.findByText("No projects match the current filters."),
    ).toBeInTheDocument();
  });

  it("shows an error banner", async () => {
    listProjects.mockRejectedValue(new Error("API error 500"));
    renderTable();
    expect(await screen.findByRole("alert")).toHaveTextContent("API error 500");
  });

  it("registers the rows for export and downloads the CSV with the filters", async () => {
    const createObjectURL = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    exportProjectsCsv.mockResolvedValue({
      blob: new Blob(["a"]),
      filename: "projects.csv",
    });
    renderTable({ ...EMPTY_FILTERS, stale: true });
    await screen.findByText("2 projects");
    expect(setExportTarget).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "projects" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    await waitFor(() =>
      expect(exportProjectsCsv).toHaveBeenCalledWith(
        expect.objectContaining({ stale: true }),
      ),
    );
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
  });
});
