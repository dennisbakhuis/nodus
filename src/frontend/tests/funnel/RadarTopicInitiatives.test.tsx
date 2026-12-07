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
    expect(screen.queryByRole("link", { name: /INN-0042/ })).toBeNull();
    expect(screen.queryByText(/Convert to project/)).toBeNull();
  });
});
