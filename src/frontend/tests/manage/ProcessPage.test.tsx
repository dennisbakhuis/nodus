import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProcessPage } from "../../src/manage/ProcessPage";
import { ConfirmProvider } from "../../src/shared/ConfirmDialog";
import { ApiError } from "../../src/api/client";
import type {
  Binding,
  MethodDefinition,
  MethodDetail,
  MethodSummary,
  MigrationPreview,
  VersionDetail,
  VersionSummary,
} from "../../src/funnel/methodTypes";
import bundled from "../fixtures/five-phase-funnel.nodus-method.json";

const definition = bundled as unknown as MethodDefinition;

const api = vi.hoisted(() => ({
  listMethods: vi.fn(),
  getMethod: vi.fn(),
  getVersion: vi.fn(),
  exportVersion: vi.fn(),
  validateMethod: vi.fn(),
  importMethod: vi.fn(),
  deleteDraft: vi.fn(),
  getPublishPreview: vi.fn(),
  publishWithMigration: vi.fn(),
  listProjectVersions: vi.fn(),
  getMigrationPreview: vi.fn(),
  getPublishedVersion: vi.fn(),
  migrateVersion: vi.fn(),
  migrateProject: vi.fn(),
  listBindings: vi.fn(),
  saveBindings: vi.fn(),
  listTeams: vi.fn(),
  archiveMethod: vi.fn(),
  restoreMethod: vi.fn(),
  deleteMethod: vi.fn(),
}));

vi.mock("../../src/api/methods", () => ({
  listMethods: api.listMethods,
  getMethod: api.getMethod,
  getVersion: api.getVersion,
  exportVersion: api.exportVersion,
  validateMethod: api.validateMethod,
  importMethod: api.importMethod,
  deleteDraft: api.deleteDraft,
  getPublishPreview: api.getPublishPreview,
  publishWithMigration: api.publishWithMigration,
  listProjectVersions: api.listProjectVersions,
  getMigrationPreview: api.getMigrationPreview,
  getPublishedVersion: api.getPublishedVersion,
  migrateVersion: api.migrateVersion,
  migrateProject: api.migrateProject,
  listBindings: api.listBindings,
  saveBindings: api.saveBindings,
  archiveMethod: api.archiveMethod,
  restoreMethod: api.restoreMethod,
  deleteMethod: api.deleteMethod,
}));
vi.mock("../../src/api/teams", () => ({ listTeams: api.listTeams }));

function summary(over: Partial<VersionSummary> = {}): VersionSummary {
  return {
    id: "v1",
    version: 1,
    status: "published",
    label: null,
    change_summary: "First",
    created_at: "2026-01-01T00:00:00Z",
    created_by_name: "Ann",
    published_at: "2026-01-02T00:00:00Z",
    published_by_name: "Ann",
    ...over,
  };
}

const draft = summary({ id: "v2", version: 2, status: "draft" });
const method: MethodSummary = {
  id: "m1",
  key: "five-phase-funnel",
  name: "Five-phase funnel",
  description: "Generic",
  published_version: summary(),
  draft_version: draft,
  version_count: 2,
  project_count: 3,
};
const compatiblePreview: MigrationPreview = {
  method_key: "five-phase-funnel",
  from_version: 1,
  to_version: 2,
  compatible: true,
  changes: [],
  running_by_version: [{ version: 1, count: 1 }],
  candidates: 1,
  would_move: ["INN-1"],
  waiting: [],
  needs: { phases: [], tracks: [], paths: [] },
  fields_set_aside: [],
  strategy_required: false,
};
const detail: MethodDetail = { ...method, versions: [draft, summary()] };

function versionDetail(
  v: VersionSummary,
  issues: VersionDetail["issues"] = [],
): VersionDetail {
  return {
    ...v,
    method_key: method.key,
    method_name: method.name,
    definition,
    issues,
  };
}

const bindings: Binding[] = [
  {
    authority_key: "board",
    label: "Decision board",
    kind: "team",
    team_id: null,
    team_name: null,
  },
  {
    authority_key: "lead",
    label: "Project lead",
    kind: "role",
    team_id: null,
    team_name: null,
  },
];

function renderPage() {
  return render(
    <MemoryRouter>
      <ConfirmProvider>
        <ProcessPage />
      </ConfirmProvider>
    </MemoryRouter>,
  );
}

function setup(draftIssues: VersionDetail["issues"] = []) {
  api.listMethods.mockResolvedValue([method]);
  api.getMethod.mockResolvedValue(detail);
  api.getVersion.mockImplementation((_k: string, n: number) =>
    Promise.resolve(
      n === 2 ? versionDetail(draft, draftIssues) : versionDetail(summary()),
    ),
  );
  api.listBindings.mockResolvedValue(bindings);
  api.listTeams.mockResolvedValue([
    {
      id: "t1",
      key: "board",
      name: "Board team",
      description: null,
      members: [],
    },
  ]);
}

async function openMethod() {
  renderPage();
  const row = await screen.findByText("Five-phase funnel");
  fireEvent.click(row);
  await screen.findByRole("button", { name: "Export" });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("ProcessPage", () => {
  it("lists methods with published version, draft and project count", async () => {
    setup();
    renderPage();
    const table = await screen.findByRole("table", { name: "Methods" });
    expect(
      within(table).getByText("Published, draft open"),
    ).toBeInTheDocument();
    expect(within(table).getByText("Version 1")).toBeInTheDocument();
    expect(within(table).getByText("Version 2")).toBeInTheDocument();
    expect(within(table).getByText("3")).toBeInTheDocument();
  });

  it("highlights the opened row and puts the detail under the table", async () => {
    setup();
    await openMethod();
    const row = within(screen.getByRole("table", { name: "Methods" }))
      .getByText("Five-phase funnel")
      .closest("tr");
    expect(row?.getAttribute("aria-selected")).toBe("true");
    const detailSection = screen.getByRole("region", {
      name: "Selected method",
    });
    expect(
      screen
        .getByRole("table", { name: "Methods" })
        .compareDocumentPosition(detailSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByLabelText("Method file")).toBeNull();
  });

  it("opens the editor from the Edit button of a row", async () => {
    setup();
    renderPage();
    await screen.findByText("Five-phase funnel");
    expect(
      screen.getByRole("button", { name: "Edit Five-phase funnel" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Open Five-phase funnel" }),
    ).toBeTruthy();
  });

  it("shows the Methods heading only once", async () => {
    setup();
    renderPage();
    await screen.findByRole("table", { name: "Methods" });
    expect(screen.getAllByText("Methods")).toHaveLength(1);
  });

  it("disables publish while the draft has errors", async () => {
    setup([
      {
        severity: "error",
        code: "no_phases",
        message: "The method has no phases.",
        path: "phases",
      },
    ]);
    renderPage();
    fireEvent.click(await screen.findByText("Five-phase funnel"));
    await screen.findByText("The method has no phases.");
    const publish = await screen.findByRole("button", { name: "Publish" });
    expect(publish).toBeDisabled();
    expect(screen.getByText(/before publishing/)).toBeInTheDocument();
  });

  it("publishes a draft through the publish dialog", async () => {
    setup();
    api.getPublishPreview.mockResolvedValue(compatiblePreview);
    api.publishWithMigration.mockResolvedValue({
      ...versionDetail(draft),
      migration: {
        to_version: 2,
        strategy: "upgrade",
        upgraded: ["INN-1"],
        migrated: [],
        waiting: [],
      },
    });
    renderPage();
    fireEvent.click(await screen.findByText("Five-phase funnel"));
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(/will be upgraded automatically/);
    fireEvent.change(within(dialog).getByLabelText(/Change summary/), {
      target: { value: "New gate" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(api.publishWithMigration).toHaveBeenCalledWith(
        "five-phase-funnel",
        2,
        { change_summary: "New gate" },
      ),
    );
    await within(dialog).findByText("1 project upgraded");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(await screen.findByText("Version 2 is published.")).toBeTruthy();
  });

  it("shows the projects per version and the older versions panel", async () => {
    setup();
    const withProjects = {
      ...detail,
      projects_by_version: [
        { version: 1, count: 3, running: 2 },
        { version: 2, count: 0, running: 0 },
      ],
    };
    api.getMethod.mockResolvedValue({
      ...withProjects,
      published_version: draft,
      versions: [
        { ...draft, status: "published" },
        summary({ status: "retired" }),
      ],
    });
    api.listProjectVersions.mockResolvedValue([
      {
        version: 1,
        status: "retired",
        current: false,
        running: 2,
        ended: 1,
        projects: [],
      },
    ]);
    renderPage();
    fireEvent.click(await screen.findByText("Five-phase funnel"));
    expect(await screen.findByText("3 (2 running)")).toBeTruthy();
    expect(await screen.findByText("2 running projects")).toBeTruthy();
    expect(api.listProjectVersions).toHaveBeenCalledWith("five-phase-funnel");
  });

  it("saves bindings for team authorities only", async () => {
    setup();
    api.saveBindings.mockResolvedValue([
      { ...bindings[0], team_id: "t1", team_name: "Board team" },
      bindings[1],
    ]);
    await openMethod();
    expect(screen.getByText("Filled per project")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Team for Decision board"), {
      target: { value: "t1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.saveBindings).toHaveBeenCalledWith("five-phase-funnel", [
        { authority_key: "board", team_id: "t1" },
      ]),
    );
  });

  it("previews an import and imports it as a draft", async () => {
    setup();
    api.validateMethod.mockResolvedValue({
      issues: [
        {
          severity: "warning",
          code: "w",
          message: "Watch out",
          path: "phases.1",
        },
      ],
      method_exists: true,
      comparison: {
        compatible: false,
        changes: [
          {
            kind: "phase_removed",
            path: "phases.x",
            breaking: true,
            message: "Phase removed",
          },
        ],
      },
    });
    api.importMethod.mockResolvedValue(versionDetail(draft));
    renderPage();
    await screen.findByText("Five-phase funnel");
    const file = new File([JSON.stringify(definition)], "m.json", {
      type: "application/json",
    });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    fireEvent.change(screen.getByLabelText("Method file"), {
      target: { files: [file] },
    });
    expect(
      await screen.findByText(/replaces the draft of the existing method/),
    ).toBeInTheDocument();
    expect(screen.getByText("Watch out")).toBeInTheDocument();
    expect(screen.getByText("Phase removed")).toBeInTheDocument();
    expect(
      screen.getByText("Needs a choice for running projects"),
    ).toBeTruthy();
    expect(screen.getByText("Phase x")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Import as draft" }));
    await waitFor(() => expect(api.importMethod).toHaveBeenCalled());
  });

  it("lists schema errors from a 422", async () => {
    setup();
    api.validateMethod.mockRejectedValue(
      new ApiError(422, "bad", {
        detail: [{ path: "meta.key", message: "Key is required" }],
      }),
    );
    renderPage();
    await screen.findByText("Five-phase funnel");
    const file = new File(["{}"], "m.json");
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    fireEvent.change(screen.getByLabelText("Method file"), {
      target: { files: [file] },
    });
    expect(await screen.findByText("Key is required")).toBeInTheDocument();
  });

  it("refuses files over 512 KB without calling the API", async () => {
    setup();
    renderPage();
    await screen.findByText("Five-phase funnel");
    const file = new File(["x".repeat(512 * 1024 + 1)], "big.json");
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    fireEvent.change(screen.getByLabelText("Method file"), {
      target: { files: [file] },
    });
    expect(await screen.findByText(/larger than 512 KB/)).toBeInTheDocument();
    expect(api.validateMethod).not.toHaveBeenCalled();
  });

  it("offers only archiving for a method that is in use", async () => {
    setup();
    api.archiveMethod.mockResolvedValue(detail);
    await openMethod();
    const section = screen.getByRole("region", {
      name: "Archive or delete this method",
    });
    expect(
      within(section).getByText(/has 3 projects, so it cannot be deleted/),
    ).toBeInTheDocument();
    expect(
      within(section).queryByRole("button", { name: "Delete method" }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(section).getByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/can no longer start on it/),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive" }));
    await waitFor(() =>
      expect(api.archiveMethod).toHaveBeenCalledWith("five-phase-funnel"),
    );
    expect(
      await screen.findByText("Five-phase funnel is archived."),
    ).toBeInTheDocument();
  });

  it("deletes an unused method after a confirmation", async () => {
    setup();
    const unused = { ...detail, project_count: 0, proposal_count: 0 };
    api.listMethods.mockResolvedValue([unused]);
    api.getMethod.mockResolvedValue(unused);
    api.deleteMethod.mockResolvedValue(undefined);
    await openMethod();
    fireEvent.click(screen.getByRole("button", { name: "Delete method" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/2 versions and its team bindings/),
    ).toBeInTheDocument();
    api.listMethods.mockResolvedValue([]);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete method" }),
    );
    await waitFor(() =>
      expect(api.deleteMethod).toHaveBeenCalledWith("five-phase-funnel"),
    );
    expect(
      await screen.findByText("Five-phase funnel is deleted."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Selected method" }),
    ).not.toBeInTheDocument();
  });

  it("keeps a proposal from allowing a delete", async () => {
    setup();
    const proposed = { ...detail, project_count: 0, proposal_count: 1 };
    api.listMethods.mockResolvedValue([proposed]);
    api.getMethod.mockResolvedValue(proposed);
    await openMethod();
    expect(
      screen.getByText(/has 1 proposal, so it cannot be deleted/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete method" }),
    ).not.toBeInTheDocument();
  });

  it("hides archived methods until asked and restores one", async () => {
    setup();
    const gone = { ...detail, archived_at: "2026-12-01T00:00:00Z" };
    api.listMethods.mockResolvedValue([gone]);
    api.getMethod.mockResolvedValue(gone);
    api.restoreMethod.mockResolvedValue(detail);
    renderPage();
    const toggle = await screen.findByLabelText("Show archived (1)");
    expect(api.listMethods).toHaveBeenCalledWith({ includeArchived: true });
    expect(screen.queryByText("Five-phase funnel")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    const table = screen.getByRole("table", { name: "Methods" });
    expect(within(table).getByText("Archived")).toBeInTheDocument();
    expect(
      within(table).queryByRole("button", { name: "Edit Five-phase funnel" }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(table).getByText("Five-phase funnel"));
    await screen.findByRole("button", { name: "Export" });
    expect(screen.getByText(/^Archived on /)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Publish" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() =>
      expect(api.restoreMethod).toHaveBeenCalledWith("five-phase-funnel"),
    );
    expect(
      await screen.findByText("Five-phase funnel is restored."),
    ).toBeInTheDocument();
  });
});
