import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeDetail } from "./ProjectFixtures";
import type { ProjectInitiative } from "../../src/funnel/radarTypes";

const radar = vi.hoisted(() => ({
  listProjectInitiatives: vi.fn(),
  linkProjectInitiative: vi.fn(),
  unlinkProjectInitiative: vi.fn(),
}));
const initiatives = vi.hoisted(() => ({ listInitiatives: vi.fn() }));
vi.mock("../../src/api/funnelRadar", () => radar);
vi.mock("../../src/api/initiatives", () => initiatives);

import { ProjectInitiativesList } from "../../src/funnel/ProjectInitiativesList";

const technologies = makeDetail().technologies;
const linkedRow: ProjectInitiative = {
  initiative_id: "i1",
  title: "Twin pilot",
  description: "One substation",
  status: "Pilot",
  technology_id: technologies[0]!.technology_id,
  technology_name: technologies[0]!.name,
  linked_at: "2026-11-01T10:00:00Z",
  linked_by_name: "Olive Owner",
};

describe("ProjectInitiativesList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    radar.listProjectInitiatives.mockResolvedValue([linkedRow]);
    initiatives.listInitiatives.mockResolvedValue([
      { id: "i1", title: "Twin pilot" },
      { id: "i2", title: "Twin rollout" },
    ]);
  });

  it("lists linked initiatives read-only for non-editors", async () => {
    render(
      <ProjectInitiativesList
        identifier="INN-0001"
        technologies={technologies}
        canEdit={false}
      />,
    );
    expect(await screen.findByText("Twin pilot")).toBeInTheDocument();
    expect(screen.getByText("Linked initiatives")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "About Linked initiatives" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /Unlink/ })).toBeNull();
    expect(screen.queryByLabelText("Initiative to link")).toBeNull();
    expect(initiatives.listInitiatives).not.toHaveBeenCalled();
  });

  it("hides the block for non-editors when nothing is linked", async () => {
    radar.listProjectInitiatives.mockResolvedValue([]);
    render(
      <ProjectInitiativesList
        identifier="INN-0001"
        technologies={technologies}
        canEdit={false}
      />,
    );
    await waitFor(() =>
      expect(radar.listProjectInitiatives).toHaveBeenCalled(),
    );
    await waitFor(() =>
      expect(screen.queryByText("Linked initiatives")).toBeNull(),
    );
  });

  it("shows editors one add chip, not a sentence, when nothing is linked", async () => {
    radar.listProjectInitiatives.mockResolvedValue([]);
    render(
      <ProjectInitiativesList
        identifier="INN-0001"
        technologies={technologies}
        canEdit
      />,
    );
    expect(
      await screen.findByRole("button", { name: "+ Initiative" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Linked initiatives")).toBeNull();
    expect(screen.queryByText("No initiatives linked.")).toBeNull();
  });

  it("lets editors link an unlinked initiative of the project's technologies", async () => {
    radar.linkProjectInitiative.mockResolvedValue([
      linkedRow,
      { ...linkedRow, initiative_id: "i2", title: "Twin rollout" },
    ]);
    render(
      <ProjectInitiativesList
        identifier="INN-0001"
        technologies={technologies}
        canEdit
      />,
    );
    await screen.findByText("Twin pilot");
    fireEvent.click(
      await screen.findByRole("button", { name: "+ Link initiative" }),
    );
    const select = await screen.findByLabelText("Initiative to link");
    expect(screen.queryByRole("option", { name: /Twin pilot \(/ })).toBeNull();
    fireEvent.change(select, { target: { value: "i2" } });
    fireEvent.click(screen.getByRole("button", { name: "Link initiative" }));
    await waitFor(() =>
      expect(radar.linkProjectInitiative).toHaveBeenCalledWith(
        "INN-0001",
        "i2",
      ),
    );
    expect(await screen.findByText("Twin rollout")).toBeInTheDocument();
  });

  it("lets editors unlink", async () => {
    radar.unlinkProjectInitiative.mockResolvedValue([]);
    render(
      <ProjectInitiativesList
        identifier="INN-0001"
        technologies={technologies}
        canEdit
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Unlink initiative Twin pilot",
      }),
    );
    await waitFor(() => expect(screen.queryByText("Twin pilot")).toBeNull());
    expect(screen.queryByText("No initiatives linked.")).toBeNull();
    expect(radar.unlinkProjectInitiative).toHaveBeenCalledWith(
      "INN-0001",
      "i1",
    );
  });
});
