import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectPrioritiesSection } from "../../src/funnel/ProjectPrioritiesSection";
import {
  editorPermissions,
  makeDetail,
  readerPermissions,
} from "./ProjectFixtures";

const api = vi.hoisted(() => ({
  listStrategicPriorities: vi.fn(),
  setProjectPriority: vi.fn(),
  removeProjectPriority: vi.fn(),
}));
vi.mock("../../src/api/funnel", () => api);

const linked = {
  id: "p1",
  key: "net-zero",
  name: "Net zero",
  contribution: "Cuts losses on the grid",
  archived: false,
};

function renderIt(over: Parameters<typeof makeDetail>[0] = {}) {
  const apply = vi.fn((p: Promise<unknown>) => p);
  render(
    <ProjectPrioritiesSection
      detail={makeDetail({ permissions: editorPermissions, ...over })}
      apply={apply as never}
    />,
  );
  return apply;
}

describe("ProjectPrioritiesSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.setProjectPriority.mockResolvedValue(makeDetail());
    api.removeProjectPriority.mockResolvedValue(makeDetail());
    api.listStrategicPriorities.mockResolvedValue({
      items: [
        { id: "p1", name: "Net zero", archived: false },
        { id: "p2", name: "Resilience", archived: false },
        { id: "p3", name: "Old goal", archived: true },
      ],
    });
  });

  it("shows readers nothing when nothing is linked", () => {
    renderIt({ permissions: readerPermissions });
    expect(screen.queryByText("Strategic priorities")).toBeNull();
    expect(screen.queryByText(/No strategic priority/)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("gives editors one add chip instead of a sentence when nothing is linked", async () => {
    renderIt();
    expect(screen.queryByText(/No strategic priority/)).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "+ Strategic priority" }),
    );
    expect(await screen.findByLabelText("Strategic priority")).toBeVisible();
  });

  it("lists linked priorities with their contribution", () => {
    renderIt({
      permissions: readerPermissions,
      strategic_priorities: [linked],
    });
    expect(screen.getByText("Net zero")).toBeInTheDocument();
    expect(screen.getByText("Cuts losses on the grid")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("adds a priority that is not yet linked, with a contribution", async () => {
    renderIt({ strategic_priorities: [linked] });
    fireEvent.click(
      screen.getByRole("button", { name: "+ Add strategic priority" }),
    );
    const select = await screen.findByLabelText("Strategic priority");
    const options = Array.from(select.querySelectorAll("option")).map(
      (o) => o.textContent,
    );
    expect(options).toEqual(["Choose a priority", "Resilience"]);
    const add = screen.getByRole("button", { name: "Add priority" });
    expect(add).toBeDisabled();
    fireEvent.change(select, { target: { value: "p2" } });
    fireEvent.change(screen.getByLabelText("How this project contributes"), {
      target: { value: "Keeps lights on" },
    });
    fireEvent.click(add);
    await waitFor(() =>
      expect(api.setProjectPriority).toHaveBeenCalledWith(
        "INN-0042",
        "p2",
        "Keeps lights on",
      ),
    );
  });

  it("edits the contribution line and removes a link", async () => {
    renderIt({ strategic_priorities: [linked] });
    fireEvent.click(
      screen.getByRole("button", { name: "Edit contribution to Net zero" }),
    );
    fireEvent.change(screen.getByLabelText("Contribution to Net zero"), {
      target: { value: "New line" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save contribution" }));
    await waitFor(() =>
      expect(api.setProjectPriority).toHaveBeenCalledWith(
        "INN-0042",
        "p1",
        "New line",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove Net zero" }));
    await waitFor(() =>
      expect(api.removeProjectPriority).toHaveBeenCalledWith("INN-0042", "p1"),
    );
  });
});
