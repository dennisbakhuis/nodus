import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HelpPanel } from "../../src/help/HelpPanel";
import { HelpProvider, useHelp } from "../../src/help/HelpContext";
import {
  invalidateHelpPage,
  loadHelpContent,
  loadHelpPage,
} from "../../src/help/loadHelpContent";
import { useEffect } from "react";

const getHelpPage = vi.fn();
vi.mock("../../src/api/helpPages", () => ({
  getHelpPage: (...a: unknown[]) => getHelpPage(...a),
}));

let mockAuth = { isAdmin: false };
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => mockAuth,
}));

function override(markdown: string | null) {
  return {
    slug: "radar",
    markdown,
    base_hash: "h",
    updated_at: markdown ? "2026-12-03T10:00:00Z" : null,
    updated_by_name: markdown ? "Ann Ash" : null,
  };
}

describe("loadHelpPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateHelpPage();
  });

  it("returns the override when the server has one", async () => {
    getHelpPage.mockResolvedValue(override("# Mine"));
    const page = await loadHelpPage("radar");
    expect(page.source).toBe("override");
    expect(page.markdown).toBe("# Mine");
    expect(page.updatedByName).toBe("Ann Ash");
  });

  it("falls back to the bundled text without an override", async () => {
    getHelpPage.mockResolvedValue(override(null));
    const page = await loadHelpPage("radar");
    expect(page.source).toBe("bundled");
    expect(page.markdown).toBe(loadHelpContent("radar"));
  });

  it("falls back to the bundled text on an error and retries later", async () => {
    getHelpPage.mockRejectedValueOnce(new Error("offline"));
    const first = await loadHelpPage("radar");
    expect(first.source).toBe("bundled");
    getHelpPage.mockResolvedValueOnce(override("# Later"));
    const second = await loadHelpPage("radar");
    expect(second.markdown).toBe("# Later");
  });

  it("caches per session until invalidated", async () => {
    getHelpPage.mockResolvedValue(override("# Mine"));
    await loadHelpPage("radar");
    await loadHelpPage("radar");
    expect(getHelpPage).toHaveBeenCalledTimes(1);
    invalidateHelpPage("radar");
    await loadHelpPage("radar");
    expect(getHelpPage).toHaveBeenCalledTimes(2);
  });

  it("serves a Guide chapter from the bundled Guide content", () => {
    expect(loadHelpContent("guide-methodology")).toContain("#");
    expect(loadHelpContent("guide-methodology")).not.toBe(
      loadHelpContent("default"),
    );
  });
});

function Opener() {
  const { setOpen } = useHelp();
  useEffect(() => setOpen(true), [setOpen]);
  return null;
}

function renderPanel() {
  return render(
    <MemoryRouter initialEntries={["/radar"]}>
      <HelpProvider>
        <Opener />
        <HelpPanel />
      </HelpProvider>
    </MemoryRouter>,
  );
}

describe("HelpPanel overrides", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateHelpPage();
    mockAuth = { isAdmin: false };
  });

  it("shows the bundled text at once, then swaps in the override with an edited line", async () => {
    getHelpPage.mockResolvedValue(override("# Radar view\n\nCustom words."));
    renderPanel();
    expect(await screen.findByText("Custom words.")).toBeInTheDocument();
    expect(
      screen.getByText("Edited by Ann Ash on 3 Dec 2026"),
    ).toBeInTheDocument();
  });

  it("shows the bundled text when the request fails", async () => {
    getHelpPage.mockRejectedValue(new Error("offline"));
    renderPanel();
    await waitFor(() => expect(getHelpPage).toHaveBeenCalled());
    expect(screen.queryByText(/^Edited/)).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Radar view", level: 2 }),
    ).toBeInTheDocument();
  });

  it("offers Edit this page to admins only", async () => {
    getHelpPage.mockResolvedValue(override(null));
    const view = renderPanel();
    await waitFor(() => expect(getHelpPage).toHaveBeenCalled());
    expect(screen.queryByRole("link", { name: "Edit this page" })).toBeNull();
    view.unmount();

    mockAuth = { isAdmin: true };
    renderPanel();
    expect(
      await screen.findByRole("link", { name: "Edit this page" }),
    ).toHaveAttribute("href", "/manage/help/radar");
  });
});
