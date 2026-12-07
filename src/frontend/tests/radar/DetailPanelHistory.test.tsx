import { render, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { DetailPanel, writeDetailUrl } from "../../src/radar/DetailPanel";
import { mockSmallRadarData } from "../../src/radar/__fixtures__/mockRadarData";

vi.mock("../../src/api/client", () => ({
  getTopic: vi.fn().mockResolvedValue({
    topic: { id: "topic-0", canonical_name: "X", slug: "x" },
    technology: { id: "tech-0", hero_image_id: null },
    factsheet: null,
    assessment: null,
    aliases: [],
    recent_events: [],
    peer_references: [],
    peer_reference_count: 0,
    persons: [],
    hero_image_url: null,
  }),
}));

vi.mock("../../src/manage/api", () => ({
  listMovements: vi.fn().mockResolvedValue([]),
}));

const entry = mockSmallRadarData.entries[0]!;

function renderPanel(historyMode?: "push" | "replace") {
  return render(
    <MemoryRouter>
      <DetailPanel
        entry={entry}
        data={mockSmallRadarData}
        relations={[]}
        onClose={vi.fn()}
        onNavigate={vi.fn()}
        historyMode={historyMode}
      />
    </MemoryRouter>,
  );
}

describe("DetailPanel history mode", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/projects?cycle=abc");
  });

  it("replaces the history entry by default", async () => {
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    renderPanel();
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe(`/radar/${entry.slug}`);
    push.mockRestore();
    replace.mockRestore();
  });

  it("pushes a history entry when opted in", async () => {
    const push = vi.spyOn(window.history, "pushState");
    const lengthBefore = window.history.length;
    renderPanel("push");
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(window.history.length).toBe(lengthBefore + 1);
    expect(window.location.pathname).toBe(`/radar/${entry.slug}`);
    expect(window.location.search).toBe("?cycle=abc");
    push.mockRestore();
  });

  it("writeDetailUrl defaults to replace", () => {
    const push = vi.spyOn(window.history, "pushState");
    writeDetailUrl("/radar/a");
    expect(push).not.toHaveBeenCalled();
    writeDetailUrl("/radar/b", "push");
    expect(push).toHaveBeenCalledTimes(1);
    push.mockRestore();
  });
});
