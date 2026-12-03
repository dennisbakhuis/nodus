import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeDetail } from "./ProjectFixtures";

const radar = vi.hoisted(() => ({ nominateTechnology: vi.fn() }));
vi.mock("../../src/api/funnelRadar", () => radar);

import { NominateTechnologyDialog } from "../../src/funnel/NominateTechnologyDialog";

function renderDialog(onNominated = vi.fn()) {
  render(
    <MemoryRouter>
      <NominateTechnologyDialog
        open
        projectIdentifier="INN-0001"
        initialName="Quantum sensing"
        onClose={vi.fn()}
        onNominated={onNominated}
      />
    </MemoryRouter>,
  );
  return onNominated;
}

describe("NominateTechnologyDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    radar.nominateTechnology.mockResolvedValue(makeDetail());
  });

  it("explains the Backlog and links right away, and prefills the name", () => {
    renderDialog();
    expect(
      screen.getByText(/curators’? Backlog|curators'? Backlog/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/linked to this project right away/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Name/)).toHaveValue("Quantum sensing");
  });

  it("needs a relevance line, then nominates", async () => {
    const onNominated = renderDialog();
    const submit = screen.getByRole("button", { name: "Nominate" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Short description/), {
      target: { value: "Sensing" },
    });
    fireEvent.change(screen.getByLabelText(/Why is it relevant/), {
      target: { value: "Needed for the twin" },
    });
    fireEvent.click(submit);
    await waitFor(() => expect(onNominated).toHaveBeenCalled());
    expect(radar.nominateTechnology).toHaveBeenCalledWith("INN-0001", {
      name: "Quantum sensing",
      summary: "Sensing",
      relevance: "Needed for the twin",
    });
  });

  it("shows the conflict message from the server", async () => {
    radar.nominateTechnology.mockRejectedValue({
      detail: "Matches the existing topic Quantum sensing",
    });
    renderDialog();
    fireEvent.change(screen.getByLabelText(/Why is it relevant/), {
      target: { value: "Needed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Nominate" }));
    expect(
      await screen.findByText("Matches the existing topic Quantum sensing"),
    ).toBeInTheDocument();
  });
});
