import { describe, it, expect } from "vitest";
import { routeToHelp, routedHelpSlugs } from "../../src/help/routeToHelp";
import {
  bundledHelpSlugs,
  hasBundledHelp,
  loadHelpContent,
} from "../../src/help/loadHelpContent";

const helpDocs = import.meta.glob("../../src/help/content/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const guideDocs = import.meta.glob("../../src/guide/content/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const allDocs = { ...helpDocs, ...guideDocs };

const PROJECT_PAGES = Object.keys(helpDocs).filter((file) =>
  /\/projects(-[a-z-]+)?\.md$/.test(file),
);

const REFERENCE_SLUGS = [
  "projects-checkpoints",
  "projects-roles",
  "projects-glossary",
];

function prose(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\]\([^)]*\)/g, "]");
}

describe("routeToHelp", () => {
  it("maps /manage/groups to its own help page (not the generic manage fallback)", () => {
    expect(routeToHelp("/manage/groups")).toEqual({
      slug: "manage-groups",
      title: "Technology groups",
    });
  });

  it("aligns sub-page titles with the nav labels", () => {
    expect(routeToHelp("/manage/persons").title).toBe("People");
    expect(routeToHelp("/manage/visibility").title).toBe("Data visibility");
    expect(routeToHelp("/manage/api").title).toBe("API");
  });

  it("still resolves the generic /manage and top-level pages", () => {
    expect(routeToHelp("/manage").slug).toBe("manage");
    expect(routeToHelp("/radar/foo").slug).toBe("radar");
    expect(routeToHelp("/list").slug).toBe("list");
  });

  it("maps a project page to its own help page", () => {
    expect(routeToHelp("/projects/INN-0042")).toEqual({
      slug: "projects-project",
      title: "Project page",
    });
  });

  it("falls back to default for unknown routes", () => {
    expect(routeToHelp("/totally-unknown").slug).toBe("default");
  });
});

describe("loadHelpContent", () => {
  it("loads the new groups help content", () => {
    const md = loadHelpContent("manage-groups");
    expect(md).toContain("# Technology groups");
    expect(md).toContain("On-radar groups");
  });

  it("loads the edit-technology help (used by the in-modal drawer)", () => {
    const md = loadHelpContent("edit-technology");
    expect(md).toContain("Editing a technology");
    expect(md).toContain("Relations");
    expect(md).not.toContain("No help content available");
  });

  it("falls back to default.md for an unknown slug", () => {
    const md = loadHelpContent("does-not-exist");
    expect(md).toBe(loadHelpContent("default"));
  });
});

describe("teams help", () => {
  it("maps /manage/teams and ships its content", () => {
    expect(routeToHelp("/manage/teams")).toEqual({
      slug: "manage-teams",
      title: "Teams",
    });
    expect(loadHelpContent("manage-teams")).toContain("# Teams");
  });
});

describe("process help", () => {
  it("maps /manage/process and ships its content", () => {
    expect(routeToHelp("/manage/process")).toEqual({
      slug: "manage-process",
      title: "Process",
    });
    expect(loadHelpContent("manage-process")).toContain("# Process");
  });
});

describe("links between help pages", () => {
  it("resolves every help: link to a bundled page", () => {
    const broken: string[] = [];
    for (const [file, text] of Object.entries(allDocs)) {
      for (const match of text.matchAll(/\]\(help:([^)\s]*)\)/g)) {
        const slug = match[1] ?? "";
        if (!hasBundledHelp(slug)) broken.push(`${file}: ${slug}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("bundles the reference pages without routing them", () => {
    for (const slug of REFERENCE_SLUGS) {
      expect(bundledHelpSlugs()).toContain(slug);
      expect(routedHelpSlugs()).not.toContain(slug);
    }
  });

  it("links into the app under /projects, never /funnel", () => {
    for (const [file, text] of Object.entries(allDocs)) {
      expect(text, file).not.toMatch(/\]\(\/funnel/);
    }
  });
});

describe("projects help vocabulary", () => {
  it("has a page for every project screen", () => {
    expect(PROJECT_PAGES.length).toBeGreaterThanOrEqual(15);
  });

  it.each(PROJECT_PAGES)("%s uses the words of the project screens", (file) => {
    const text = prose(helpDocs[file] ?? "");
    for (const banned of [
      /\bmethods?\b/i,
      /safe range/i,
      /safe answer/i,
      /attempt \d/i,
      /barrier/i,
      /objection (period|clock)/i,
      /notify and wait/i,
      /\bauthorit(y|ies)\b/i,
      /\bpaths?\b/i,
      / [\u2013\u2014] /,
    ]) {
      expect(text, String(banned)).not.toMatch(banned);
    }
  });

  it("explains the four checkpoint rules by their screen names", () => {
    const text = loadHelpContent("projects-checkpoints");
    for (const name of [
      "Your team checks this itself",
      "A decision-maker decides",
      "Self-assessment",
      "Objection window",
      "Record a decision taken elsewhere",
      "Recorded by an administrator",
    ]) {
      expect(text).toContain(name);
    }
  });

  it("says in the admin help that help changes need a new version", () => {
    expect(loadHelpContent("manage-process")).toMatch(/new version/);
    expect(loadHelpContent("manage-process-editor")).toContain(
      "Explanation (shown on demand)",
    );
    expect(loadHelpContent("manage-process-editor")).toContain(
      "Note for editors",
    );
  });
});
