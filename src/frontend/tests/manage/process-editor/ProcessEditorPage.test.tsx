import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MethodDefinition,
  VersionDetail,
} from "../../../src/funnel/methodTypes";
import { ProcessEditorPage } from "../../../src/manage/process-editor/ProcessEditorPage";
import { ConfirmProvider } from "../../../src/shared/ConfirmDialog";
import bundled from "../../fixtures/five-phase-funnel.nodus-method.json";

const definition = bundled as unknown as MethodDefinition;

const api = vi.hoisted(() => ({
  getMethod: vi.fn(),
  getVersion: vi.fn(),
  listBindings: vi.fn(),
  listMethods: vi.fn(),
  validateMethod: vi.fn(),
  saveDraft: vi.fn(),
  importMethod: vi.fn(),
  getPublishPreview: vi.fn(),
  publishWithMigration: vi.fn(),
}));

vi.mock("../../../src/api/methods", () => api);

beforeAll(() => {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  class DOMMatrixStub {
    m22 = 1;
    constructor() {}
  }
  vi.stubGlobal("DOMMatrixReadOnly", DOMMatrixStub);
});

function version(over: Partial<VersionDetail> = {}): VersionDetail {
  return {
    id: "v1",
    version: 1,
    status: "published",
    label: null,
    change_summary: null,
    created_at: "2026-01-01T00:00:00Z",
    created_by_name: null,
    published_at: null,
    published_by_name: null,
    method_key: "five-phase-funnel",
    method_name: "Five-phase funnel",
    definition,
    issues: [],
    ...over,
  };
}

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={["/manage/process/five-phase-funnel/edit"]}>
      <ConfirmProvider>
        <Routes>
          <Route
            path="/manage/process/:key/edit"
            element={<ProcessEditorPage />}
          />
          <Route path="/manage/process" element={<p>Process page</p>} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.getMethod.mockResolvedValue({
    key: "five-phase-funnel",
    versions: [{ version: 1 }],
    draft_version: null,
    published_version: { version: 1 },
  });
  api.getVersion.mockResolvedValue(version());
  api.listBindings.mockResolvedValue([]);
  api.validateMethod.mockResolvedValue({
    issues: [],
    method_exists: true,
    comparison: { compatible: true, changes: [] },
  });
  api.saveDraft.mockResolvedValue(
    version({ id: "v2", version: 2, status: "draft" }),
  );
  api.getPublishPreview.mockResolvedValue({
    method_key: "five-phase-funnel",
    from_version: 1,
    to_version: 2,
    compatible: true,
    changes: [],
    running_by_version: [],
    candidates: 0,
    would_move: [],
    waiting: [],
    needs: { phases: [], tracks: [], paths: [] },
    fields_set_aside: [],
    strategy_required: false,
  });
  api.publishWithMigration.mockResolvedValue({
    ...version({ version: 2 }),
    migration: {
      to_version: 2,
      strategy: "upgrade",
      upgraded: [],
      migrated: [],
      waiting: [],
    },
  });
});

async function ready() {
  renderEditor();
  await screen.findByRole("heading", {
    level: 1,
    name: "Five-phase innovation funnel",
  });
}

async function outline() {
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "Outline" }));
  await screen.findByRole("tab", { name: /Flow/ });
}

describe("ProcessEditorPage", () => {
  it("opens in the diagram view with the palette and the checks", async () => {
    await ready();
    expect(screen.getByRole("button", { name: "Diagram" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      await screen.findByRole("group", { name: "Palette" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Method settings" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Checks" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Flow/ })).toBeNull();
  });

  it("selects the element of an issue from the checks strip", async () => {
    api.validateMethod.mockResolvedValue({
      issues: [
        {
          severity: "error",
          code: "checkpoint_no_authority",
          message: "Checkpoint needs an authority",
          path: "phases.0.checkpoints.0",
        },
      ],
      method_exists: true,
      comparison: null,
    });
    await ready();
    const strip = await screen.findByRole("region", { name: "Checks" });
    fireEvent.click(within(strip).getByRole("button", { name: /Checks/ }));
    fireEvent.click(
      await within(strip).findByRole("button", {
        name: /Checkpoint needs an authority/,
      }),
    );
    const side = document.querySelector("[data-editor-panel]") as HTMLElement;
    await waitFor(() =>
      expect(
        (within(side).getByLabelText("Checkpoint label") as HTMLInputElement)
          .value,
      ).toBe("Ideation decision"),
    );
    expect(screen.getByRole("img", { name: "1 error" })).toBeInTheDocument();
  });

  it("renders the bundled method and its tabs", async () => {
    await outline();
    expect(
      screen.getByRole("heading", { name: "Five-phase innovation funnel" }),
    ).toBeTruthy();
    for (const name of [
      "Overview",
      "Self-assessments",
      "Fields",
      "Roles and RACI",
      "Authorities",
      "Tracks and paths",
      "Intake",
      "Settings",
    ]) {
      expect(screen.getByRole("tab", { name })).toBeTruthy();
    }
    expect(screen.getByRole("link", { name: /Back to Manage/ })).toBeTruthy();
    expect(
      screen.getByText(/Based on version 1. No changes yet./),
    ).toBeTruthy();
    await waitFor(() => expect(api.validateMethod).toHaveBeenCalled());
  });

  it("marks an edit as unsaved and saves the draft", async () => {
    await outline();
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Renamed funnel" },
    });
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled());
    const [key, def] = api.saveDraft.mock.calls[0] as [
      string,
      MethodDefinition,
    ];
    expect(key).toBe("five-phase-funnel");
    expect(def.meta.name).toBe("Renamed funnel");
    await screen.findAllByText(/Draft version 2 saved/);
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });

  it("undoes an edit", async () => {
    await outline();
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Other" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
      "Five-phase innovation funnel",
    );
  });

  it("undoes an edit of a field example", async () => {
    await outline();
    fireEvent.click(screen.getByRole("tab", { name: "Fields" }));
    fireEvent.click(screen.getByRole("button", { name: /^Division/ }));
    const input = () =>
      screen.getAllByLabelText(
        "Example (shown as placeholder)",
      )[0] as HTMLInputElement;
    fireEvent.change(input(), { target: { value: "Division A" } });
    expect(input().value).toBe("Division A");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(input().value).toBe("");
  });

  it("shows validation issues and jumps to the element", async () => {
    api.validateMethod.mockResolvedValue({
      issues: [
        {
          severity: "error",
          code: "checkpoint_no_authority",
          message: "Checkpoint needs an authority",
          path: "phases.0.checkpoints.0",
        },
      ],
      method_exists: true,
      comparison: null,
    });
    await outline();
    const button = await screen.findByRole("button", {
      name: /Checkpoint needs an authority/,
    });
    fireEvent.click(button);
    await waitFor(() =>
      expect(screen.getByLabelText("Checkpoint label")).toBeTruthy(),
    );
    expect(
      document.querySelector('[data-path="phases.0.checkpoints.0"]'),
    ).toBeTruthy();
    expect(
      screen.getAllByRole("img", { name: "Has errors" }).length,
    ).toBeGreaterThan(0);
  });

  it("blocks publishing while there are errors", async () => {
    api.validateMethod.mockResolvedValue({
      issues: [
        { severity: "error", code: "x", message: "Broken", path: "phases.0" },
      ],
      method_exists: true,
      comparison: null,
    });
    await ready();
    await screen.findByText(/Publishing is blocked/);
    expect(
      (screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("warns about breaking changes and publishes with a summary", async () => {
    api.validateMethod.mockResolvedValue({
      issues: [],
      method_exists: true,
      comparison: {
        compatible: false,
        changes: [
          {
            kind: "x",
            path: "p",
            breaking: true,
            message: "A phase was removed",
          },
        ],
      },
    });
    await ready();
    await screen.findAllByText(/breaking changes/i);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(
      "Publishing makes this version the one new projects start on.",
    );
    fireEvent.change(within(dialog).getByLabelText(/Change summary/), {
      target: { value: "Rework" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(api.publishWithMigration).toHaveBeenCalledWith(
        "five-phase-funnel",
        2,
        { change_summary: "Rework" },
      ),
    );
  });

  it("confirms before removing and cleans up", async () => {
    await outline();
    fireEvent.click(
      screen.getByRole("button", { name: /Remove phase Exploration/ }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Remove "Exploration"/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Remove phase Exploration/ }),
      ).toBeNull(),
    );
  });

  it("runs the dry run", async () => {
    await ready();
    fireEvent.click(
      screen.getByRole("button", { name: "Try as project lead" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Start the dry run" }),
    );
    expect(
      (await screen.findAllByText(/Ideation decision/)).length,
    ).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Go to Exploration" }));
    expect(await screen.findByText(/moves to Exploration/)).toBeTruthy();
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it("treats a help-only edit as a change and omits blank help", async () => {
    await outline();
    fireEvent.click(
      screen.getByRole("button", { name: /Explanation \(shown on demand\)/ }),
    );
    fireEvent.change(
      screen.getAllByLabelText("Explanation (shown on demand)")[0]!,
      {
        target: { value: "Start with a **question**." },
      },
    );
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    expect(screen.getByText("Help: 4 words")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled());
    const [, saved] = api.saveDraft.mock.calls[0] as [string, MethodDefinition];
    expect(saved.phases[0]?.help).toBe("Start with a **question**.");

    fireEvent.change(
      screen.getAllByLabelText("Explanation (shown on demand)")[0]!,
      {
        target: { value: "  " },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(2));
    const [, blank] = api.saveDraft.mock.calls[1] as [string, MethodDefinition];
    expect("help" in (blank.phases[0] ?? {})).toBe(false);
  });

  it("edits the overview and note, and jumps to the first step without help", async () => {
    const bare = structuredClone(definition);
    for (const phase of bare.phases) {
      delete phase.help;
      for (const step of phase.steps ?? []) delete step.help;
    }
    api.getVersion.mockResolvedValue(version({ definition: bare }));
    await outline();
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    fireEvent.change(screen.getByLabelText("Overview of the process"), {
      target: { value: "How it works" },
    });
    fireEvent.change(
      screen.getByLabelText("Note for editors (never shown on project pages)"),
      { target: { value: "Internal" } },
    );
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    expect(screen.getByText(/Help written for \d+ of \d+ steps/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Go to the first step without help" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("tab", { name: "Flow" }).getAttribute("aria-selected"),
      ).toBe("true"),
    );
    expect(
      screen.getAllByLabelText("Explanation (shown on demand)").length,
    ).toBeGreaterThan(0);
  });

  it("shows an unsupported help warning with a human location", async () => {
    api.validateMethod.mockResolvedValue({
      issues: [
        {
          severity: "warning",
          code: "help_unsupported_content",
          message: "This help text has raw HTML, which is not shown.",
          path: "phases.0.help",
        },
      ],
      method_exists: true,
      comparison: null,
    });
    await outline();
    const button = await screen.findByRole("button", {
      name: /raw HTML, which is not shown/,
    });
    const where = within(button).getByText(/^Phase 1 /);
    expect(where.getAttribute("title")).toBe("phases.0.help");
    expect(where.textContent).toMatch(/help text$/);
  });
});
