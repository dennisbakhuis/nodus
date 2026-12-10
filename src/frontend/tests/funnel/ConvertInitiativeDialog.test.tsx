import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const radar = vi.hoisted(() => ({ convertInitiative: vi.fn() }));
const methods = vi.hoisted(() => ({
  listMethods: vi.fn(),
  getPublishedVersion: vi.fn(),
}));
vi.mock("../../src/api/funnelRadar", () => radar);
vi.mock("../../src/api/methods", () => methods);
const auth = vi.hoisted(() => ({ isAdmin: false }));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isWriter: true, isAdmin: auth.isAdmin }),
}));

import { ConvertInitiativeDialog } from "../../src/funnel/ConvertInitiativeDialog";

const initiative = {
  id: "i1",
  title: "Twin pilot",
  description: "Try a twin on one substation",
};

function renderDialog(onConverted = vi.fn()) {
  render(
    <MemoryRouter>
      <ConvertInitiativeDialog
        open
        initiative={initiative}
        onClose={vi.fn()}
        onConverted={onConverted}
      />
    </MemoryRouter>,
  );
  return onConverted;
}

describe("ConvertInitiativeDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    methods.listMethods.mockResolvedValue([
      { key: "five", name: "Five-phase", published_version: 1 },
      { key: "other", name: "Other method", published_version: 2 },
      { key: "draft", name: "Draft only", published_version: null },
    ]);
    methods.getPublishedVersion.mockResolvedValue({
      definition: { tracks: [{ key: "fast", label: "Fast track" }] },
    });
    radar.convertInitiative.mockResolvedValue({
      project: { identifier: "INN-0007" },
      initiative_id: "i1",
    });
  });

  it("prefills the relevance line and states the initiative stays", async () => {
    renderDialog();
    expect(
      screen.getByText(/The initiative itself stays as it is/),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Why is the technology relevant to this project?"),
    ).toHaveValue("Try a twin on one substation");
    await screen.findByRole("option", { name: "Five-phase" });
    expect(
      screen.queryByRole("option", { name: "Draft only" }),
    ).not.toBeInTheDocument();
  });

  it("converts with the chosen method and track and reports the project", async () => {
    const onConverted = renderDialog();
    await screen.findByRole("option", { name: "Five-phase" });
    const create = screen.getByRole("button", { name: "Create project" });
    expect(create).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Process"), {
      target: { value: "five" },
    });
    fireEvent.change(await screen.findByLabelText("Track"), {
      target: { value: "fast" },
    });
    fireEvent.click(create);
    await waitFor(() => expect(onConverted).toHaveBeenCalledWith("INN-0007"));
    expect(radar.convertInitiative).toHaveBeenCalledWith("i1", {
      method_key: "five",
      track_key: "fast",
      relevance: "Try a twin on one substation",
    });
  });

  it("shows the server's message when the initiative is already converted", async () => {
    radar.convertInitiative.mockRejectedValue({ detail: "already converted" });
    renderDialog();
    await screen.findByRole("option", { name: "Five-phase" });
    fireEvent.change(screen.getByLabelText("Process"), {
      target: { value: "five" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    expect(await screen.findByText("already converted")).toBeInTheDocument();
  });

  it("says no process is published instead of the form", async () => {
    auth.isAdmin = false;
    methods.listMethods.mockResolvedValue([
      { key: "draft", name: "Draft only", published_version: null },
    ]);
    renderDialog();
    expect(
      await screen.findByText("No process is published yet"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create project" })).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Open the Process page" }),
    ).toBeNull();
  });

  it("links admins to the Process page when no process is published", async () => {
    auth.isAdmin = true;
    methods.listMethods.mockResolvedValue([]);
    renderDialog();
    expect(
      await screen.findByRole("link", { name: "Open the Process page" }),
    ).toHaveAttribute("href", "/manage/process");
  });
});
