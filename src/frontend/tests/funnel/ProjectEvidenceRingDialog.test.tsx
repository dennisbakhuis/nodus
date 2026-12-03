import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { evidence, funnelAccessMock } from "./RadarFixtures";

const access = vi.hoisted(() => ({ canView: true }));
const api = vi.hoisted(() => ({ getTechnologyEvidence: vi.fn() }));
vi.mock("../../src/shared/CapabilityRoute", () => funnelAccessMock(access));
vi.mock("../../src/api/funnelRadar", () => api);

import { RingPlacementDialog } from "../../src/manage/RingPlacementDialog";

function open(technologyId?: string) {
  render(
    <RingPlacementDialog
      technologyId={technologyId}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
}

describe("RingPlacementDialog project evidence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.canView = true;
    api.getTechnologyEvidence.mockResolvedValue(evidence);
  });

  it("shows the evidence line under the subtitle", async () => {
    open("t1");
    expect(await screen.findByText(evidence.summary)).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Confirm Placement" }),
    ).toBeDisabled();
  });

  it("is unchanged without funnel access", () => {
    access.canView = false;
    open("t1");
    expect(screen.queryByLabelText("Linked projects")).not.toBeInTheDocument();
    expect(api.getTechnologyEvidence).not.toHaveBeenCalled();
  });

  it("is unchanged when no technology is given", () => {
    open();
    expect(api.getTechnologyEvidence).not.toHaveBeenCalled();
  });
});
