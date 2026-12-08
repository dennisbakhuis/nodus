import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as manageApi from "../../src/manage/api";
import { ConfirmProvider } from "../../src/shared/ConfirmDialog";

const access = vi.hoisted(() => ({ canView: true }));
const radar = vi.hoisted(() => ({ getCycleProjectActivity: vi.fn() }));
vi.mock("../../src/shared/CapabilityRoute", () => ({
  useFunnelAccess: () => ({ canView: access.canView }),
}));
vi.mock("../../src/api/funnelRadar", () => radar);

import { CyclesPage } from "../../src/manage/CyclesPage";

const closed = {
  id: "cycle-2",
  name: "2025-Q2",
  start_date: "2025-07-01",
  end_date: "2025-12-31",
  snapshot_json: '{"entries":[]}',
  color: "violet",
};

const activity = {
  cycle_id: "cycle-2",
  period: { start: "2025-07-01", end: "2025-12-31" },
  items: [
    {
      technology_id: "t1",
      topic_slug: "digital-twin",
      name: "Digital twin",
      ring: "Pilot",
      activity: [
        {
          kind: "started",
          at: "2025-08-01",
          project_identifier: "INN-0001",
          project_title: "Grid twin",
          phase_before_label: null,
          phase_after_label: "Exploration",
          lesson_learned: null,
        },
        {
          kind: "phase_changed",
          at: "2025-09-01",
          project_identifier: "INN-0001",
          project_title: "Grid twin",
          phase_before_label: "Exploration",
          phase_after_label: "Demonstration",
          lesson_learned: null,
        },
        {
          kind: "stopped",
          at: "2025-10-01",
          project_identifier: "INN-0002",
          project_title: "Cable twin",
          phase_before_label: "Exploration",
          phase_after_label: null,
          lesson_learned: "Sensor data was too sparse",
        },
        {
          kind: "completed",
          at: "2025-11-01",
          project_identifier: "INN-0003",
          project_title: "Site twin",
          phase_before_label: null,
          phase_after_label: null,
          lesson_learned: null,
        },
      ],
    },
  ],
};

function renderPage() {
  render(
    <MemoryRouter>
      <ConfirmProvider>
        <CyclesPage />
      </ConfirmProvider>
    </MemoryRouter>,
  );
}

describe("CyclesPage project activity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.canView = true;
    vi.spyOn(manageApi, "listCycles").mockResolvedValue([closed]);
    radar.getCycleProjectActivity.mockResolvedValue(activity);
  });

  it("shows started, phase changes, stops with lesson and completions", async () => {
    renderPage();
    expect(await screen.findByText("Project activity")).toBeInTheDocument();
    expect(screen.getByText("INN-0001 Grid twin started")).toBeInTheDocument();
    expect(
      screen.getByText(
        "INN-0001 Grid twin moved from Exploration to Demonstration",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "INN-0002 Cable twin stopped. Lesson: Sensor data was too sparse",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("INN-0003 Site twin completed"),
    ).toBeInTheDocument();
  });

  it("is hidden when nothing happened", async () => {
    radar.getCycleProjectActivity.mockResolvedValue({ ...activity, items: [] });
    renderPage();
    await waitFor(() =>
      expect(radar.getCycleProjectActivity).toHaveBeenCalled(),
    );
    await screen.findByText("2025-Q2");
    expect(screen.queryByText("Project activity")).toBeNull();
  });

  it("is hidden and never requested without funnel access", async () => {
    access.canView = false;
    renderPage();
    await screen.findByText("2025-Q2");
    expect(screen.queryByText("Project activity")).toBeNull();
    expect(radar.getCycleProjectActivity).not.toHaveBeenCalled();
  });
});
