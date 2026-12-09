import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  TechnologyImportPage,
  buildImportOptions,
  groupsInFile,
  parseTechnologyShare,
} from "../../src/manage/TechnologyImportPage";
import type {
  ShareImportOptions,
  TechnologyImportReport,
  TechnologyShareEnvelope,
} from "../../src/api/technology-share";

const importMock = vi.fn();
vi.mock("../../src/api/technology-share", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  importTechnologyShare: (...args: unknown[]) => importMock(...args),
}));
vi.mock("../../src/api/segments", () => ({
  listSegments: () =>
    Promise.resolve([
      { slug: "platforms", name: "Platforms", is_active: true },
      { slug: "old", name: "Old", is_active: false },
    ]),
}));

const envelope = {
  version: "1.0",
  format: "nodus-technology-share",
  exported_at: null,
  source: { name: "Acme", url: null },
  content: ["description", "placement", "maturity"],
  segments: [{ name: "Energy", slug: "energy" }],
  technologies: [
    { canonical_name: "Flow Batteries", slug: "flow" },
    { canonical_name: "Edge AI", slug: "edge-ai" },
  ],
} as unknown as TechnologyShareEnvelope;

function report(
  options: ShareImportOptions,
  dryRun: boolean,
): TechnologyImportReport {
  const flowSelected = options.slugs == null || options.slugs.includes("flow");
  const choice = options.segments?.energy;
  const toRadar =
    options.placement !== "backlog" && choice !== undefined && flowSelected;
  return {
    dry_run: dryRun,
    source_name: "Acme",
    content: envelope.content,
    rows: [
      {
        slug: "flow",
        canonical_name: "Flow Batteries",
        status: flowSelected ? "new" : "not_selected",
        match: null,
        outcome: flowSelected ? (toRadar ? "radar" : "backlog") : null,
        ring: toRadar ? "Pilot" : null,
        segment_slug: "energy",
        local_segment: toRadar ? "Energy" : null,
        reason: toRadar ? null : "Segment 'Energy' does not exist here.",
        image: "none",
        result: dryRun ? null : flowSelected ? "created" : "skipped",
        error: null,
      },
      {
        slug: "edge-ai",
        canonical_name: "Edge AI",
        status: "exists",
        match: {
          slug: "edge-ai",
          canonical_name: "Edge AI",
          matched_on: "name",
        },
        outcome: null,
        ring: null,
        segment_slug: null,
        local_segment: null,
        reason: null,
        image: "none",
        result: dryRun ? null : "skipped",
        error: null,
      },
    ],
    segments: [
      {
        slug: "energy",
        name: "Energy",
        status: "missing",
        action: choice?.action ?? "backlog",
        local_slug: null,
        local_name: null,
        technology_count: toRadar ? 1 : 0,
      },
    ],
    selected: flowSelected ? 1 : 0,
    to_radar: toRadar ? 1 : 0,
    to_backlog: flowSelected && !toRadar ? 1 : 0,
    existing: 1,
    created: dryRun ? 0 : flowSelected ? 1 : 0,
    failed: 0,
    warnings: toRadar ? ["No cycle exists here yet."] : [],
  };
}

function shareFile(content: unknown): File {
  return new File([JSON.stringify(content)], "share.json", {
    type: "application/json",
  });
}

async function upload(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(
    screen.getByLabelText("Technology share JSON file"),
    shareFile(envelope),
  );
  await screen.findByText("Flow Batteries");
}

function lastOptions(): ShareImportOptions {
  return importMock.mock.calls.at(-1)![1] as ShareImportOptions;
}

describe("technology share file helpers", () => {
  it("rejects other export formats", () => {
    expect(() =>
      parseTechnologyShare(
        JSON.stringify({ ...envelope, format: "nodus-full" }),
      ),
    ).toThrow(/Wrong format/);
    expect(() => parseTechnologyShare("nope")).toThrow(/not valid JSON/);
  });

  it("reads which content groups a file carries", () => {
    expect(groupsInFile(envelope)).toEqual([
      "description",
      "placement",
      "maturity",
    ]);
    expect(groupsInFile({ ...envelope, content: [] })).toHaveLength(8);
  });

  it("turns the page state into import options", () => {
    const options = buildImportOptions(
      envelope,
      "as_shared",
      ["description"],
      { energy: "map:platforms", other: "auto", third: "create" },
      new Set(["edge-ai"]),
    );
    expect(options).toEqual({
      slugs: ["flow"],
      placement: "as_shared",
      take: ["description"],
      segments: {
        energy: { action: "map", to: "platforms" },
        third: { action: "create" },
      },
    });
    expect(
      buildImportOptions(envelope, "backlog", [], {}, new Set()).slugs,
    ).toBeNull();
  });
});

describe("TechnologyImportPage", () => {
  beforeEach(() => {
    importMock.mockReset();
    importMock.mockImplementation(
      (_share: unknown, options: ShareImportOptions, dryRun: boolean) =>
        Promise.resolve(report(options, dryRun)),
    );
  });

  it("renders the table from the server's dry run", async () => {
    const user = userEvent.setup();
    render(<TechnologyImportPage />);
    await upload(user);

    expect(importMock).toHaveBeenCalledTimes(1);
    expect(importMock.mock.calls[0]![2]).toBe(true);
    expect(lastOptions().take).toEqual([
      "description",
      "placement",
      "maturity",
    ]);

    const flow = screen.getByText("Flow Batteries").closest("tr")!;
    expect(within(flow).getByText("new")).toBeInTheDocument();
    expect(within(flow).getByText(/does not exist here/)).toBeInTheDocument();
    const edge = screen.getByText("Edge AI").closest("tr")!;
    expect(within(edge).getByText("already here")).toBeInTheDocument();
    expect(within(edge).getByRole("checkbox")).toBeDisabled();
    expect(within(edge).getByText(/same name/)).toBeInTheDocument();

    expect(screen.getByLabelText("Scores")).toBeDisabled();
    expect(screen.getByLabelText("Description")).toBeChecked();
    expect(
      screen.getByRole("button", { name: "Import 1 technology" }),
    ).toBeEnabled();
  });

  it("re-runs the dry run when an option changes and sends the options on import", async () => {
    const user = userEvent.setup();
    render(<TechnologyImportPage />);
    await upload(user);

    await user.selectOptions(
      screen.getByLabelText("What to do with segment Energy"),
      "create",
    );
    await screen.findByText("Radar: Pilot, Energy");
    expect(lastOptions().segments).toEqual({ energy: { action: "create" } });
    expect(screen.getByText("No cycle exists here yet.")).toBeInTheDocument();

    await user.click(screen.getByLabelText("Maturity"));
    await waitFor(() =>
      expect(lastOptions().take).toEqual(["description", "placement"]),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Import 1 technology" }),
      ).toBeEnabled(),
    );
    expect(importMock.mock.calls.every((call) => call[2] === true)).toBe(true);

    await user.click(
      screen.getByRole("button", { name: "Import 1 technology" }),
    );
    await screen.findByText("added", { selector: ".nd-status" });
    const commit = importMock.mock.calls.at(-1)!;
    expect(commit[2]).toBe(false);
    expect(commit[1]).toEqual({
      slugs: null,
      placement: "as_shared",
      take: ["description", "placement"],
      segments: { energy: { action: "create" } },
    });
    expect(screen.getByRole("button", { name: "Imported" })).toBeDisabled();
    expect(screen.getByLabelText("Description")).toBeDisabled();
  });

  it("lets a technology be deselected", async () => {
    const user = userEvent.setup();
    render(<TechnologyImportPage />);
    await upload(user);

    await user.click(screen.getByLabelText("Import Flow Batteries"));
    await screen.findByText("not selected");
    expect(lastOptions().slugs).toEqual(["edge-ai"]);
    expect(
      screen.getByRole("button", { name: "Import 0 technologies" }),
    ).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Select all new" }));
    await waitFor(() => expect(lastOptions().slugs).toBeNull());
  });

  it("shows a format error without calling the server", async () => {
    const user = userEvent.setup();
    render(<TechnologyImportPage />);
    await user.upload(
      screen.getByLabelText("Technology share JSON file"),
      shareFile({ ...envelope, format: "nodus-peer-reference" }),
    );
    expect(await screen.findByText(/Wrong format/)).toBeInTheDocument();
    expect(importMock).not.toHaveBeenCalled();
  });
});
