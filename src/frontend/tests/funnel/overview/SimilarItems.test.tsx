import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SimilarItem } from "../../../src/api/funnelOverview";
import { SimilarItems } from "../../../src/funnel/SimilarItems";

const getSimilarItems = vi.hoisted(() => vi.fn());

vi.mock("../../../src/api/funnelOverview", () => ({ getSimilarItems }));

const project: SimilarItem = {
  kind: "project",
  identifier: "INN-0007",
  proposal_id: null,
  title: "Battery pilot",
  status: "stopped",
  phase_label: "Pilot",
  division: "Grid",
  score: 0.8,
};

const proposal: SimilarItem = {
  kind: "proposal",
  identifier: null,
  proposal_id: "abc",
  title: "Battery idea",
  status: "submitted",
  phase_label: null,
  division: null,
  score: 0.5,
};

function renderItems(title: string, summary = "") {
  return render(
    <MemoryRouter>
      <SimilarItems title={title} summary={summary} />
    </MemoryRouter>,
  );
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("SimilarItems", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getSimilarItems.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("waits for typing to pause before asking", async () => {
    getSimilarItems.mockResolvedValue([project]);
    const view = renderItems("Batt");
    await wait(200);
    view.rerender(
      <MemoryRouter>
        <SimilarItems title="Battery" summary="" />
      </MemoryRouter>,
    );
    await wait(300);
    expect(getSimilarItems).not.toHaveBeenCalled();
    await wait(150);
    expect(getSimilarItems).toHaveBeenCalledTimes(1);
    expect(getSimilarItems).toHaveBeenCalledWith({
      title: "Battery",
      summary: "",
      exclude: undefined,
    });
  });

  it("lists projects as links and proposals as plain rows", async () => {
    getSimilarItems.mockResolvedValue([project, proposal]);
    renderItems("Battery");
    await wait(450);
    expect(screen.getByText("This looks similar to")).toBeVisible();
    expect(screen.getByRole("link", { name: "Battery pilot" })).toHaveAttribute(
      "href",
      "/projects/INN-0007",
    );
    expect(screen.getByText("Battery idea")).toBeVisible();
    expect(screen.getByText("Proposal")).toBeVisible();
    expect(screen.getByText("Pilot · Stopped · Grid")).toBeVisible();
    expect(screen.getByText(/join an existing project/)).toBeVisible();
  });

  it("renders nothing when nothing is similar", async () => {
    getSimilarItems.mockResolvedValue([]);
    const view = renderItems("Battery");
    await wait(450);
    expect(view.container).toBeEmptyDOMElement();
  });

  it("does not ask for a very short title", async () => {
    const view = renderItems("Ba");
    await wait(600);
    expect(getSimilarItems).not.toHaveBeenCalled();
    expect(view.container).toBeEmptyDOMElement();
  });

  it("ignores a response that arrives after newer text", async () => {
    let resolveFirst: (items: SimilarItem[]) => void = () => {};
    getSimilarItems.mockImplementationOnce(
      () => new Promise<SimilarItem[]>((r) => (resolveFirst = r)),
    );
    getSimilarItems.mockResolvedValueOnce([proposal]);
    const view = renderItems("Battery");
    await wait(450);
    view.rerender(
      <MemoryRouter>
        <SimilarItems title="Battery storage" summary="" />
      </MemoryRouter>,
    );
    await wait(450);
    expect(screen.getByText("Battery idea")).toBeVisible();
    await act(async () => resolveFirst([project]));
    expect(screen.queryByText("Battery pilot")).toBeNull();
    expect(screen.getByText("Battery idea")).toBeVisible();
  });
});
