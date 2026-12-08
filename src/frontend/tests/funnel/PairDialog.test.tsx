import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PairDialog } from "../../src/funnel/PairDialog";
import { editorPermissions, makeDetail } from "./ProjectFixtures";

const pairProject = vi.fn();
vi.mock("../../src/api/funnel", () => ({
  pairProject: (...a: unknown[]) => pairProject(...a),
}));

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function renderIt(options: { key: string; label: string }[]) {
  const onClose = vi.fn();
  render(
    <MemoryRouter>
      <PairDialog
        open
        onClose={onClose}
        detail={makeDetail({
          permissions: editorPermissions,
          pair_options: options,
        })}
      />
      <Where />
    </MemoryRouter>,
  );
  return onClose;
}

describe("PairDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pairProject.mockResolvedValue(makeDetail({ identifier: "INN-0043" }));
  });

  it("creates the pair on the only option and opens the new project", async () => {
    renderIt([{ key: "business", label: "Business" }]);
    expect(
      screen.getByText(/Both projects are decided together/),
    ).toBeVisible();
    expect(screen.queryByLabelText("Track")).toBeNull();
    expect(screen.getByLabelText("Title of the new project")).toHaveValue(
      "Grid digital twin (Business)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Create the pair" }));
    await waitFor(() =>
      expect(pairProject).toHaveBeenCalledWith("INN-0042", {
        track_key: "business",
        title: "Grid digital twin (Business)",
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent(
        "/projects/INN-0043",
      ),
    );
  });

  it("lets the user choose the track and edit the title", async () => {
    renderIt([
      { key: "business", label: "Business" },
      { key: "legal", label: "Legal" },
    ]);
    fireEvent.change(screen.getByLabelText("Track"), {
      target: { value: "legal" },
    });
    expect(screen.getByLabelText("Title of the new project")).toHaveValue(
      "Grid digital twin (Legal)",
    );
    fireEvent.change(screen.getByLabelText("Title of the new project"), {
      target: { value: "Twin legal" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create the pair" }));
    await waitFor(() =>
      expect(pairProject).toHaveBeenCalledWith("INN-0042", {
        track_key: "legal",
        title: "Twin legal",
      }),
    );
  });
});
