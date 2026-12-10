import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeDetail, readerPermissions } from "./ProjectFixtures";

const funnel = vi.hoisted(() => ({
  searchPersonOptions: vi.fn(),
  addProjectEditor: vi.fn(),
  addProjectRole: vi.fn(),
  removeProjectEditor: vi.fn(),
  removeProjectRole: vi.fn(),
  replaceProjectRole: vi.fn(),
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

  const withRoles = () =>
    makeDetail({
      roles_available: [
        {
          key: "sponsor",
          label: "Sponsor",
          description: "Backs the project.",
          raci: "A",
          filled_by: [
            {
              track_key: "ts",
              track_label: "Technical Service",
              label: "DTT Emerging Tech",
            },
            {
              track_key: "di",
              track_label: "Division Innovation",
              label: "The division team",
            },
          ],
        },
        {
          key: "lead",
          label: "Lead",
          description: "Leads the work.",
          raci: "R",
          filled_by: [
            {
              track_key: "ts",
              track_label: "Technical Service",
              label: "DTT team",
            },
          ],
        },
      ],
    });

  it("shows the access block and one row per role", () => {
    renderSection(<ProjectTeamSection detail={withRoles()} apply={apply} />);
    expect(screen.getByRole("heading", { name: "Access" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Project lead" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Editors" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Roles in the process" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Olga Owner")).toBeInTheDocument();
    expect(screen.getByText("Eddie Editor")).toBeInTheDocument();
    expect(screen.getByText("Sam Sponsor")).toBeInTheDocument();
    expect(screen.queryByText("No one assigned yet.")).toBeNull();
    expect(screen.queryByText(/accountable/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /owner/i })).toBeNull();
  });

  it("keeps every explanation hidden until its i button opens it", () => {
    renderSection(<ProjectTeamSection detail={withRoles()} apply={apply} />);
    expect(screen.getByText(/Runs the project day to day/)).not.toBeVisible();
    expect(screen.getByText("Backs the project.")).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "About Project lead" }));
    expect(screen.getByText(/Runs the project day to day/)).toBeVisible();
    expect(screen.getByText(/Can hand the project over\./)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "About Sponsor" }));
    expect(screen.getByText("Backs the project.")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "About Roles in the process" }),
    );
    expect(screen.getByText(/RACI letter/)).toBeVisible();
  });

  it("shows the RACI letter on an empty role and spells it out", () => {
    renderSection(<ProjectTeamSection detail={withRoles()} apply={apply} />);
    const lead = screen.getByRole("group", { name: "Lead" });
    const tag = within(lead).getByText("R");
    expect(tag).toHaveAttribute(
      "title",
      expect.stringContaining("Responsible"),
    );
    expect(within(lead).queryByRole("list")).toBeNull();
    expect(
      within(screen.getByRole("group", { name: "Sponsor" })).getByText("A"),
    ).toHaveAttribute("title", expect.stringContaining("Accountable"));
  });

  it("names who fills a role on the track", () => {
    renderSection(<ProjectTeamSection detail={withRoles()} apply={apply} />);
    expect(screen.getByText("DTT team")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Technical Service: DTT Emerging Tech; Division Innovation: The division team",
      ),
    ).toBeInTheDocument();
  });

  it("keeps inputs hidden until an add button is used", () => {
    renderSection(<ProjectTeamSection detail={withRoles()} apply={apply} />);
    expect(screen.queryByLabelText("Add an editor")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+ Add editor" }));
    expect(screen.getByLabelText("Add an editor")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Add an editor")).toBeNull();
  });

  it("assigns a person to the role whose button was used", async () => {
    funnel.addProjectRole.mockResolvedValue(makeDetail());
    renderSection(<ProjectTeamSection detail={withRoles()} apply={apply} />);
    const lead = screen.getByRole("group", { name: "Lead" });
    fireEvent.click(within(lead).getByRole("button", { name: "+ Assign" }));
    fireEvent.change(within(lead).getByLabelText("Assign to Lead"), {
      target: { value: "Ann" },
    });
    fireEvent.click(
      await within(lead).findByRole("button", { name: "Assign as free text" }),
    );
    await waitFor(() =>
      expect(funnel.addProjectRole).toHaveBeenCalledWith("INN-0042", {
        role_key: "lead",
        name: "Ann",
      }),
    );
  });

  it("replaces a person through the API and shows a server error", async () => {
    funnel.replaceProjectRole.mockRejectedValue(new Error("Not allowed"));
    renderSection(<ProjectTeamSection detail={withRoles()} apply={apply} />);
    const sponsor = screen.getByRole("group", { name: "Sponsor" });
    fireEvent.click(
      within(sponsor).getByRole("button", { name: /^Replace Sam/ }),
    );
    fireEvent.change(
      within(sponsor).getByLabelText("Replace Sam Sponsor with"),
      {
        target: { value: "Zed" },
      },
    );
    fireEvent.click(
      await within(sponsor).findByRole("button", {
        name: "Replace with free text",
      }),
    );
    await waitFor(() =>
      expect(funnel.replaceProjectRole).toHaveBeenCalledWith("INN-0042", "r1", {
        role_key: "sponsor",
        name: "Zed",
      }),
    );
    expect(await within(sponsor).findByRole("alert")).toHaveTextContent(
      "Not allowed",
    );
    expect(
      within(sponsor).getByRole("button", { name: /^Remove Sam/ }),
    ).toBeInTheDocument();
  });

  it("offers no actions to readers", () => {
    renderSection(
      <ProjectTeamSection detail={withRoles()} viewer="reader" apply={apply} />,
    );
    expect(screen.queryByRole("button", { name: /^\+ / })).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: /Replace|Remove|Hand over|Make project lead/,
      }),
    ).toBeNull();
  });

  it("offers no actions to deciders even with edit rights", () => {
    renderSection(
      <ProjectTeamSection
        detail={withRoles()}
        viewer="decider"
        apply={apply}
      />,
    );
    expect(screen.queryByRole("button", { name: /^\+ / })).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: /Replace|Remove|Hand over|Make project lead/,
      }),
    ).toBeNull();
  });

  it("derives a reader from the permissions and hides empty editors", () => {
    renderSection(
      <ProjectTeamSection
        detail={makeDetail({
          permissions: readerPermissions,
          grants: { owner: null, editors: [] },
        })}
        apply={apply}
      />,
    );
    expect(screen.queryByRole("heading", { name: "Editors" })).toBeNull();
    expect(screen.getByText("No project lead")).toBeInTheDocument();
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
