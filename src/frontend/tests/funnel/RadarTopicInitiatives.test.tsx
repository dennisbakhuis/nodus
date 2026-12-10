import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const access = vi.hoisted(() => ({ canView: true, isWriter: true }));
vi.mock("../../src/shared/CapabilityRoute", () => ({
  useFunnelAccess: () => ({ canView: access.canView }),
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isWriter: access.isWriter, isAdmin: false }),
}));
vi.mock("../../src/manage/api", () => ({
  listPersons: vi.fn().mockResolvedValue([]),
  listMovements: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../src/api/initiatives", () => ({
  listInitiatives: vi.fn().mockResolvedValue([
    {
      id: "i1",
      technology_id: "t1",
      title: "Twin pilot",
      description: "One substation",
      status: "Pilot",
      contact_person_id: null,
    },
    {
      id: "i2",
      technology_id: "t1",
      title: "Twin rollout",
      description: "",
      status: "Idea",
      contact_person_id: null,
    },
  ]),
  createInitiative: vi.fn(),
  updateInitiative: vi.fn(),
  deleteInitiative: vi.fn(),
}));
vi.mock("../../src/funnel/ConvertInitiativeDialog", () => ({
  ConvertInitiativeDialog: ({
    open,
    initiative,
    onConverted,
  }: {
    open: boolean;
    initiative: { title: string } | null;
    onConverted: (identifier: string) => void;
  }) =>
    open ? (
      <div>
        Converting {initiative?.title}
        <button onClick={() => onConverted("INN-0009")}>Finish</button>
      </div>
    ) : null,
}));

import { TopicView } from "../../src/topic-detail/TopicView";
import type { TopicDetailNested } from "../../src/topic-detail/types";

const extra = vi.hoisted(() => ({
  linked: [] as Array<Record<string, unknown>>,
}));

const linkedGrid = {
  identifier: "INN-0042",
  title: "Grid twin",
  phase_label: "Pilot phase",
  status: "active",
  relevance: "",
};
const linkedOther = {
  identifier: "INN-0001",
  title: "Other project",
  phase_label: "Scouting",
  status: "active",
  relevance: "",
};

function detail(): TopicDetailNested {
  return {
    topic: { id: "tp1", canonical_name: "Digital twin", slug: "digital-twin" },
    technology: { id: "t1", hero_image_id: null },
    factsheet: null,
    assessment: null,
    aliases: [],
    recent_events: [],
    peer_references: [],
    peer_reference_count: 0,
    persons: [],
    hero_image_url: null,
    linked_projects: extra.linked,
    initiatives: [
      { id: "i1", project: { identifier: "INN-0042", title: "Grid twin" } },
      { id: "i2", project: null },
    ],
  } as unknown as TopicDetailNested;
}

function renderView() {
  render(
    <MemoryRouter initialEntries={["/radar"]}>
      <Routes>
        <Route path="/radar" element={<TopicView detail={detail()} />} />
        <Route path="/projects/:id" element={<div>Project page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("TopicView initiatives and projects", () => {
  beforeEach(() => {
    access.canView = true;
    access.isWriter = true;
    extra.linked = [];
  });

  it("lists projects first, then standalone initiatives, in one list", async () => {
    extra.linked = [linkedOther, linkedGrid];
    renderView();
    await screen.findByText("Twin rollout");
    expect(
      screen.getByRole("heading", { name: "Projects and initiatives" }),
    ).toBeInTheDocument();
    const items = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(items[0]).toMatch(/INN-0001 Other project/);
    expect(items[1]).toMatch(/INN-0042 Grid twin/);
    expect(items[2]).toMatch(/Twin rollout/);
  });

  it("shows an initiative that has a project only once, as the project", async () => {
    extra.linked = [linkedGrid];
    renderView();
    await screen.findByText("Twin rollout");
    expect(screen.getAllByRole("link", { name: /INN-0042/ })).toHaveLength(1);
    expect(screen.queryByText("Twin pilot")).toBeNull();
    expect(screen.getByText("Pilot phase")).toBeInTheDocument();
  });

  it("still shows a project of an initiative that is not in linked_projects", async () => {
    renderView();
    expect(
      await screen.findByRole("link", { name: /INN-0042 Grid twin/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Twin pilot")).toBeNull();
  });

  it("links an initiative to its project and offers conversion for the other", async () => {
    renderView();
    const link = await screen.findByRole("link", {
      name: /INN-0042 Grid twin/,
    });
    expect(link).toHaveAttribute("href", "/projects/INN-0042");
    expect(
      screen.getAllByRole("button", { name: /Convert initiative/ }),
    ).toHaveLength(1);
    expect(
      screen.getByRole("button", {
        name: "Convert initiative Twin rollout to project",
      }),
    ).toBeInTheDocument();
  });

  it("opens the dialog and navigates to the new project", async () => {
    renderView();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Convert initiative Twin rollout to project",
      }),
    );
    expect(screen.getByText("Converting Twin rollout")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(await screen.findByText("Project page")).toBeInTheDocument();
  });

  it("does not offer conversion to non-writers but still links projects", async () => {
    access.isWriter = false;
    renderView();
    expect(
      await screen.findByRole("link", { name: /INN-0042/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Convert to project/)).toBeNull();
  });

  it("shows nothing about projects without funnel access", async () => {
    access.canView = false;
    renderView();
    expect(await screen.findByText("Twin pilot")).toBeInTheDocument();
    expect(screen.getByText("Twin rollout")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Initiatives" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /INN-0042/ })).toBeNull();
    expect(screen.queryByText(/Convert to project/)).toBeNull();
  });
});
