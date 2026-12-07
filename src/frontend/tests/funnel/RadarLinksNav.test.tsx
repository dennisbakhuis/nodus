import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FunnelPage } from "../../src/funnel/FunnelPage";
import { myWork } from "./FunnelPageFixtures";

let isWriter = true;

vi.mock("../../src/api/funnel", () => ({
  listProjects: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  getMyWork: () => Promise.resolve(myWork()),
  getFunnelSummary: () => Promise.resolve({ methods: [] }),
  exportProjectsCsv: vi.fn(),
  createProject: vi.fn(),
  searchPersonOptions: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../src/api/methods", () => ({
  listMethods: () => Promise.resolve([]),
  getPublishedVersion: vi.fn(),
}));
vi.mock("../../src/funnel/RadarLinksView", () => ({
  RadarLinksView: () => <div>Radar links view</div>,
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isWriter, isAdmin: false }),
}));
vi.mock("../../src/shared/RadarCycleContext", () => ({
  useRadarCycle: () => ({ setFullBleed: vi.fn() }),
}));
vi.mock("../../src/shared/ExportContext", () => ({
  useExportTarget: () => ({ target: null, setTarget: vi.fn() }),
}));
vi.mock("../../src/shared/AddActionContext", () => ({
  useAddAction: () => ({ target: null, setTarget: vi.fn() }),
}));

function renderPage(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <FunnelPage />
    </MemoryRouter>,
  );
}

describe("Radar links view in the funnel", () => {
  beforeEach(() => {
    isWriter = true;
  });

  it("is the last view for writers and opens from the URL", async () => {
    renderPage("/projects?view=radar");
    expect(await screen.findByText("Radar links view")).toBeInTheDocument();
    const views = screen.getByRole("group", { name: "View" });
    const labels = Array.from(views.querySelectorAll("button")).map(
      (b) => b.textContent,
    );
    expect(labels[labels.length - 1]).toBe("Radar check");
    expect(labels).toHaveLength(7);
  });

  it("is not offered to readers and a direct link falls back to the table", async () => {
    isWriter = false;
    renderPage("/projects?view=radar");
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "View" })).toBeInTheDocument(),
    );
    expect(screen.queryByText("Radar links view")).toBeNull();
    expect(screen.queryByRole("button", { name: "Radar check" })).toBeNull();
  });
});
