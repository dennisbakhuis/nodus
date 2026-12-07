/**
 * Load a help markdown document by slug. Content lives in `./content/*.md` and
 * is bundled at build time via Vite's glob import. Falls back to `default.md`,
 * then to a hard-coded stub, so a missing slug never throws.
 *
 * `loadHelpContent` is the synchronous bundled access shared by the in-modal
 * help drawer and tests. `loadHelpPage` is the async seam where an override
 * fetched from the server can win over the bundled text.
 */

const docs = import.meta.glob("./content/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const STUB = "# Help\n\nNo help content available for this page yet.";

export type HelpPageSource = "bundled" | "override";

export type HelpPageContent = {
  markdown: string;
  source: HelpPageSource;
};

/** Slugs that have a bundled markdown file, sorted. */
export function bundledHelpSlugs(): string[] {
  return Object.keys(docs)
    .map((key) => key.replace("./content/", "").replace(/\.md$/, ""))
    .sort();
}

/** True when a bundled markdown file exists for the slug. */
export function hasBundledHelp(slug: string): boolean {
  return `./content/${slug}.md` in docs;
}

/** Bundled markdown for a slug, falling back to the default page. */
export function loadHelpContent(slug: string): string {
  return docs[`./content/${slug}.md`] ?? docs["./content/default.md"] ?? STUB;
}

/**
 * Load the help page for a slug. Today this always returns the bundled text;
 * a later change can fetch `/api/help/pages/{slug}` here and return it with
 * `source: "override"` when the server has one.
 */
export async function loadHelpPage(slug: string): Promise<HelpPageContent> {
  return { markdown: loadHelpContent(slug), source: "bundled" };
}
