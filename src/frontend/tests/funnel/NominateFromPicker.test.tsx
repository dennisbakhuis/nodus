import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeDetail } from "./ProjectFixtures";

const topics = vi.hoisted(() => ({ listTopics: vi.fn() }));
const radar = vi.hoisted(() => ({ nominateTechnology: vi.fn() }));
vi.mock("../../src/api/topics", () => topics);
vi.mock("../../src/api/funnelRadar", () => radar);

import { TechnologyPicker } from "../../src/funnel/TechnologyPicker";

const linked = makeDetail().technologies;

describe("TechnologyPicker nomination", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    topics.listTopics.mockResolvedValue([]);
    radar.nominateTechnology.mockResolvedValue(makeDetail());
  });

  it("offers no nomination link without a project", () => {
    render(<TechnologyPicker linked={linked} onAdd={vi.fn()} />);
    expect(screen.queryByText("Nominate a technology")).not.toBeInTheDocument();
  });

  it("nominates with the search text and reports the updated project", async () => {
    const onNominated = vi.fn();
    render(
      <MemoryRouter>
        <TechnologyPicker
          linked={linked}
          onAdd={vi.fn()}
          projectIdentifier="INN-0001"
          onNominated={onNominated}
        />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Search technologies to link"), {
      target: { value: "Fusion" },
    });
    await screen.findByText(/No technology found/);
    fireEvent.click(
      screen.getByRole("button", { name: "Nominate a technology" }),
    );
    expect(screen.getByLabelText(/Name/)).toHaveValue("Fusion");
    fireEvent.change(screen.getByLabelText(/Why is it relevant/), {
      target: { value: "Future baseload" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Nominate" }));
    await waitFor(() => expect(onNominated).toHaveBeenCalled());
    expect(radar.nominateTechnology).toHaveBeenCalledWith("INN-0001", {
      name: "Fusion",
      summary: "",
      relevance: "Future baseload",
    });
  });
});
