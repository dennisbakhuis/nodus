import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StrategicPrioritiesPage } from "../../src/manage/StrategicPrioritiesPage";
import { ConfirmProvider } from "../../src/shared/ConfirmDialog";
import { ApiError } from "../../src/api/client";
import type { StrategicPriority } from "../../src/funnel/projectTypes";

const api = vi.hoisted(() => ({
  listStrategicPriorities: vi.fn(),
  createStrategicPriority: vi.fn(),
  updateStrategicPriority: vi.fn(),
  deleteStrategicPriority: vi.fn(),
}));
vi.mock("../../src/api/funnel", () => api);

function priority(over: Partial<StrategicPriority> = {}): StrategicPriority {
  return {
    id: "a",
    key: "net-zero",
    name: "Net zero",
    description: "Cut emissions",
    sort_order: 0,
    archived: false,
    project_count: 0,
    ...over,
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <ConfirmProvider>
        <StrategicPrioritiesPage />
      </ConfirmProvider>
    </MemoryRouter>,
  );
}

describe("StrategicPrioritiesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listStrategicPriorities.mockResolvedValue({
      items: [
        priority(),
        priority({
          id: "b",
          name: "Resilience",
          description: "",
          project_count: 2,
          archived: true,
        }),
      ],
    });
    api.updateStrategicPriority.mockResolvedValue(priority());
  });

  it("lists priorities with counts and offers delete only when unused", async () => {
    renderPage();
    const first = (await screen.findByText("Net zero")).closest("tr")!;
    expect(within(first).getByText("Cut emissions")).toBeTruthy();
    expect(
      within(first).getByRole("button", { name: "Delete Net zero" }),
    ).toBeTruthy();
    const second = screen.getByText("Resilience").closest("tr")!;
    expect(within(second).getByText("2 projects linked")).toBeTruthy();
    expect(within(second).queryByRole("button", { name: /Delete/ })).toBeNull();
    expect(
      within(second).getByRole("button", { name: "Restore Resilience" }),
    ).toBeTruthy();
    expect(api.listStrategicPriorities).toHaveBeenCalledWith(true);
  });

  it("creates a priority", async () => {
    api.createStrategicPriority.mockResolvedValue(priority({ id: "c" }));
    renderPage();
    await screen.findByText("Net zero");
    fireEvent.click(screen.getByRole("button", { name: "New priority" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Name/), {
      target: { value: "Digital" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add priority" }),
    );
    await waitFor(() =>
      expect(api.createStrategicPriority).toHaveBeenCalledWith({
        name: "Digital",
        description: "",
      }),
    );
  });

  it("archives and moves down by rewriting the order", async () => {
    renderPage();
    await screen.findByText("Net zero");
    fireEvent.click(screen.getByRole("button", { name: "Archive Net zero" }));
    await waitFor(() =>
      expect(api.updateStrategicPriority).toHaveBeenCalledWith("a", {
        archived: true,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Move Net zero down" }));
    await waitFor(() =>
      expect(api.updateStrategicPriority).toHaveBeenCalledWith("b", {
        sort_order: 0,
      }),
    );
    expect(api.updateStrategicPriority).toHaveBeenCalledWith("a", {
      sort_order: 1,
    });
  });

  it("shows the server message when a delete is refused", async () => {
    api.deleteStrategicPriority.mockRejectedValue(
      new ApiError(409, "conflict", { detail: "Projects are linked" }),
    );
    renderPage();
    await screen.findByText("Net zero");
    fireEvent.click(screen.getByRole("button", { name: "Delete Net zero" }));
    const confirmDialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: /Delete/ }),
    );
    expect(await screen.findByText("Projects are linked")).toBeTruthy();
  });
});
