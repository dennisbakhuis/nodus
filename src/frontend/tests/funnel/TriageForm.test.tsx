import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TriageForm } from "../../src/funnel/TriageForm";
import { INTAKE_METHODS, triage } from "./ProposalFixtures";
import type { TriageResult } from "../../src/funnel/proposalTypes";

const questions = INTAKE_METHODS[0]!.intake!.questions;

function renderForm(
  result: TriageResult | null,
  extra: Partial<Parameters<typeof TriageForm>[0]> = {},
) {
  const onAnswer = vi.fn();
  const onJustification = vi.fn();
  render(
    <TriageForm
      questions={questions}
      answers={{}}
      onAnswer={onAnswer}
      result={result}
      justification=""
      onJustification={onJustification}
      {...extra}
    />,
  );
  return { onAnswer, onJustification };
}

describe("TriageForm", () => {
  it("shows questions with help text and reports answers", () => {
    const { onAnswer } = renderForm(null);
    expect(screen.getByText("Not used here before.")).toBeInTheDocument();
    fireEvent.click(
      screen.getByLabelText("Is the approach new to the organisation? Yes"),
    );
    expect(onAnswer).toHaveBeenCalledWith("novel", true);
    fireEvent.click(screen.getByLabelText("Is the outcome uncertain? No"));
    expect(onAnswer).toHaveBeenCalledWith("uncertain", false);
  });

  it("explains a result that fits the funnel", () => {
    renderForm(triage({ kind: "proceed" }));
    expect(screen.getByText("This fits the process")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Why do you want/)).toBeNull();
  });

  it("shows the suggested track", () => {
    renderForm(
      triage({
        kind: "track",
        track_key: "tech",
        track_label: "Technical services",
      }),
    );
    expect(screen.getByText("This fits the process")).toBeInTheDocument();
    expect(
      screen.getByText("Suggested track: Technical services"),
    ).toBeInTheDocument();
  });

  it("names the other process", () => {
    renderForm(triage({ kind: "method", method_name: "Quick wins" }));
    expect(
      screen.getByText("This belongs in another process: Quick wins"),
    ).toBeInTheDocument();
  });

  it("describes two linked projects", () => {
    renderForm(
      triage({
        kind: "paired",
        tracks: [
          { key: "tech", label: "Technical services" },
          { key: "biz", label: "Business services" },
        ],
      }),
    );
    expect(
      screen.getByText(
        "This will run as two linked projects: Technical services and Business services",
      ),
    ).toBeInTheDocument();
  });

  it("shows advice for a regular improvement and asks for a justification", () => {
    const { onJustification } = renderForm(
      triage({ kind: "stop", advice: "Raise it with the team lead." }),
      { justificationError: "A justification is required" },
    );
    expect(
      screen.getByText("This looks like a regular improvement"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Raise it with the team lead."),
    ).toBeInTheDocument();
    expect(screen.getByText("A justification is required")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Why do you want/), {
      target: { value: "Different scale" },
    });
    expect(onJustification).toHaveBeenCalledWith("Different scale");
  });

  it("notes unanswered questions", () => {
    renderForm(triage({ missing: ["uncertain"] }));
    expect(
      screen.getByText("1 question is not answered yet."),
    ).toBeInTheDocument();
  });
});
