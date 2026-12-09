import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  TechnologyShareModal,
  formatBytes,
} from "../../src/radar/TechnologyShareModal";
import type {
  ShareExportPreview,
  ShareExportRequest,
} from "../../src/api/technology-share";

const previewMock = vi.fn();
const exportMock = vi.fn();
vi.mock("../../src/api/technology-share", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  previewTechnologyShare: (...args: unknown[]) => previewMock(...args),
  exportTechnologyShare: (...args: unknown[]) => exportMock(...args),
}));

const DEFAULTS = [
  "description",
  "links",
  "aliases",
  "placement",
  "maturity",
  "images",
];

function preview(body: ShareExportRequest): ShareExportPreview {
  return {
    requested: 3,
    included: 2,
    excluded: [
      { slug: "hidden", canonical_name: "Hidden Tech", reason: "private" },
    ],
    content: (body.include ?? DEFAULTS) as ShareExportPreview["content"],
    internal_groups: ["key_players"],
    unavailable_groups: [],
    source: { name: "Nodus Corp", url: null },
    estimated_bytes: 2048,
  };
}

function renderModal(onDownload = vi.fn()) {
  render(
    <MemoryRouter>
      <TechnologyShareModal
        open
        slugs={["a", "b", "hidden"]}
        onClose={() => {}}
        onDownload={onDownload}
      />
    </MemoryRouter>,
  );
  return onDownload;
}

describe("TechnologyShareModal", () => {
  beforeEach(() => {
    previewMock.mockReset();
    exportMock.mockReset();
    previewMock.mockImplementation((body: ShareExportRequest) =>
      Promise.resolve(preview(body)),
    );
    exportMock.mockResolvedValue({ technologies: [] });
  });

  it("shows what will be shared, what is left out and the defaults", async () => {
    renderModal();
    expect(
      await screen.findByText("2 of 3 technologies will be shared"),
    ).toBeInTheDocument();
    expect(previewMock).toHaveBeenCalledWith({
      slugs: ["a", "b", "hidden"],
      include: null,
    });
    expect(screen.getByText("1 technology left out")).toBeInTheDocument();
    expect(
      screen.getByText(/Hidden Tech: Flagged not for external publication/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^Description/)).toBeChecked();
    expect(screen.getByLabelText(/^Scores/)).not.toBeChecked();
    expect(screen.getByLabelText(/^Key players/)).not.toBeChecked();
    expect(screen.getByText("internal on this instance")).toBeInTheDocument();
    expect(
      screen.getByText(/Never included: people, users/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Estimated file size: 2 kB/)).toBeInTheDocument();
    expect(screen.getByDisplayValue("Nodus Corp")).toBeInTheDocument();
  });

  it("builds the export request from the checkboxes and source fields", async () => {
    const user = userEvent.setup();
    const onDownload = renderModal();
    await screen.findByText("2 of 3 technologies will be shared");

    await user.click(screen.getByLabelText(/^Images/));
    await user.click(screen.getByLabelText(/^Scores/));
    await waitFor(() =>
      expect(previewMock.mock.calls.at(-1)![0].include).toEqual([
        "description",
        "links",
        "aliases",
        "placement",
        "maturity",
        "scores",
      ]),
    );
    await user.clear(screen.getByPlaceholderText("Organisation name"));
    await user.type(screen.getByPlaceholderText("https://example.com/"), "x");
    expect(screen.getByRole("button", { name: "Download" })).toBeDisabled();
    await user.clear(screen.getByPlaceholderText("https://example.com/"));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Download" })).toBeEnabled(),
    );
    await user.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(onDownload).toHaveBeenCalled());
    expect(exportMock).toHaveBeenCalledWith({
      slugs: ["a", "b", "hidden"],
      include: [
        "description",
        "links",
        "aliases",
        "placement",
        "maturity",
        "scores",
      ],
      source: { name: "", url: null },
    });
  });

  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });
});
