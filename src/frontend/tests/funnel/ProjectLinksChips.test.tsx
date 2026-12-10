import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeDetail, readerPermissions } from "./ProjectFixtures";

vi.mock("../../src/api/funnel", () => ({
  addProjectLink: vi.fn(),
  addProjectRelation: vi.fn(),
  removeProjectLink: vi.fn(),
  removeProjectRelation: vi.fn(),
  linkProjectTechnology: vi.fn(),
  unlinkProjectTechnology: vi.fn(),
  updateProjectTechnology: vi.fn(),
}));
const initiatives = vi.hoisted(() => ({ listInitiatives: vi.fn() }));
vi.mock("../../src/api/funnelRadar", () => ({
  listProjectInitiatives: vi.fn().mockResolvedValue([]),
  linkProjectInitiative: vi.fn(),
  unlinkProjectInitiative: vi.fn(),
}));
vi.mock("../../src/api/initiatives", () => initiatives);
vi.mock("../../src/api/topics", () => ({
  listTopics: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../src/api/radar-snapshot", () => ({ fetchCurrentRadar: vi.fn() }));

import { ProjectLinksSection } from "../../src/funnel/ProjectLinksSection";

const apply = vi.fn((p: Promise<unknown>) => p) as never;
const emptyLinks = {
  technologies: [],
  links: [],
  relations: [],
};

function renderSection(over: Parameters<typeof makeDetail>[0] = {}) {
  return render(
    <MemoryRouter>
      <ProjectLinksSection
        detail={makeDetail({ ...emptyLinks, ...over })}
        apply={apply}
      />
    </MemoryRouter>,
  );
}

describe("ProjectLinksSection with empty groups", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    initiatives.listInitiatives.mockResolvedValue([]);
  });

  it("collapses empty groups into one row of add chips for an editor", () => {
    renderSection();
    const chips = ["+ Technology", "+ Link", "+ Related project"].map((name) =>
      screen.getByRole("button", { name }),
    );
    expect(new Set(chips.map((c) => c.parentElement)).size).toBe(1);
    for (const sentence of [
      "No technologies linked.",
      "No other links.",
      "No related projects.",
    ]) {
      expect(screen.queryByText(sentence)).toBeNull();
    }
    expect(screen.queryByRole("heading", { name: "Other links" })).toBeNull();
  });

  it("opens the same add form from a chip", () => {
    renderSection();
    expect(screen.queryByLabelText("Link URL")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+ Link" }));
    expect(screen.getByLabelText("Link label")).toBeInTheDocument();
    expect(screen.getByLabelText("Link URL")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "+ Related project" }));
    expect(screen.getByLabelText("Project identifier")).toBeInTheDocument();
  });

  it("offers an initiative chip when the linked technologies have initiatives", async () => {
    initiatives.listInitiatives.mockResolvedValue([
      { id: "i1", title: "Twin pilot" },
    ]);
    renderSection({ technologies: makeDetail().technologies });
    expect(
      await screen.findByRole("button", { name: "+ Initiative" }),
    ).toBeInTheDocument();
  });

  it("shows a reader no empty group and no section", async () => {
    renderSection({ permissions: readerPermissions });
    await waitFor(() => expect(screen.getByText("Links")).not.toBeVisible());
    expect(screen.queryByRole("button", { name: /^\+/ })).toBeNull();
    for (const sentence of [
      "No technologies linked.",
      "No other links.",
      "No related projects.",
    ]) {
      expect(screen.queryByText(sentence)).toBeNull();
    }
  });

  it("keeps groups with content, with the explanation behind an info button", () => {
    renderSection({ links: makeDetail().links });
    expect(screen.getByText("Project wiki page")).toBeInTheDocument();
    const info = screen.getByRole("button", { name: "About Other links" });
    expect(info).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByText("Documents, pages and tools the team works with."),
    ).not.toBeVisible();
    expect(
      screen.getByRole("button", { name: "+ Add link" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "+ Technology" }),
    ).toBeInTheDocument();
  });
});
