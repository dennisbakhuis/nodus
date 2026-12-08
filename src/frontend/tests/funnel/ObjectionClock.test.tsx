import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ObjectionClock, daysLeftText } from "../../src/funnel/ObjectionClock";
import {
  addWorkingDays,
  workingDaysLeft,
} from "../../src/funnel/assessmentTypes";

const wednesday = new Date(2026, 11, 2);

describe("working days", () => {
  it("skips weekends when adding and counting", () => {
    expect(addWorkingDays(new Date(2026, 11, 3), 2)).toBe("2026-12-07");
    expect(workingDaysLeft("2026-12-07", new Date(2026, 11, 3))).toBe(2);
    expect(workingDaysLeft("2026-12-02", wednesday)).toBe(0);
    expect(workingDaysLeft("2026-12-01", wednesday)).toBe(-1);
  });

  it("words the days", () => {
    expect(daysLeftText(3)).toBe("3 working days left");
    expect(daysLeftText(1)).toBe("1 working day left");
    expect(daysLeftText(0)).toBe("Last day today");
    expect(daysLeftText(-2)).toBe("Overdue");
  });
});

describe("ObjectionClock", () => {
  it("shows working days left and the date", () => {
    render(<ObjectionClock dueAt="2026-12-07" now={new Date(2026, 11, 3)} />);
    expect(screen.getByText("2 working days left")).toBeVisible();
    expect(screen.getByText("until 7 Dec 2026")).toBeVisible();
  });

  it("marks an overdue clock", () => {
    render(<ObjectionClock dueAt="2026-12-01" now={wednesday} />);
    expect(screen.getByText("Overdue")).toBeVisible();
  });

  it("says the clock is paused for the submitter", () => {
    render(
      <ObjectionClock
        dueAt="2026-12-07"
        paused
        remainingDays={3}
        now={wednesday}
      />,
    );
    expect(
      screen.getByText("Paused: waiting for your answer (3 working days left)"),
    ).toBeVisible();
    expect(screen.queryByText(/working days left$/)).toBeNull();
  });

  it("words the paused state for a reviewer", () => {
    render(<ObjectionClock dueAt="2026-12-07" paused audience="reviewer" />);
    expect(
      screen.getByText("Paused: waiting for the team's answer"),
    ).toBeVisible();
  });

  it("renders nothing without a due date", () => {
    const { container } = render(<ObjectionClock dueAt={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("draws elapsed and remaining working days when it knows the start", () => {
    const { container } = render(
      <ObjectionClock
        startAt="2026-12-01"
        dueAt="2026-12-08"
        now={new Date(2026, 11, 3)}
      />,
    );
    const timeline = screen.getByRole("img", {
      name: "2 of 5 working days of the objection window have passed",
    });
    expect(timeline.children).toHaveLength(5);
    expect(container.querySelectorAll("[class*=segmentElapsed]")).toHaveLength(
      2,
    );
  });
});
