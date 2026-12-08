import { describe, expect, it } from "vitest";
import chapter from "../../src/guide/content/funnel.md?raw";

function wordCount(markdown: string): number {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/^#+\s*/gm, "")
    .split(/\s+/)
    .filter(Boolean).length;
}

describe("Guide chapter on projects", () => {
  it("keeps Projects as its chapter title", () => {
    expect(chapter.trim().split("\n")[0]).toBe("## Projects");
  });

  it("tells the story in at most 600 words with four or five figures", () => {
    expect(wordCount(chapter)).toBeLessThanOrEqual(600);
    const figures = chapter.match(/!\[[^\]]*\]\(figure:[a-z0-9-]+/g) ?? [];
    expect(figures.length).toBeGreaterThanOrEqual(4);
    expect(figures.length).toBeLessThanOrEqual(5);
  });

  it("links to the organisation's own process", () => {
    expect(chapter).toContain("](/projects/method)");
  });

  it("uses the words of the project screens", () => {
    const prose = chapter
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\]\([^)]*\)/g, "]");
    expect(prose).not.toMatch(/\bmethods?\b/i);
    expect(chapter).not.toMatch(/\]\(help:/);
    expect(chapter).not.toMatch(/ [–—] /);
  });
});
