import { describe, expect, it } from "vitest";
import { loadHelpContent } from "../../src/help/loadHelpContent";

export const WORD_BUDGET = 350;

/** Slugs rewritten to the short, illustrated form; add a slug when it is. */
export const BUDGETED_SLUGS: string[] = [];

function wordCount(markdown: string): number {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/^#+\s*/gm, "")
    .split(/\s+/)
    .filter(Boolean).length;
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
      expect(markdown).toMatch(/!\[[^\]]*\]\(figure:[a-z0-9-]+/);
    },
  );
});
