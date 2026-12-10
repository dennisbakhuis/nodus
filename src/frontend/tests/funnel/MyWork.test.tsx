import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MyWork } from "../../src/funnel/MyWork";
import { reviewAttempt } from "./AssessmentFixtures";
import { attemptView, authority } from "./DecisionFixtures";
import { action, myWork, project } from "./FunnelPageFixtures";
import { proposal } from "./ProposalFixtures";

function renderMyWork(
  data: ReturnType<typeof myWork> | null,
  error = null,
  startLabel?: string | null,
) {
  return render(
    <MemoryRouter>
      <MyWork
        data={data}
        loading={false}
        error={error}
        startLabel={startLabel}
      />
    </MemoryRouter>,
  );
}

describe("MyWork", () => {
  it("shows a first-visit empty state with a primary button", () => {
    renderMyWork(myWork());
    expect(
      screen.getByRole("heading", { name: "Waiting for you" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Nothing waits for you, and you do not lead or edit a project yet.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("img", { name: /Three steps/ })).toBeNull();
    const buttons = screen.getAllByRole("link", { name: "Propose a project" });
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAttribute("href", "/projects/propose");
    expect(screen.queryByText("Housekeeping")).toBeNull();
  });

  it("explains how the process works above the lists", () => {
    renderMyWork(myWork({ owned: [project()] }));
    expect(
      screen.getByRole("complementary", { name: "How this works" }),
    ).toBeVisible();
  });

  it("offers Propose and never the path without questions", () => {
    renderMyWork(myWork({ owned: [project()] }));
    expect(
      screen.getByRole("link", { name: "Propose a project" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Add a project/ })).toBeNull();
  });

  it("says Start a project when every startable method is direct", () => {
    renderMyWork(myWork({ owned: [project()] }), null, "Start a project");
    expect(
      screen.getByRole("link", { name: "Start a project" }),
    ).toHaveAttribute("href", "/projects/propose");
    expect(
      screen.queryByRole("link", { name: "Propose a project" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Add a project/ })).toBeNull();
  });

  it("hides the entry when the caller may start no project", () => {
    renderMyWork(myWork(), null, null);
    expect(
      screen.queryByRole("link", { name: "Propose a project" }),
    ).toBeNull();
    expect(screen.queryByRole("link", { name: "Start a project" })).toBeNull();
  });

  it("shows owned and edited projects as cards with a stepper and the next step", () => {
    renderMyWork(
      myWork({
        owned: [project({ id: "a", identifier: "INN-0001", title: "Alpha" })],
        editing: [project({ id: "b", identifier: "INN-0002", title: "Beta" })],
      }),
    );
    const section = screen.getByRole("region", { name: "Your projects" });
    expect(
      within(section).getByText("2", { selector: "span" }),
    ).toBeInTheDocument();
    expect(
      within(section).getByRole("link", { name: "Alpha" }),
    ).toHaveAttribute("href", "/projects/INN-0001");
    expect(
      within(section).getAllByRole("img", {
        name: "Phase 2 of 5: Exploration",
      }),
    ).toHaveLength(2);
    expect(
      within(section).getAllByText(
        /^The project team submits Exploration gate/,
      ),
    ).toHaveLength(2);
    expect(within(section).getByText("You can edit")).toBeInTheDocument();
  });

  it("puts what waits for me first, with a verb per row", () => {
    renderMyWork(
      myWork({
        owned: [project()],
        decisions_waiting: [attemptView({ id: "w1" })],
        reviews_waiting: [reviewAttempt({ id: "r1", due_at: "2026-12-04" })],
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
    const sections = screen.getAllByRole("region").map((r) => r.ariaLabel);
    expect(sections.slice(0, 2)).toEqual(["Waiting for you", "Your projects"]);
    const waiting = screen.getByRole("region", { name: "Waiting for you" });
    expect(within(waiting).getByText("3", { selector: "span" })).toBeVisible();
    const decide = within(waiting).getByRole("link", { name: /^Decide:/ });
    expect(decide).toHaveAttribute("href", "/projects/INN-0001/decide/board");
    expect(
      within(waiting).getByRole("link", { name: /^Review:/ }),
    ).toHaveAttribute("href", "/projects/INN-0001/review/r1");
    expect(
      within(waiting).getByRole("link", { name: /^Answer:/ }),
    ).toBeVisible();
    expect(within(waiting).getByText("Decision")).toBeVisible();
    expect(within(waiting).getByText("Question")).toBeVisible();
    expect(
      within(waiting).getByText("More information asked by Legal team"),
    ).toBeVisible();
  });

  it("says Record to someone who records for the deciders", () => {
    renderMyWork(
      myWork({
        decisions_waiting: [
          {
            ...attemptView({ id: "w2" }),
            caller_role: "admin",
            decider_names: ["Ada Owner"],
          } as ReturnType<typeof attemptView>,
        ],
      }),
    );
    const waiting = screen.getByRole("region", { name: "Waiting for you" });
    expect(
      within(waiting).getByRole("link", { name: /^Record:/ }),
    ).toHaveAttribute("href", "/projects/INN-0001/decide/board");
    expect(within(waiting).getByText("For Ada Owner")).toBeVisible();
    expect(
      within(waiting).queryByRole("link", { name: /^Decide:/ }),
    ).toBeNull();
  });

  it("lists my submissions and reviews of mine under waiting for others", () => {
    renderMyWork(
      myWork({
        my_submissions: [attemptView({ id: "s1" })],
        awaiting_review: [
          reviewAttempt({ id: "r2", awaiting: ["Legal team"] }),
        ],
      }),
    );
    const others = screen.getByRole("region", { name: "Waiting for others" });
    expect(
      within(others).getByText(/Waiting for Decision board/),
    ).toBeVisible();
    expect(within(others).getByText("Waiting for Legal team")).toBeVisible();
    expect(screen.queryByText("Waiting for you")).toBeNull();
  });

  it("keeps housekeeping collapsed, with reason chips and one verb", () => {
    renderMyWork(
      myWork({
        attention: [{ project: project(), reasons: ["stale", "no_owner"] }],
      }),
    );
    const details = screen.getByText(/^Housekeeping/).closest("details");
    expect(details).not.toHaveAttribute("open");
    expect(screen.getByText("No project lead")).toBeInTheDocument();
    expect(screen.getByText("Not checked recently")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /^Assign a project lead:/ }),
    ).toHaveAttribute("href", "/projects/INN-0001");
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
      within(section).getAllByRole("link", { name: /Open INN-0001/ })[0],
    ).toHaveAttribute("href", "/projects/INN-0001");
  });

  it("lists saved drafts with a link to continue, and leaves sent proposals out", () => {
    renderMyWork(
      myWork({
        my_proposals: [
          proposal({ id: "d1", status: "draft", title: "Cable robot" }),
          proposal({ id: "s1", status: "submitted", title: "Sent idea" }),
        ],
      }),
    );
    const section = screen.getByRole("region", { name: "Drafts" });
    expect(within(section).getByText("Cable robot")).toBeInTheDocument();
    expect(within(section).queryByText("Sent idea")).toBeNull();
    expect(
      within(section).getByRole("link", { name: "Continue draft Cable robot" }),
    ).toHaveAttribute("href", "/projects/proposals/d1");
    expect(screen.queryByText(/Nothing waits for you/)).toBeNull();
  });

  it("shows an error banner", () => {
    renderMyWork(null, "boom" as never);
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
  });
});
