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
  publishVersion: vi.fn(),
  listBindings: vi.fn(),
  saveBindings: vi.fn(),
  listTeams: vi.fn(),
}));

vi.mock("../../src/api/methods", () => ({
  listMethods: api.listMethods,
  getMethod: api.getMethod,
  getVersion: api.getVersion,
  exportVersion: api.exportVersion,
  validateMethod: api.validateMethod,
  importMethod: api.importMethod,
  deleteDraft: api.deleteDraft,
  publishVersion: api.publishVersion,
  listBindings: api.listBindings,
  saveBindings: api.saveBindings,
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
    const table = await screen.findByRole("grid", { name: "Methods" });
    expect(within(table).getByText("five-phase-funnel")).toBeInTheDocument();
    expect(within(table).getByText("Version 1")).toBeInTheDocument();
    expect(within(table).getByText("Version 2")).toBeInTheDocument();
    expect(within(table).getByText("3")).toBeInTheDocument();
  });

  it("shows the Methods heading only once", async () => {
    setup();
    renderPage();
    await screen.findByRole("grid", { name: "Methods" });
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

  it("publishes a draft with a change summary", async () => {
    setup();
    api.publishVersion.mockResolvedValue(versionDetail(draft));
    renderPage();
    fireEvent.click(await screen.findByText("Five-phase funnel"));
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    fireEvent.change(await screen.findByLabelText(/Change summary/), {
      target: { value: "New gate" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    await waitFor(() =>
      expect(api.publishVersion).toHaveBeenCalledWith(
        "five-phase-funnel",
        2,
        "New gate",
      ),
    );
  });

  it("shows the server issues on a 409", async () => {
    setup();
    api.publishVersion.mockRejectedValue(
      new ApiError(409, "conflict", {
        detail: "The draft has errors.",
        issues: [
          {
            severity: "error",
            code: "x",
            message: "Server says no",
            path: "phases.0",
          },
        ],
      }),
    );
    renderPage();
    fireEvent.click(await screen.findByText("Five-phase funnel"));
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    expect(await screen.findByText("Server says no")).toBeInTheDocument();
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
    fireEvent.change(screen.getByLabelText("Method file"), {
      target: { files: [file] },
    });
    expect(
      await screen.findByText(/replaces the draft of the existing method/),
    ).toBeInTheDocument();
    expect(screen.getByText("Watch out")).toBeInTheDocument();
    expect(screen.getByText("Phase removed")).toBeInTheDocument();
    expect(screen.getAllByText("Breaking")).toHaveLength(2);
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
    fireEvent.change(screen.getByLabelText("Method file"), {
      target: { files: [file] },
    });
    expect(await screen.findByText(/larger than 512 KB/)).toBeInTheDocument();
    expect(api.validateMethod).not.toHaveBeenCalled();
  });
});
