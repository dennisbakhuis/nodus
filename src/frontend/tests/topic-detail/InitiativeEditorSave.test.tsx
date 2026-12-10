import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/api/initiatives", () => ({
  listInitiatives: vi.fn().mockResolvedValue([
    {
      id: "i1",
      technology_id: "t1",
      title: "Pilot",
      description: "",
      status: "active",
      contact_person_id: null,
    },
  ]),
  createInitiative: vi.fn(),
  updateInitiative: vi.fn(),
  deleteInitiative: vi.fn(),
}));
vi.mock("../../src/api/persons", () => ({
  listPersons: vi.fn().mockResolvedValue([]),
  createPerson: vi.fn(),
}));

import { InitiativeEditor } from "../../src/topic-detail/InitiativeEditor";

describe("InitiativeEditor edit form", () => {
  it("disables Save while the title is empty", async () => {
    render(
      <MemoryRouter>
        <InitiativeEditor technologyId="t1" />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const title = screen.getByLabelText("Title");
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeEnabled();
    fireEvent.change(title, { target: { value: "  " } });
    expect(save).toBeDisabled();
    fireEvent.change(title, { target: { value: "Pilot 2" } });
    expect(save).toBeEnabled();
  });
});
