import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { evidence, funnelAccessMock } from "./RadarFixtures";

const access = vi.hoisted(() => ({ canView: true }));
const api = vi.hoisted(() => ({ getTechnologyEvidence: vi.fn() }));
vi.mock("../../src/shared/CapabilityRoute", () => funnelAccessMock(access));
vi.mock("../../src/api/funnelRadar", () => api);

import { ProjectEvidenceLine } from "../../src/funnel/ProjectEvidenceLine";

describe("ProjectEvidenceLine", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.canView = true;
    api.getTechnologyEvidence.mockResolvedValue(evidence);
  });

  it("shows the summary and a context-only caption", async () => {
    render(<ProjectEvidenceLine technologyId="t1" />);
    expect(await screen.findByText(evidence.summary)).toBeInTheDocument();
    expect(screen.getByText(/Context only/)).toHaveTextContent(
      "the curators' judgement",
    );
    expect(screen.queryByText("INN-0001")).not.toBeInTheDocument();
  });

  it("expands to the projects with links in a new tab and the lesson of a stopped one", async () => {
    render(<ProjectEvidenceLine technologyId="t1" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Show projects" }),
    );
    const link = screen.getByRole("link", { name: "INN-0001" });
    expect(link).toHaveAttribute("href", "/projects/INN-0001");
    expect(link).toHaveAttribute("target", "_blank");
    expect(
      screen.getByText(/Last decision: Go at Board decision/),
    ).toBeInTheDocument();
    expect(screen.getByText("Relevance: Core enabler")).toBeInTheDocument();
    expect(
      screen.getByText("Lesson learned: Sensor data was too sparse"),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Lesson learned/)).toHaveLength(1);
  });

  it("renders nothing without funnel access and does not call the API", () => {
    access.canView = false;
    const { container } = render(<ProjectEvidenceLine technologyId="t1" />);
    expect(container).toBeEmptyDOMElement();
    expect(api.getTechnologyEvidence).not.toHaveBeenCalled();
  });

  it("renders nothing when there are no linked projects", async () => {
    api.getTechnologyEvidence.mockResolvedValue({
      ...evidence,
      summary: "No linked projects",
      projects: [],
    });
    const { container } = render(<ProjectEvidenceLine technologyId="t1" />);
    await waitFor(() => expect(api.getTechnologyEvidence).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the evidence cannot be read", async () => {
    api.getTechnologyEvidence.mockRejectedValue(new Error("boom"));
    const { container } = render(<ProjectEvidenceLine technologyId="t1" />);
    await waitFor(() => expect(api.getTechnologyEvidence).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
