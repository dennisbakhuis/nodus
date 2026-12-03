import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeDetail } from "./ProjectFixtures";

const topics = vi.hoisted(() => ({ listTopics: vi.fn() }));
vi.mock("../../src/api/topics", () => topics);

import { TechnologyPicker } from "../../src/funnel/TechnologyPicker";

const linked = makeDetail().technologies;

describe("TechnologyPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    topics.listTopics.mockResolvedValue([
      {
        technology_id: "t1",
        canonical_name: "Digital twin",
        registry_status: "On Radar",
      },
      {
        technology_id: "t2",
        canonical_name: "Quantum sensing",
        registry_status: "Backlog",
      },
    ]);
  });

  it("requires a relevance line before linking", async () => {
    const onAdd = vi.fn().mockResolvedValue(undefined);
    render(<TechnologyPicker linked={linked} onAdd={onAdd} />);
    fireEvent.change(screen.getByLabelText("Search technologies to link"), {
      target: { value: "quant" },
    });
    expect(await screen.findByText("Quantum sensing")).toBeInTheDocument();
    expect(screen.queryByText("Digital twin")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Quantum sensing"));
    const submit = screen.getByRole("button", { name: "Link technology" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Why is it relevant? (required)"), {
      target: { value: "Sensing for the twin" },
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(onAdd).toHaveBeenCalledWith("t2", "Sensing for the twin"),
    );
  });

  it("stops at the maximum of five", () => {
    const five = Array.from({ length: 5 }, (_, i) => ({
      ...linked[0]!,
      link_id: `l${i}`,
      technology_id: `t${i}`,
    }));
    render(<TechnologyPicker linked={five} onAdd={vi.fn()} />);
    expect(screen.getByText(/at most 5 technologies/)).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Search technologies to link"),
    ).not.toBeInTheDocument();
  });
});
