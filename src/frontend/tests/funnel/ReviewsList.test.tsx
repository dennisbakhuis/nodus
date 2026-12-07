import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ReviewsList, sortReviews } from "../../src/funnel/ReviewsList";
import { reviewAttempt, reviewQuestion } from "./AssessmentFixtures";
import { project } from "./FunnelPageFixtures";

const now = new Date(2026, 11, 2);

function item(id: string, due: string | null, extra = {}) {
  return reviewAttempt({
    id,
    due_at: due,
    project: project({ id, identifier: `INN-${id}`, title: `Project ${id}` }),
    ...extra,
  });
}

describe("sortReviews", () => {
  it("orders by due date with undated reviews last", () => {
    const sorted = sortReviews([
      item("c", null),
      item("b", "2026-12-09"),
      item("a", "2026-12-03"),
    ]);
    expect(sorted.map((a) => a.id)).toEqual(["a", "b", "c"]);
  });
});

describe("ReviewsList", () => {
  function renderList(
    items: ReturnType<typeof item>[],
    audience?: "submitter",
  ) {
    return render(
      <MemoryRouter>
        <ul>
          <ReviewsList items={items} now={now} audience={audience} />
        </ul>
      </MemoryRouter>,
    );
  }

  it("lists rows by due date, linking to the review page, with marks", () => {
    renderList([
      item("b", "2026-12-20"),
      item("a", "2026-12-01"),
      item("c", "2026-12-03"),
    ]);
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((r) => within(r).getByRole("link").textContent)).toEqual([
      "Project a",
      "Project c",
      "Project b",
    ]);
    expect(within(rows[0]!).getByRole("link")).toHaveAttribute(
      "href",
      "/projects/INN-a/review/a",
    );
    expect(
      within(rows[0]!).getByText("Overdue", { selector: "span[class*=mark]" }),
    ).toBeVisible();
    expect(within(rows[1]!).getByText("Due soon")).toBeVisible();
    expect(within(rows[2]!).queryByText("Due soon")).toBeNull();
  });

  it("shows a paused review and the flagged questions for my team", () => {
    renderList([
      item("a", "2026-12-03", {
        paused: true,
        assessment: {
          flagged: [
            reviewQuestion({ key: "x" }),
            reviewQuestion({
              key: "y",
              reviewer: {
                authority_key: "legal",
                label: "Legal",
                team_name: null,
              },
            }),
          ],
          others: [],
          diff: [],
          previous_attempt_id: null,
        },
      }),
    ]);
    expect(
      screen.getByText(/Paused: waiting for the team's answer/),
    ).toBeVisible();
    expect(screen.getByText("1 question for your team")).toBeVisible();
  });

  it("describes what a submitter waits for", () => {
    renderList([item("a", "2026-12-09")], "submitter");
    expect(screen.getByText("Awaiting Security team")).toBeVisible();
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/projects/INN-a#checkpoint-pilot-check",
    );
  });
});
