import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextDecisionDate } from "../../src/funnel/NextDecisionDate";
import {
  editorPermissions,
  makeDetail,
  readerPermissions,
} from "./ProjectFixtures";

const patchProject = vi.fn();
vi.mock("../../src/api/funnel", () => ({
  patchProject: (...a: unknown[]) => patchProject(...a),
}));

function renderIt(
  over: Parameters<typeof makeDetail>[0] = {},
  apply = vi.fn((p: Promise<unknown>) => p),
) {
  render(
    <NextDecisionDate
      detail={makeDetail({ permissions: editorPermissions, ...over })}
      apply={apply as never}
    />,
  );
  return apply;
}

describe("NextDecisionDate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    patchProject.mockResolvedValue(makeDetail());
  });

  it("shows the date and the overdue chip", () => {
    renderIt({
      next_decision_date: "2026-11-20",
      next_decision_overdue: true,
    });
    expect(
      screen.getByText(/Decision expected on 20 Nov 2026/),
    ).toBeInTheDocument();
    expect(screen.getByText("Overdue")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Change date" }),
    ).toBeInTheDocument();
  });

  it("shows nothing to a reader when no date is set", () => {
    const { container } = render(
      <NextDecisionDate
        detail={makeDetail({ permissions: readerPermissions })}
        apply={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("hides the control from a reader but still shows the date", () => {
    renderIt({
      permissions: readerPermissions,
      next_decision_date: "2026-12-20",
    });
    expect(screen.getByText(/Decision expected on 20 Dec 2026/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Change date" })).toBeNull();
  });

  it("sets the date through the project patch", async () => {
    renderIt();
    fireEvent.click(screen.getByRole("button", { name: "Set date" }));
    fireEvent.change(
      screen.getByLabelText("Expected date of the next decision"),
      { target: { value: "2026-12-31" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save date" }));
    await waitFor(() =>
      expect(patchProject).toHaveBeenCalledWith("INN-0042", {
        next_decision_date: "2026-12-31",
      }),
    );
  });

  it("clears the date with null", async () => {
    renderIt({ next_decision_date: "2026-12-20" });
    fireEvent.click(screen.getByRole("button", { name: "Change date" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear date" }));
    await waitFor(() =>
      expect(patchProject).toHaveBeenCalledWith("INN-0042", {
        next_decision_date: null,
      }),
    );
  });
});
