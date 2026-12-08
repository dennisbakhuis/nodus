import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeDetail, readerPermissions } from "./ProjectFixtures";

const funnel = vi.hoisted(() => ({
  searchPersonOptions: vi.fn(),
  addProjectEditor: vi.fn(),
  addProjectRole: vi.fn(),
  removeProjectEditor: vi.fn(),
  removeProjectRole: vi.fn(),
  transferProjectOwner: vi.fn(),
  addProjectLink: vi.fn(),
  addProjectRelation: vi.fn(),
  removeProjectLink: vi.fn(),
  removeProjectRelation: vi.fn(),
  linkProjectTechnology: vi.fn(),
  unlinkProjectTechnology: vi.fn(),
  updateProjectTechnology: vi.fn(),
  addProjectAction: vi.fn(),
  closeProjectAction: vi.fn(),
  updateProjectAction: vi.fn(),
  listProjectEvents: vi.fn(),
}));
vi.mock("../../src/api/funnel", () => funnel);
vi.mock("../../src/api/teams", () => ({
  searchTeamMemberOptions: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../src/api/funnelRadar", () => ({
  listProjectInitiatives: vi.fn().mockResolvedValue([]),
  linkProjectInitiative: vi.fn(),
  unlinkProjectInitiative: vi.fn(),
}));
vi.mock("../../src/api/initiatives", () => ({
  listInitiatives: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../src/api/topics", () => ({
  listTopics: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../src/api/radar-snapshot", () => ({
  fetchCurrentRadar: vi.fn(),
}));

import { ProjectActionsSection } from "../../src/funnel/ProjectActionsSection";
import { ProjectActivitySection } from "../../src/funnel/ProjectActivitySection";
import { ProjectDecisionsSection } from "../../src/funnel/ProjectDecisionsSection";
import { ProjectLinksSection } from "../../src/funnel/ProjectLinksSection";
import { ProjectTeamSection } from "../../src/funnel/ProjectTeamSection";
import { authorityNames } from "../../src/funnel/decisionTypes";
import { outcomeSignal } from "../../src/funnel/outcomeText";

const apply = vi.fn((m: Promise<unknown>) => m as never);

function renderSection(node: React.ReactNode) {
  return render(<MemoryRouter>{node}</MemoryRouter>);
}

describe("ProjectDecisionsSection timeline", () => {
  it("shows the date, outcome chip, one recorded-by line and one admin chip", () => {
    renderSection(
      <ProjectDecisionsSection detail={makeDetail()} apply={apply} />,
    );
    const timeline = screen.getByRole("list", { name: "Decision timeline" });
    expect(within(timeline).getByText("10 Oct 2026")).toBeInTheDocument();
    expect(within(timeline).getByText("Idea gate")).toBeInTheDocument();
    expect(
      within(timeline).getByText("Go with conditions"),
    ).toBeInTheDocument();
    expect(
      within(timeline).getByText("Recorded by Olga Owner for Decision board"),
    ).toBeInTheDocument();
    expect(
      within(timeline).getAllByText("Recorded by an administrator"),
    ).toHaveLength(1);
    expect(
      within(timeline).getByText("Condition: Sign the data agreement"),
    ).toBeInTheDocument();
  });

  it("maps effects to a tone and an icon", () => {
    expect(outcomeSignal("advance")).toEqual({ tone: "success", icon: "✓" });
    expect(outcomeSignal("hold").tone).toBe("warning");
    expect(outcomeSignal("return").tone).toBe("warning");
    expect(outcomeSignal("stop").tone).toBe("danger");
    expect(outcomeSignal(null).tone).toBe("neutral");
  });

  it("names the generic decision-maker when no party is named", () => {
    expect(authorityNames({ authorities: [] })).toBe("the decision-maker");
    expect(authorityNames({ authorities: [{ label: "Security team" }] })).toBe(
      "Security team",
    );
  });
});

describe("ProjectActivitySection", () => {
  const events = [
    {
      id: "e1",
      at: "2026-11-02T10:00:00Z",
      actor_name: "Olga Owner",
      kind: "phase_advanced",
      summary: "Moved to Demonstration",
      detail: {},
    },
    {
      id: "e2",
      at: "2026-11-03T10:00:00Z",
      actor_name: null,
      kind: "link_added",
      summary: "Added a link",
      detail: {},
    },
  ];
  const activity = {
    events,
    total: 2,
    busy: false,
    error: null,
    more: vi.fn(),
  };

  it("lists the rest of the activity collapsed and folds phase changes into the decisions", () => {
    renderSection(
      <ProjectActivitySection activity={activity} decisions={[]} />,
    );
    const timeline = screen.getByRole("list", { name: "Activity" });
    expect(within(timeline).getByText("Added a link")).toBeInTheDocument();
    expect(within(timeline).getByText("System")).toBeInTheDocument();
    expect(within(timeline).queryByText("Moved to Demonstration")).toBeNull();
    expect(screen.getByText("All activity")).toBeInTheDocument();
  });

  it("puts phase and status changes into the decision timeline, newest first", () => {
    renderSection(
      <ProjectDecisionsSection
        detail={makeDetail()}
        apply={apply}
        events={events}
      />,
    );
    const timeline = screen.getByRole("list", { name: "Decision timeline" });
    expect(
      within(timeline).getByText("Moved to Demonstration"),
    ).toBeInTheDocument();
    expect(within(timeline).queryByText("Added a link")).toBeNull();
    const items = within(timeline).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Moved to Demonstration");
    expect(items[1]).toHaveTextContent("Idea gate");
  });

  it("does not repeat an advance a recorded decision already tells", () => {
    const detail = makeDetail();
    const decision = detail.decisions[0]!;
    renderSection(
      <ProjectDecisionsSection
        detail={detail}
        apply={apply}
        events={[{ ...events[0]!, detail: { attempt_id: decision.id } }]}
      />,
    );
    expect(screen.queryByText("Moved to Demonstration")).toBeNull();
  });
});

describe("ProjectTeamSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    funnel.searchPersonOptions.mockResolvedValue([]);
  });

  it("shows people as chips with a help line per group", () => {
    renderSection(<ProjectTeamSection detail={makeDetail()} apply={apply} />);
    expect(screen.getByText("Olga Owner")).toBeInTheDocument();
    expect(screen.getByText("Eddie Editor")).toBeInTheDocument();
    expect(screen.getByText("Sam Sponsor")).toBeInTheDocument();
    expect(
      screen.getByText(/Can change the project, its steps/),
    ).toBeInTheDocument();
    expect(screen.getByText("No one assigned yet.")).toBeInTheDocument();
  });

  it("keeps inputs hidden until an add button is used", () => {
    renderSection(<ProjectTeamSection detail={makeDetail()} apply={apply} />);
    expect(screen.queryByLabelText("Add an editor")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+ Add editor" }));
    expect(screen.getByLabelText("Add an editor")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Add an editor")).toBeNull();
  });

  it("offers no add buttons to readers", () => {
    renderSection(
      <ProjectTeamSection
        detail={makeDetail({ permissions: readerPermissions })}
        apply={apply}
      />,
    );
    expect(screen.queryByRole("button", { name: /^\+ / })).toBeNull();
  });
});

describe("ProjectLinksSection", () => {
  it("hides link and relation inputs until requested", () => {
    renderSection(<ProjectLinksSection detail={makeDetail()} apply={apply} />);
    expect(screen.getByText("Project wiki page")).toBeInTheDocument();
    expect(screen.queryByLabelText("Link URL")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+ Add link" }));
    expect(screen.getByLabelText("Link URL")).toBeInTheDocument();
    expect(screen.queryByLabelText("Project identifier")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "+ Add related project" }),
    );
    expect(screen.getByLabelText("Project identifier")).toBeInTheDocument();
  });
});

describe("ProjectActionsSection", () => {
  it("shows status chips and flags overdue actions in the warning tone", () => {
    renderSection(
      <ProjectActionsSection detail={makeDetail()} apply={apply} />,
    );
    expect(screen.getByText("Open")).toBeInTheDocument();
    expect(screen.getByText("Overdue")).toBeInTheDocument();
    expect(screen.getByText("Due 20 Nov 2026")).toBeInTheDocument();
    expect(screen.getByText("Condition")).toBeInTheDocument();
  });
});
