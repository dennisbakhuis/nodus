import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../src/api/client";
import { PublishDialog } from "../../../src/manage/process-publish/PublishDialog";
import {
  breakingPreview,
  preview,
  versionDetail,
  waitingRef,
} from "./fixtures";

const api = vi.hoisted(() => ({
  getPublishPreview: vi.fn(),
  getVersion: vi.fn(),
  publishWithMigration: vi.fn(),
}));

vi.mock("../../../src/api/methods", () => api);

const published = {
  ...versionDetail({ status: "published" }),
  migration: {
    to_version: 2,
    strategy: "upgrade" as const,
    upgraded: ["INN-1", "INN-2"],
    migrated: [],
    waiting: ["INN-3"],
  },
};

function renderDialog(onPublished = vi.fn(), onClose = vi.fn()) {
  render(
    <MemoryRouter>
      <PublishDialog
        open
        onClose={onClose}
        methodKey="m"
        version={2}
        onPublished={onPublished}
      />
    </MemoryRouter>,
  );
  return { onPublished, onClose };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.getVersion.mockResolvedValue(versionDetail());
  api.getPublishPreview.mockResolvedValue(preview());
});

describe("PublishDialog", () => {
  it("blocks publishing and lists the errors", async () => {
    api.getVersion.mockResolvedValue(
      versionDetail({
        issues: [
          {
            severity: "error",
            code: "x",
            message: "Phase has no steps",
            path: "phases.0",
          },
        ],
      }),
    );
    renderDialog();
    expect(await screen.findByText("Phase has no steps")).toBeTruthy();
    expect(screen.getByText(/Publishing is blocked/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  });

  it("shows a compatible change and publishes with a summary", async () => {
    api.getPublishPreview.mockResolvedValue(
      preview({
        changes: [
          {
            kind: "label",
            path: "p",
            breaking: false,
            message: "Label changed",
          },
        ],
        waiting: [waitingRef("INN-3")],
      }),
    );
    api.publishWithMigration.mockResolvedValue(published);
    const { onPublished } = renderDialog();
    await screen.findByText("Label changed");
    expect(
      screen.getByText("2 running projects will be upgraded automatically."),
    ).toBeTruthy();
    const link = screen.getByRole("link", { name: "INN-3" });
    expect(link.getAttribute("href")).toBe("/projects/INN-3");
    fireEvent.change(screen.getByLabelText(/Change summary/), {
      target: { value: "Tidy" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(api.publishWithMigration).toHaveBeenCalledWith("m", 2, {
        change_summary: "Tidy",
      }),
    );
    expect(await screen.findByText("2 projects upgraded")).toBeTruthy();
    expect(
      screen.getByText(
        "1 project will be upgraded when the open checkpoint closes",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onPublished).toHaveBeenCalledWith(published);
  });

  it("publishes a breaking change for new projects only", async () => {
    api.getPublishPreview.mockResolvedValue(breakingPreview);
    api.publishWithMigration.mockResolvedValue({
      ...published,
      migration: { ...published.migration, strategy: "new_projects_only" },
    });
    renderDialog();
    await screen.findByText("Phase Old was removed");
    const publish = screen.getByRole("button", { name: "Publish" });
    expect(publish).toBeDisabled();
    fireEvent.click(
      screen.getByLabelText(/Only new projects use this version/),
    );
    expect(publish).not.toBeDisabled();
    fireEvent.click(publish);
    await waitFor(() =>
      expect(api.publishWithMigration).toHaveBeenCalledWith("m", 2, {
        strategy: "new_projects_only",
      }),
    );
  });

  it("validates the mapping and sends it when migrating", async () => {
    api.getPublishPreview.mockResolvedValue(breakingPreview);
    api.publishWithMigration.mockResolvedValue({
      ...published,
      migration: {
        ...published.migration,
        strategy: "migrate",
        migrated: ["INN-1", "INN-2"],
        upgraded: [],
      },
    });
    renderDialog();
    await screen.findByText("Phase Old was removed");
    fireEvent.click(screen.getByLabelText(/Move running projects/));
    const publish = screen.getByRole("button", {
      name: "Publish and migrate",
    });
    expect(publish).toBeDisabled();
    const still = screen.getByRole("list", { name: "Still to choose" });
    expect(within(still).getAllByRole("listitem")).toHaveLength(3);
    expect(
      screen.getByText(
        "2 projects move; 1 stays on version 1 until their open checkpoint closes; stopped and completed projects are never moved",
      ),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("New phase for Old"), {
      target: { value: "idea" },
    });
    fireEvent.change(screen.getByLabelText("New track for Slow"), {
      target: { value: "__clear__" },
    });
    expect(publish).toBeDisabled();
    fireEvent.change(screen.getByLabelText("New path for Heavy"), {
      target: { value: "lean" },
    });
    expect(publish).not.toBeDisabled();
    fireEvent.click(publish);
    await waitFor(() =>
      expect(api.publishWithMigration).toHaveBeenCalledWith("m", 2, {
        strategy: "migrate",
        mapping: {
          phases: { old: "idea" },
          tracks: { slow: null },
          paths: { heavy: "lean" },
        },
      }),
    );
    expect(await screen.findByText("2 projects migrated")).toBeTruthy();
  });

  it("returns to the choice when the server asks for a strategy", async () => {
    api.publishWithMigration.mockRejectedValue(
      new ApiError(409, "conflict", {
        detail: "Strategy required",
        code: "strategy_required",
        preview: breakingPreview,
      }),
    );
    renderDialog();
    await screen.findByRole("button", { name: "Publish" });
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(
      await screen.findByText(/Choose what happens to them before publishing/),
    ).toBeTruthy();
    expect(screen.getByLabelText(/Only new projects/)).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();
  });

  it("shows what the server says is missing on a 422", async () => {
    api.getPublishPreview.mockResolvedValue(breakingPreview);
    api.publishWithMigration.mockRejectedValue(
      new ApiError(422, "invalid", {
        detail: "The mapping is incomplete.",
        code: "mapping_incomplete",
        missing: { phases: [], tracks: [], paths: [] },
        invalid: ["Target phase nope does not exist"],
      }),
    );
    renderDialog();
    await screen.findByText("Phase Old was removed");
    fireEvent.click(screen.getByLabelText(/Move running projects/));
    fireEvent.change(screen.getByLabelText("New phase for Old"), {
      target: { value: "idea" },
    });
    fireEvent.change(screen.getByLabelText("New track for Slow"), {
      target: { value: "fast" },
    });
    fireEvent.change(screen.getByLabelText("New path for Heavy"), {
      target: { value: "lean" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Publish and migrate" }),
    );
    expect(
      await screen.findByText("Target phase nope does not exist"),
    ).toBeTruthy();
    expect(screen.getByText("The mapping is incomplete.")).toBeTruthy();
  });

  it("shows the issues of a 409 with error issues", async () => {
    api.publishWithMigration.mockRejectedValue(
      new ApiError(409, "conflict", {
        detail: "The draft has errors.",
        issues: [
          {
            severity: "error",
            code: "x",
            message: "Server says no",
            path: "p",
          },
        ],
      }),
    );
    renderDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Server says no")).toBeTruthy();
    expect(screen.getByText("The draft has errors.")).toBeTruthy();
  });
});
