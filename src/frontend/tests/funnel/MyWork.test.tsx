import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MyWork } from "../../src/funnel/MyWork";
import { reviewAttempt } from "./AssessmentFixtures";
import { attemptView, authority } from "./DecisionFixtures";
import { action, myWork, project } from "./FunnelPageFixtures";

function renderMyWork(data: ReturnType<typeof myWork> | null, error = null) {
  return render(
    <MemoryRouter>
      <MyWork data={data} loading={false} error={error} />
    </MemoryRouter>,
  );
}

describe("MyWork", () => {
  it("shows an empty line in every empty section", () => {
    renderMyWork(myWork());
    expect(screen.getByText("Nothing needs your attention.")).toBeVisible();
    expect(screen.getByText("You have no open actions.")).toBeVisible();
    expect(
      screen.getByText("You do not own or edit any projects yet."),
    ).toBeVisible();
    expect(screen.queryByText("Projects I maintain")).toBeNull();
  });

  it("lists owned and edited projects with counts and links", () => {
    renderMyWork(
      myWork({
        owned: [project({ id: "a", identifier: "INN-0001", title: "Alpha" })],
        editing: [project({ id: "b", identifier: "INN-0002", title: "Beta" })],
      }),
    );
    const section = screen.getByRole("region", {
      name: "Projects I own or edit",
    });
    expect(within(section).getByText("(2)")).toBeInTheDocument();
    expect(
      within(section).getByRole("link", { name: "Alpha" }),
    ).toHaveAttribute("href", "/projects/INN-0001");
    expect(within(section).getByText("Editor")).toBeInTheDocument();
  });

  it("shows actions with due date, overdue mark and project link", () => {
    renderMyWork(
      myWork({
        actions: [
          action({ is_overdue: true, due_date: "2026-11-01" }),
          action({ id: "a2", text: "No date", due_date: null }),
        ],
      }),
    );
    const section = screen.getByRole("region", { name: "My open actions" });
    expect(within(section).getByText("Due 2026-11-01")).toBeInTheDocument();
    expect(within(section).getByText("Overdue")).toBeInTheDocument();
    expect(
      within(section).getAllByRole("link", { name: /INN-0001/ })[0],
    ).toHaveAttribute("href", "/projects/INN-0001");
  });

  it("explains why a project needs attention", () => {
    renderMyWork(
      myWork({
        attention: [{ project: project(), reasons: ["stale", "on_hold"] }],
      }),
    );
    expect(
      screen.getByText("Not reviewed recently, On hold"),
    ).toBeInTheDocument();
  });

  it("lists decisions waiting and my submissions above the other sections", () => {
    renderMyWork(
      myWork({
        decisions_waiting: [attemptView({ id: "w1" })],
        my_submissions: [
          attemptView({
            id: "s1",
            project: project({
              id: "p9",
              identifier: "INN-0009",
              title: "Nine",
            }),
          }),
        ],
      }),
    );
    const sections = screen.getAllByRole("region").map((r) => r.ariaLabel);
    expect(sections.slice(0, 3)).toEqual([
      "Waiting for my decision",
      "My submissions awaiting decision",
      "Needs my attention",
    ]);
    const waiting = screen.getByRole("region", {
      name: "Waiting for my decision",
    });
    expect(
      within(waiting).getByRole("link", { name: "Grid digital twin" }),
    ).toHaveAttribute("href", "/projects/INN-0001#checkpoint-board");
    const mine = screen.getByRole("region", {
      name: "My submissions awaiting decision",
    });
    expect(within(mine).getByText(/Waiting for Decision board/)).toBeVisible();
  });

  it("omits the decision sections when they are empty", () => {
    renderMyWork(myWork());
    expect(screen.queryByText("Waiting for my decision")).toBeNull();
    expect(screen.queryByText("My submissions awaiting decision")).toBeNull();
  });

  it("shows an error banner", () => {
    renderMyWork(null, "boom" as never);
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
  });

  it("shows the review sections of the contract", () => {
    renderMyWork(
      myWork({
        reviews_waiting: [reviewAttempt({ id: "r1", due_at: "2026-12-04" })],
        awaiting_review: [
          reviewAttempt({ id: "r2", awaiting: ["Legal team"] }),
        ],
        more_info_asked: [
          reviewAttempt({
            id: "r3",
            paused: true,
            authorities: [
              authority({
                key: "legal",
                label: "Legal",
                team: { id: "t3", name: "Legal team" },
                status: "more_info",
              }),
            ],
          }),
        ],
      }),
    );
    const reviews = screen.getByRole("region", {
      name: "Reviews waiting for me",
    });
    expect(within(reviews).getByRole("link")).toHaveAttribute(
      "href",
      "/projects/INN-0001/review/r1",
    );
    const awaiting = screen.getByRole("region", { name: "Awaiting review" });
    expect(within(awaiting).getByText("Awaiting Legal team")).toBeVisible();
    const info = screen.getByRole("region", { name: "More information asked" });
    expect(
      within(info).getByText("More information asked by Legal team"),
    ).toBeVisible();
    expect(
      within(info).getByText(/Paused: waiting for your answer/),
    ).toBeVisible();
  });

  it("hides the review sections when there are none", () => {
    renderMyWork(myWork());
    expect(screen.queryByText("Reviews waiting for me")).toBeNull();
    expect(screen.queryByText("Awaiting review")).toBeNull();
    expect(screen.queryByText("More information asked")).toBeNull();
  });
});
