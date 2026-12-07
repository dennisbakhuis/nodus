/**
 * Load a help markdown document by slug. Content lives in `./content/*.md` and
 * is bundled at build time via Vite's glob import. Falls back to `default.md`,
 * then to a hard-coded stub, so a missing slug never throws.
 *
 * `loadHelpContent` is the synchronous bundled access shared by the in-modal
 * help drawer and tests. `loadHelpPage` is the async seam where an override
 * fetched from the server can win over the bundled text.
 */

import { getHelpPage } from "../api/helpPages";

const docs = import.meta.glob("./content/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const STUB = "# Help\n\nNo help content available for this page yet.";

const guideDocs = import.meta.glob("../guide/content/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

export type HelpPageSource = "bundled" | "override";

export type HelpPageContent = {
  markdown: string;
  source: HelpPageSource;
  updatedAt: string | null;
  updatedByName: string | null;
};

const GUIDE_PREFIX = "guide-";
const cache = new Map<string, HelpPageContent>();
const pending = new Map<string, Promise<HelpPageContent>>();

/** Slugs that have a bundled markdown file, sorted. */
export function bundledHelpSlugs(): string[] {
  return Object.keys(docs)
    .map((key) => key.replace("./content/", "").replace(/\.md$/, ""))
    .sort();
}

/** Slugs of the bundled Guide chapters, sorted, each prefixed with `guide-`. */
export function bundledGuideSlugs(): string[] {
  return Object.keys(guideDocs)
    .map(
      (key) =>
        GUIDE_PREFIX +
        key.replace("../guide/content/", "").replace(/\.md$/, ""),
    )
    .sort();
}

/** True when a bundled markdown file exists for the slug. */
export function hasBundledHelp(slug: string): boolean {
  return `./content/${slug}.md` in docs;
}

function bundledGuide(slug: string): string | undefined {
  if (!slug.startsWith(GUIDE_PREFIX)) return undefined;
  const name = slug.slice(GUIDE_PREFIX.length);
  return guideDocs[`../guide/content/${name}.md`];
}

/** Bundled markdown for a slug (help page or Guide chapter), else the default page. */
export function loadHelpContent(slug: string): string {
  return (
    docs[`./content/${slug}.md`] ??
    bundledGuide(slug) ??
    docs["./content/default.md"] ??
    STUB
  );
}

/** Bundled markdown for a known help page or Guide chapter, or null. */
export function bundledHelpText(slug: string): string | null {
  return docs[`./content/${slug}.md`] ?? bundledGuide(slug) ?? null;
}

function bundledPage(slug: string): HelpPageContent {
  return {
    markdown: loadHelpContent(slug),
    source: "bundled",
    updatedAt: null,
    updatedByName: null,
  };
}

/** The page known so far without waiting: the session cache, else the bundled text. */
export function peekHelpPage(slug: string): HelpPageContent {
  return cache.get(slug) ?? bundledPage(slug);
}

/** Forget the cached override of one slug, or of every slug. */
export function invalidateHelpPage(slug?: string): void {
  if (slug === undefined) {
    cache.clear();
    pending.clear();
    return;
  }
  cache.delete(slug);
  pending.delete(slug);
}

async function fetchHelpPage(slug: string): Promise<HelpPageContent> {
  try {
    const page = await getHelpPage(slug);
    if (page.markdown === null) {
      const bundled = bundledPage(slug);
      cache.set(slug, bundled);
      return bundled;
    }
    const override: HelpPageContent = {
      markdown: page.markdown,
      source: "override",
      updatedAt: page.updated_at,
      updatedByName: page.updated_by_name,
    };
    cache.set(slug, override);
    return override;
  } catch {
    return bundledPage(slug);
  }
}

/**
 * Load the help page for a slug: the admin override when the server has one,
 * else the bundled text. Any error, or being offline, gives the bundled text
 * (not cached, so a later call tries again). Results are cached per session
 * until `invalidateHelpPage` is called.
 */
export function loadHelpPage(slug: string): Promise<HelpPageContent> {
  const cached = cache.get(slug);
  if (cached) return Promise.resolve(cached);
  const inFlight = pending.get(slug);
  if (inFlight) return inFlight;
  const request = fetchHelpPage(slug).finally(() => {
    if (pending.get(slug) === request) pending.delete(slug);
  });
  pending.set(slug, request);
  return request;
}
