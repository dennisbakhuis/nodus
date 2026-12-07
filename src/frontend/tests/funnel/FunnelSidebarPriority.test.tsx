import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FunnelSidebar } from "../../src/funnel/FunnelSidebar";
import { EMPTY_FILTERS, type FunnelView } from "../../src/funnel/funnelFilters";

const listStrategicPriorities = vi.fn();

vi.mock("../../src/api/funnel", () => ({
  listStrategicPriorities: () => listStrategicPriorities(),
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isWriter: false, isAdmin: false }),
}));

function renderSidebar(view: FunnelView, onChange = vi.fn()) {
  render(
    <MemoryRouter>
      <FunnelSidebar
        filters={EMPTY_FILTERS}
        view={view}
        methods={[]}
        definition={null}
        onViewChange={vi.fn()}
        onChange={onChange}
        onReset={vi.fn()}
      />
    </MemoryRouter>,
  );
  return onChange;
}

describe("FunnelSidebar strategic priority filter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listStrategicPriorities.mockResolvedValue({
      items: [{ id: "p1", name: "Net zero", archived: false }],
    });
  });

  it("lists the priorities plus a no-priority option on project views", async () => {
    const onChange = renderSidebar("all");
    fireEvent.click(await screen.findByLabelText("No priority"));
    expect(onChange).toHaveBeenCalledWith({ priority: ["none"] });
    fireEvent.click(screen.getByLabelText("Net zero"));
    expect(onChange).toHaveBeenCalledWith({ priority: ["p1"] });
  });

  it("offers the overview view and leaves the filters out there", () => {
    renderSidebar("overview");
    expect(screen.getByRole("button", { name: "Overview" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByLabelText("Search projects")).toBeNull();
    expect(listStrategicPriorities).not.toHaveBeenCalled();
  });
});
