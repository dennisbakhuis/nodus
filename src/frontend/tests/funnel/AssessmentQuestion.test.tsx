import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AssessmentQuestion } from "../../src/funnel/AssessmentQuestion";
import { question } from "./AssessmentFixtures";

function renderQuestion(
  q: ReturnType<typeof question>,
  props: { readOnly?: boolean } = {},
) {
  const onAnswer = vi.fn();
  const onNote = vi.fn();
  render(
    <AssessmentQuestion
      questionnaireKey="sec"
      question={q}
      onAnswer={onAnswer}
      onNote={onNote}
      {...props}
    />,
  );
  return { onAnswer, onNote };
}

describe("AssessmentQuestion", () => {
  it("answers a yes or no question", () => {
    const { onAnswer } = renderQuestion(question());
    expect(
      screen.getByText("Think of names and e-mail addresses."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "No" }));
    expect(onAnswer).toHaveBeenCalledWith(false);
  });

  it("answers a choice question with the option key", () => {
    const { onAnswer } = renderQuestion(
      question({
        type: "choice",
        text: "Where does it run?",
        options: [
          { key: "sandbox", label: "In a sandbox" },
          { key: "prod", label: "In production" },
        ],
      }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "In production" }));
    expect(onAnswer).toHaveBeenCalledWith("prod");
  });

  it("sends a number, and null when cleared", () => {
    const { onAnswer } = renderQuestion(
      question({ type: "number", text: "How many users?" }),
    );
    const input = screen.getByLabelText("How many users?");
    fireEvent.change(input, { target: { value: "12" } });
    expect(onAnswer).toHaveBeenLastCalledWith(12);
    fireEvent.change(input, { target: { value: "" } });
    expect(onAnswer).toHaveBeenLastCalledWith(null);
  });

  it("keeps what is typed in a text question", () => {
    const { onAnswer } = renderQuestion(
      question({ type: "text", text: "Describe the data" }),
    );
    const input = screen.getByLabelText("Describe the data");
    fireEvent.change(input, { target: { value: "Meter readings" } });
    expect(input).toHaveValue("Meter readings");
    expect(onAnswer).toHaveBeenCalledWith("Meter readings");
  });

  it("shows a quiet tick for a safe answer", () => {
    renderQuestion(question({ answer: false, evaluation: "safe" }));
    expect(screen.getByText("In the safe range")).toBeVisible();
  });

  it("tells the submitter who reviews a flagged answer", () => {
    renderQuestion(question({ answer: true, evaluation: "flagged" }));
    expect(
      screen.getByText(/This answer will be reviewed by Security team/),
    ).toBeVisible();
    expect(screen.getByText(/Safe answer: No/)).toBeVisible();
  });

  it("marks an answer that changed since last time", () => {
    renderQuestion(
      question({
        answer: true,
        evaluation: "flagged",
        changed: true,
        previous_answer: false,
      }),
    );
    expect(screen.getByText("Changed since last time")).toBeVisible();
    expect(screen.getByText("Previously: No")).toBeVisible();
  });

  it("offers a note and reports it", () => {
    const { onNote } = renderQuestion(question());
    fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
    fireEvent.change(screen.getByLabelText("Note"), {
      target: { value: "Pseudonymised" },
    });
    expect(onNote).toHaveBeenCalledWith("Pseudonymised");
  });

  it("is read-only without edit rights", () => {
    renderQuestion(question({ answer: true, evaluation: "flagged" }), {
      readOnly: true,
    });
    expect(screen.getByRole("radio", { name: "Yes" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Add a note" })).toBeNull();
  });
});
