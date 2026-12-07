import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/api/client";
import { hashHelpText } from "../../src/help/helpHash";
import { loadHelpContent } from "../../src/help/loadHelpContent";
import { HelpPagesPage } from "../../src/manage/HelpPagesPage";
import { ConfirmProvider } from "../../src/shared/ConfirmDialog";

const mocks = vi.hoisted(() => ({
  getHelpPage: vi.fn(),
  listHelpPages: vi.fn(),
  saveHelpPage: vi.fn(),
  resetHelpPage: vi.fn(),
  listHelpRevisions: vi.fn(),
  restoreHelpRevision: vi.fn(),
}));

vi.mock("../../src/api/helpPages", async () => {
  const actual = await vi.importActual<
    typeof import("../../src/api/helpPages")
  >("../../src/api/helpPages");
  return { ...actual, ...mocks };
});

const bundledRadar = loadHelpContent("radar");

function page(markdown: string | null, over = {}) {
  return {
    slug: "radar",
    markdown,
    base_hash: markdown ? "old" : null,
    updated_at: markdown ? "2026-12-03T10:00:00Z" : null,
    updated_by_name: markdown ? "Ann Ash" : null,
    ...over,
  };
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ConfirmProvider>
        <Routes>
          <Route path="/manage/help/*" element={<HelpPagesPage />} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>,
  );
}

describe("Help pages list", () => {
  beforeEach(() => vi.clearAllMocks());

  it("groups pages and shows status chips and the changed-default warning", async () => {
    const goodHash = await hashHelpText(loadHelpContent("tree"));
    mocks.listHelpPages.mockResolvedValue([
      {
        slug: "radar",
        updated_at: "2026-12-03T10:00:00Z",
        updated_by_name: "Ann Ash",
        base_hash: "stale",
        size: 10,
      },
      {
        slug: "tree",
        updated_at: "2026-12-04T10:00:00Z",
        updated_by_name: "Bob Birch",
        base_hash: goodHash,
        size: 10,
      },
    ]);
    renderAt("/manage/help");
    for (const name of ["Radar", "Projects", "Manage", "Guide"]) {
      expect(await screen.findByRole("group", { name })).toBeInTheDocument();
    }
    const radarGroup = screen.getByRole("group", { name: "Radar" });
    const radarRow = within(radarGroup)
      .getByRole("link", { name: "Radar view" })
      .closest("li")!;
    expect(within(radarRow).getByText("Edited")).toBeInTheDocument();
    expect(within(radarRow).getByText(/by Ann Ash on 3 Dec 2026/)).toBeTruthy();
    await waitFor(() =>
      expect(
        within(radarRow).getByText("Default changed since your edit"),
      ).toBeInTheDocument(),
    );
    const treeRow = within(radarGroup)
      .getByRole("link", { name: "Tree view" })
      .closest("li")!;
    expect(within(treeRow).getByText("Edited")).toBeInTheDocument();
    expect(within(treeRow).queryByText(/Default changed/)).toBeNull();
    const listRow = within(radarGroup)
      .getByRole("link", { name: "Technology list" })
      .closest("li")!;
    expect(within(listRow).getByText("Default")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Go to Manage, Process/ }),
    ).toHaveAttribute("href", "/manage/process");
  });
});

describe("Help page editor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listHelpRevisions.mockResolvedValue([]);
  });

  it("saves with the hash of the default and the expected timestamp", async () => {
    mocks.getHelpPage.mockResolvedValue(page("# Mine"));
    mocks.saveHelpPage.mockResolvedValue(page("# Mine!"));
    const user = userEvent.setup();
    renderAt("/manage/help/radar");
    const area = await screen.findByLabelText("Help text");
    expect(area).toHaveValue("# Mine");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(area, "!");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.saveHelpPage).toHaveBeenCalled());
    expect(mocks.saveHelpPage).toHaveBeenCalledWith("radar", {
      markdown: "# Mine!",
      base_hash: await hashHelpText(bundledRadar),
      expected_updated_at: "2026-12-03T10:00:00Z",
    });
    expect(await screen.findByText(/Saved\. Readers see/)).toBeTruthy();
  });

  it("fills the editor with the default when there is no override", async () => {
    mocks.getHelpPage.mockResolvedValue(page(null));
    renderAt("/manage/help/radar");
    expect(await screen.findByLabelText("Help text")).toHaveValue(bundledRadar);
    expect(
      screen.getByRole("button", { name: "Reset to default" }),
    ).toBeDisabled();
  });

  it("resets after an in-page confirmation", async () => {
    mocks.getHelpPage.mockResolvedValue(page("# Mine"));
    mocks.resetHelpPage.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderAt("/manage/help/radar");
    await screen.findByLabelText("Help text");
    await user.click(screen.getByRole("button", { name: "Reset to default" }));
    expect(mocks.resetHelpPage).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Reset page" }));
    await waitFor(() =>
      expect(mocks.resetHelpPage).toHaveBeenCalledWith("radar"),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Help text")).toHaveValue(bundledRadar),
    );
  });

  it("lets the admin load the other version after a conflict", async () => {
    mocks.getHelpPage.mockResolvedValue(page("# Mine"));
    mocks.saveHelpPage.mockRejectedValueOnce(
      new ApiError(409, "conflict", {
        detail: "changed",
        code: "help_page_conflict",
        page: page("# Theirs", {
          updated_by_name: "Bob Birch",
          updated_at: "2026-12-05T10:00:00Z",
        }),
      }),
    );
    const user = userEvent.setup();
    renderAt("/manage/help/radar");
    await user.type(await screen.findByLabelText("Help text"), "x");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const section = await screen.findByRole("region", {
      name: "Edit conflict",
    });
    expect(within(section).getByText("# Theirs")).toBeInTheDocument();
    expect(
      within(section).getByText(/by Bob Birch on 5 Dec 2026/),
    ).toBeTruthy();
    await user.click(
      within(section).getByRole("button", { name: "Load their version" }),
    );
    expect(screen.getByLabelText("Help text")).toHaveValue("# Theirs");
  });

  it("overwrites after a conflict using the other timestamp", async () => {
    mocks.getHelpPage.mockResolvedValue(page("# Mine"));
    mocks.saveHelpPage
      .mockRejectedValueOnce(
        new ApiError(409, "conflict", {
          detail: "changed",
          code: "help_page_conflict",
          page: page("# Theirs", { updated_at: "2026-12-05T10:00:00Z" }),
        }),
      )
      .mockResolvedValueOnce(page("# Minex"));
    const user = userEvent.setup();
    renderAt("/manage/help/radar");
    await user.type(await screen.findByLabelText("Help text"), "x");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(
      await screen.findByRole("button", { name: "Overwrite with mine" }),
    );
    await waitFor(() => expect(mocks.saveHelpPage).toHaveBeenCalledTimes(2));
    expect(mocks.saveHelpPage.mock.calls[1]![1]).toMatchObject({
      markdown: "# Minex",
      expected_updated_at: "2026-12-05T10:00:00Z",
    });
  });

  it("names the unsupported constructs next to the editor", async () => {
    mocks.getHelpPage.mockResolvedValue(page("# Mine"));
    mocks.saveHelpPage.mockRejectedValue(
      new ApiError(422, "bad", {
        detail: "This text contains content that is not allowed.",
        code: "help_unsupported_content",
        constructs: ["<script>"],
      }),
    );
    const user = userEvent.setup();
    renderAt("/manage/help/radar");
    await user.type(await screen.findByLabelText("Help text"), "x");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("<script>")).toBeInTheDocument();
    expect(screen.getByText(/content that is not allowed/)).toBeInTheDocument();
  });

  it("shows a line diff against the default", async () => {
    mocks.getHelpPage.mockResolvedValue(page("# Mine"));
    const user = userEvent.setup();
    renderAt("/manage/help/radar");
    await screen.findByLabelText("Help text");
    await user.click(
      screen.getByRole("button", { name: "Compare with default" }),
    );
    const diff = screen.getByLabelText("Differences");
    expect(diff.textContent).toContain("+ # Mine");
    expect(diff.textContent).toContain("- # Radar");
  });

  it("restores a version from the history", async () => {
    mocks.getHelpPage.mockResolvedValue(page("# Mine"));
    mocks.listHelpRevisions.mockResolvedValue([
      {
        id: "r1",
        slug: "radar",
        number: 3,
        action: "save",
        markdown: "# Old",
        base_hash: null,
        saved_at: "2026-11-01T10:00:00Z",
        saved_by_name: "Cy Cedar",
      },
    ]);
    mocks.restoreHelpRevision.mockResolvedValue(page("# Old"));
    const user = userEvent.setup();
    renderAt("/manage/help/radar");
    await screen.findByLabelText("Help text");
    await user.click(screen.getByRole("button", { name: "History" }));
    expect(
      await screen.findByText(/Version 3: Saved by Cy Cedar/),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Restore version 3" }));
    await waitFor(() =>
      expect(mocks.restoreHelpRevision).toHaveBeenCalledWith("radar", "r1"),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Help text")).toHaveValue("# Old"),
    );
  });

  it("shows a warning when the default changed since the edit", async () => {
    mocks.getHelpPage.mockResolvedValue(page("# Mine"));
    renderAt("/manage/help/radar");
    expect(
      await screen.findByText(/default text changed since your edit/),
    ).toBeTruthy();
  });

  it("explains an unknown page", async () => {
    renderAt("/manage/help/nope");
    expect(await screen.findByText("Help page not found")).toBeInTheDocument();
  });
});
