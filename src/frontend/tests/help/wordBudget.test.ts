import { describe, expect, it } from "vitest";
import { loadHelpContent } from "../../src/help/loadHelpContent";

export const WORD_BUDGET = 350;
export const LEAD_BUDGET = 120;
export const REFERENCE_BUDGET = 450;

/** Slugs rewritten to the short, illustrated form; add a slug when it is. */
export const BUDGETED_SLUGS: string[] = [
  "projects",
  "projects-board",
  "projects-list",
  "projects-decisions",
  "projects-proposals",
  "projects-radar-check",
  "projects-method",
  "projects-project",
  "projects-assessment",
  "projects-review",
  "projects-propose",
  "projects-session",
  "projects-overview",
];

/** Reference and administrator pages: longer, but still illustrated. */
export const REFERENCE_SLUGS: string[] = [
  "projects-checkpoints",
  "projects-roles",
  "projects-glossary",
  "manage-process",
  "manage-process-editor",
];

const FIGURE = /!\[[^\]]*\]\(figure:[a-z0-9-]+/;

function wordCount(markdown: string): number {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/^#+\s*/gm, "")
    .split(/\s+/)
    .filter(Boolean).length;
}

function withoutTitle(markdown: string): string {
  return markdown.replace(/^#\s.*$/m, "").trim();
}

function lead(markdown: string): string {
  return withoutTitle(markdown).split(/^##\s/m)[0] ?? "";
}

describe("help word budget", () => {
  it("counts words without figures", () => {
    expect(wordCount("# Title\n\n![Cap](figure:roles)\n\none two")).toBe(3);
  });

  it.each(BUDGETED_SLUGS)(
    "%s has at most 350 words and at least one figure",
    (slug) => {
      const markdown = loadHelpContent(slug);
      expect(wordCount(markdown)).toBeLessThanOrEqual(WORD_BUDGET);
      expect(markdown).toMatch(FIGURE);
    },
  );

  it.each(BUDGETED_SLUGS)("%s opens with a figure and a short lead", (slug) => {
    const markdown = loadHelpContent(slug);
    expect(withoutTitle(markdown)).toMatch(new RegExp(`^${FIGURE.source}`));
    expect(wordCount(lead(markdown))).toBeLessThanOrEqual(LEAD_BUDGET);
  });

  it.each(BUDGETED_SLUGS)("%s ends with a See also line", (slug) => {
    const lines = loadHelpContent(slug).trim().split("\n");
    const last = lines[lines.length - 1] ?? "";
    expect(last).toMatch(/^See also: /);
    expect(last).toMatch(/\]\(help:[a-z0-9-]+\)/);
  });

  it.each(REFERENCE_SLUGS)(
    "%s has at most 450 words and opens with a figure",
    (slug) => {
      const markdown = loadHelpContent(slug);
      expect(wordCount(markdown)).toBeLessThanOrEqual(REFERENCE_BUDGET);
      expect(withoutTitle(markdown)).toMatch(new RegExp(`^${FIGURE.source}`));
    },
  );
});
