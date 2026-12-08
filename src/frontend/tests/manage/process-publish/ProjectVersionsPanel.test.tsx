import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectVersionsPanel } from "../../../src/manage/process-publish/ProjectVersionsPanel";
import {
  breakingPreview,
  preview,
  versionDetail,
  waitingRef,
} from "./fixtures";

const api = vi.hoisted(() => ({
  listProjectVersions: vi.fn(),
  getMigrationPreview: vi.fn(),
  getPublishedVersion: vi.fn(),
  migrateVersion: vi.fn(),
  migrateProject: vi.fn(),
}));

vi.mock("../../../src/api/methods", () => api);

function ref(identifier: string, title: string) {
  return {
    identifier,
    title,
    status: "active",
    version: 1,
    phase_key: "old",
    phase_label: "Old",
    track_key: null,
    paths: {},
  };
}

const versions = [
  {
    version: 2,
    status: "published",
    current: true,
    running: 5,
    ended: 0,
    projects: [],
  },
  {
    version: 1,
    status: "retired",
    current: false,
    running: 2,
    ended: 1,
    projects: [ref("INN-1", "Alpha"), ref("INN-3", "Gamma")],
  },
];

function renderPanel(canMigrate = true) {
  render(
    <MemoryRouter>
      <ProjectVersionsPanel methodKey="m" canMigrate={canMigrate} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.listProjectVersions.mockResolvedValue(versions);
  api.getMigrationPreview.mockResolvedValue(
    preview({ would_move: ["INN-1"], waiting: [waitingRef("INN-3")] }),
  );
  api.getPublishedVersion.mockResolvedValue(
    versionDetail({ status: "published" }),
  );
});

describe("ProjectVersionsPanel", () => {
  it("lists earlier versions with identifiers and the reason", async () => {
    renderPanel();
    expect(await screen.findByText("Version 1")).toBeTruthy();
    expect(screen.getByText("2 running projects")).toBeTruthy();
    expect(screen.getByRole("link", { name: "INN-1" })).toBeTruthy();
    expect(
      await screen.findByText("Waiting for an open checkpoint, then upgraded"),
    ).toBeTruthy();
    expect(
      screen.getByText("Kept on this version (new projects only)"),
    ).toBeTruthy();
    expect(screen.queryByText("Version 2")).toBeNull();
  });

  it("hides the move buttons when migrating is not allowed", async () => {
    renderPanel(false);
    await screen.findByText("Version 1");
    expect(
      screen.queryByRole("button", { name: /Move to the current/ }),
    ).toBeNull();
  });

  it("says so when nothing runs on an earlier version", async () => {
    api.listProjectVersions.mockResolvedValue([versions[0]]);
    renderPanel();
    expect(
      await screen.findByText("All running projects use the current version."),
    ).toBeTruthy();
  });

  it("moves a whole compatible version without a mapping", async () => {
    api.migrateVersion.mockResolvedValue({
      to_version: 2,
      strategy: "upgrade",
      upgraded: ["INN-1"],
      migrated: [],
      waiting: ["INN-3"],
    });
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Move to the current version/,
      }),
    );
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(/no mapping is needed/);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Move projects" }),
    );
    await waitFor(() =>
      expect(api.migrateVersion).toHaveBeenCalledWith("m", 1, undefined),
    );
    expect(
      await within(dialog).findByText("1 project moved to version 2."),
    ).toBeTruthy();
  });

  it("needs a mapping for a breaking version and moves one project", async () => {
    api.getMigrationPreview.mockImplementation((_k: string, v: number) =>
      Promise.resolve(
        v === 1
          ? { ...breakingPreview, would_move: ["INN-1", "INN-2"] }
          : preview(),
      ),
    );
    api.migrateProject.mockResolvedValue({
      to_version: 2,
      strategy: "migrate",
      upgraded: [],
      migrated: ["INN-1"],
      waiting: [],
    });
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Move INN-1 to the current version",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    const move = await within(dialog).findByRole("button", {
      name: "Move projects",
    });
    expect(move).toBeDisabled();
    expect(within(dialog).queryByLabelText("New track for Slow")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("New phase for Old"), {
      target: { value: "build" },
    });
    expect(move).not.toBeDisabled();
    fireEvent.click(move);
    await waitFor(() =>
      expect(api.migrateProject).toHaveBeenCalledWith("m", "INN-1", {
        phases: { old: "build" },
      }),
    );
  });
});
