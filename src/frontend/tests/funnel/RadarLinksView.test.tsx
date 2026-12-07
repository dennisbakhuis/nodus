import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mismatch } from "./RadarFixtures";

const api = vi.hoisted(() => ({ listRadarMismatches: vi.fn() }));
vi.mock("../../src/api/funnelRadar", () => api);
vi.mock("../../src/topic-detail/TopicDetailModal", () => ({
  TopicDetailModal: ({ slug, open }: { slug: string | null; open: boolean }) =>
    open ? <div>Detail of {slug}</div> : null,
}));

import { RadarLinksView } from "../../src/funnel/RadarLinksView";

function renderView() {
  render(
    <MemoryRouter>
      <RadarLinksView />
    </MemoryRouter>,
  );
}

describe("RadarLinksView", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists mismatches with ring, reason and linked projects", async () => {
    api.listRadarMismatches.mockResolvedValue({ items: [mismatch], total: 1 });
    renderView();
    expect(await screen.findByText(mismatch.reason)).toBeInTheDocument();
    expect(
      screen.getByText(/nothing is changed automatically/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "INN-0003" })).toHaveAttribute(
      "href",
      "/projects/INN-0003",
    );
    expect(screen.getByText(/Exploration, Stopped/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Digital twin" }));
    expect(screen.getByText("Detail of digital-twin")).toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    api.listRadarMismatches.mockResolvedValue({ items: [], total: 0 });
    renderView();
    expect(
      await screen.findByText("Radar and funnel agree"),
    ).toBeInTheDocument();
  });

  it("shows an error", async () => {
    api.listRadarMismatches.mockRejectedValue(new Error("Forbidden"));
    renderView();
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
  });
});
