import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreateProjectDialog } from "../../src/funnel/CreateProjectDialog";

const createProject = vi.fn();
const searchPersonOptions = vi.fn();
const getPublishedVersion = vi.fn();
const auth = vi.hoisted(() => ({ isAdmin: false }));

vi.mock("../../src/api/funnel", () => ({
  createProject: (b: unknown) => createProject(b),
  searchPersonOptions: (q: string) => searchPersonOptions(q),
}));
vi.mock("../../src/api/methods", () => ({
  getPublishedVersion: (k: string) => getPublishedVersion(k),
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isWriter: true, isAdmin: auth.isAdmin }),
}));

const METHODS = [{ key: "five-phase", name: "Five-phase funnel" }];

function renderDialog(methods = METHODS, loadFailed = false) {
  const onCreated = vi.fn();
  render(
    <MemoryRouter>
      <CreateProjectDialog
        open
        onClose={vi.fn()}
        methods={methods}
        loadFailed={loadFailed}
        onCreated={onCreated}
      />
    </MemoryRouter>,
  );
  return onCreated;
}

describe("CreateProjectDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPublishedVersion.mockResolvedValue({
      definition: {
        tracks: [{ key: "tech", label: "Technical services" }],
        phases: [],
      },
    });
    searchPersonOptions.mockResolvedValue([]);
  });

  it("requires a title and a summary", async () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    expect(await screen.findByText("Title is required")).toBeInTheDocument();
    expect(screen.getByText("Summary is required")).toBeInTheDocument();
    expect(createProject).not.toHaveBeenCalled();
  });

  it("preselects the only method and offers its tracks", async () => {
    renderDialog();
    expect(screen.queryByLabelText("Process")).toBeNull();
    expect(await screen.findByLabelText("Track")).toBeInTheDocument();
    expect(getPublishedVersion).toHaveBeenCalledWith("five-phase");
  });

  it("asks for a method when there are several", async () => {
    renderDialog([...METHODS, { key: "other", name: "Other" }]);
    fireEvent.change(screen.getByLabelText(/^Title/), {
      target: { value: "T" },
    });
    fireEvent.change(screen.getByLabelText(/^One-line summary/), {
      target: { value: "S" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Process")).toHaveAttribute(
        "aria-invalid",
        "true",
      ),
    );
  });

  it("submits and reports the new identifier", async () => {
    createProject.mockResolvedValue({ identifier: "INN-0042" });
    const onCreated = renderDialog();
    await screen.findByLabelText("Track");
    fireEvent.change(screen.getByLabelText("Track"), {
      target: { value: "tech" },
    });
    fireEvent.change(screen.getByLabelText(/^Title/), {
      target: { value: "  Edge sensors " },
    });
    fireEvent.change(screen.getByLabelText(/^One-line summary/), {
      target: { value: "Sensors at the edge" },
    });
    fireEvent.change(screen.getByLabelText("Division"), {
      target: { value: "Operations" },
    });
    fireEvent.change(screen.getByLabelText("Business owner"), {
      target: { value: "Free Text" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("INN-0042"));
    expect(createProject).toHaveBeenCalledWith({
      title: "Edge sensors",
      summary: "Sensors at the edge",
      method_key: "five-phase",
      track_key: "tech",
      division: "Operations",
      business_owner_name: "Free Text",
    });
  });

  it("sends the person id when a business owner is picked", async () => {
    searchPersonOptions.mockResolvedValue([
      {
        person_id: "per-1",
        name: "Pat Person",
        department: "IT",
        user_id: null,
      },
    ]);
    createProject.mockResolvedValue({ identifier: "INN-0043" });
    const onCreated = renderDialog();
    fireEvent.change(screen.getByLabelText(/^Title/), {
      target: { value: "T" },
    });
    fireEvent.change(screen.getByLabelText(/^One-line summary/), {
      target: { value: "S" },
    });
    fireEvent.change(screen.getByLabelText("Business owner"), {
      target: { value: "Pat" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /Pat Person/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(createProject).toHaveBeenCalledWith(
      expect.objectContaining({ business_owner_person_id: "per-1" }),
    );
    expect(createProject.mock.calls[0]?.[0]).not.toHaveProperty(
      "business_owner_name",
    );
  });

  it("shows the server error and stays open", async () => {
    createProject.mockRejectedValue(new Error("API error 422"));
    const onCreated = renderDialog();
    fireEvent.change(screen.getByLabelText(/^Title/), {
      target: { value: "T" },
    });
    fireEvent.change(screen.getByLabelText(/^One-line summary/), {
      target: { value: "S" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("API error 422");
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("says no process is published instead of showing the form", () => {
    auth.isAdmin = false;
    renderDialog([]);
    expect(screen.getByText("No process is published yet")).toBeVisible();
    expect(screen.queryByLabelText(/^Title/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Create project" })).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Open the Process page" }),
    ).toBeNull();
  });

  it("says the processes could not be loaded when loading them failed", () => {
    renderDialog([], true);
    expect(screen.getByText("The processes could not be loaded")).toBeVisible();
    expect(screen.queryByText("No process is published yet")).toBeNull();
    expect(screen.queryByLabelText(/^Title/)).toBeNull();
  });

  it("links admins to the Process page when no process is published", () => {
    auth.isAdmin = true;
    renderDialog([]);
    expect(
      screen.getByRole("link", { name: "Open the Process page" }),
    ).toHaveAttribute("href", "/manage/process");
  });

  it("shows an error for a field that is not on the form in the banner", async () => {
    renderDialog([{ key: "", name: "Unnamed" }]);
    fireEvent.change(screen.getByLabelText(/^Title/), {
      target: { value: "T" },
    });
    fireEvent.change(screen.getByLabelText(/^One-line summary/), {
      target: { value: "S" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose a process",
    );
    expect(createProject).not.toHaveBeenCalled();
  });
});
