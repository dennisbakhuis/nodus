import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ProjectSubmitDialog } from "../../src/funnel/ProjectSubmitDialog";
import type {
  CheckpointView,
  ProjectDetail,
  ReadinessItem,
} from "../../src/funnel/projectTypes";
import { boardCheckpoint, makeDetail } from "./ProjectFixtures";

function renderDialog(
  onSubmit = vi.fn().mockResolvedValue(undefined),
  detail: ProjectDetail = makeDetail(),
  checkpoint: CheckpointView = boardCheckpoint,
) {
  const onClose = vi.fn();
  render(
    <MemoryRouter>
      <ProjectSubmitDialog
        open
        detail={detail}
        checkpoint={checkpoint}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    </MemoryRouter>,
  );
  return { onSubmit, onClose };
}

describe("ProjectSubmitDialog", () => {
  it("shows what is frozen with gentle warnings that never block", () => {
    renderDialog();
    expect(screen.getByText(/Build the demo/)).toBeInTheDocument();
    expect(
      screen.getByText(
        "0 of 1 step done, 1 deliverable missing, 1 field still empty. You can still submit.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("What do you ask them to decide, and why?"),
    ).toBeVisible();
  });

  it("requires a recommendation", () => {
    renderDialog();
    const submit = screen.getByRole("button", { name: "Submit for decision" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Recommendation/), {
      target: { value: "Go ahead" },
    });
    expect(submit).toBeEnabled();
  });

  it("sends recommendation, evidence and target date", async () => {
    const { onSubmit, onClose } = renderDialog();
    fireEvent.change(screen.getByLabelText(/Recommendation/), {
      target: { value: " Go ahead " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add evidence link" }));
    fireEvent.change(screen.getByLabelText("Evidence label 1"), {
      target: { value: "Case" },
    });
    fireEvent.change(screen.getByLabelText("Evidence link 1"), {
      target: { value: "https://example.org/case" },
    });
    fireEvent.change(screen.getByLabelText(/Target date/), {
      target: { value: "2026-12-10" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Submit for decision" }),
    );
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        recommendation: "Go ahead",
        evidence: [{ label: "Case", url: "https://example.org/case" }],
        target_date: "2026-12-10",
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("rejects a link that is not http or https", () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText(/Recommendation/), {
      target: { value: "Go" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add evidence link" }));
    fireEvent.change(screen.getByLabelText("Evidence link 1"), {
      target: { value: "ftp://x" },
    });
    expect(screen.getByText(/Links must start with http/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Submit for decision" }),
    ).toBeDisabled();
  });

  it("shows the server error and stays open", async () => {
    const { onClose } = renderDialog(
      vi.fn().mockRejectedValue(new Error("An open attempt exists")),
    );
    fireEvent.change(screen.getByLabelText(/Recommendation/), {
      target: { value: "Go" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Submit for decision" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "An open attempt exists",
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it("marks each thing the decision rests on as present or missing", () => {
    const item = (
      key: string,
      label: string,
      present: boolean | null,
    ): ReadinessItem => ({
      kind: present === null ? "criterion" : "deliverable",
      key,
      label,
      present,
      reason: "form",
      phase_key: "demo",
      step_key: "build-demo",
      field_key: null,
    });
    const items = [
      item("report", "Demo report", true),
      item("lbc", "Lean Business Case", false),
      item("c1", "Business case agreed", null),
    ];
    renderDialog(undefined, makeDetail(), {
      ...boardCheckpoint,
      readiness: {
        ready: false,
        steps_open: 1,
        item_count: 2,
        missing_count: 1,
        items,
        missing: [items[1]!],
      },
    });
    const list = screen.getByRole("list", {
      name: "What the decision rests on",
    });
    expect(list).toHaveTextContent("Present: Demo report");
    expect(list).toHaveTextContent("Missing: Lean Business Case");
    expect(list).not.toHaveTextContent("Business case agreed");
    expect(screen.queryByText(/deliverable missing/)).toBeNull();
    expect(screen.getByText("1 step of Demonstration not done.")).toBeVisible();
  });

  it("lists the deliverable links already given and asks only for extra ones", () => {
    const base = makeDetail();
    renderDialog(
      undefined,
      makeDetail({
        current_phase: {
          ...base.current_phase,
          steps: base.current_phase.steps.map((s) => ({
            ...s,
            deliverable_values: { report: "https://example.org/report" },
          })),
        },
      }),
    );
    const given = screen.getByRole("list", { name: "Links already given" });
    expect(given).toHaveTextContent("Demo report");
    expect(
      within(given).getByRole("link", { name: "https://example.org/report" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add another link" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Add evidence link" }),
    ).toBeNull();
  });
});
