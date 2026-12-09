/**
 * Map a URL pathname and query string to a help slug + display title.
 *
 * Order matters: the first matching entry wins. Place specific
 * `/manage/<sub>` patterns before the generic `/manage` catch-all. The
 * projects pages live under `/projects`; the older `/funnel` prefix still
 * matches. On the projects page the `view` search parameter picks the page.
 *
 * Adding a new page is a one-line change: append an entry here and create
 * `content/<slug>.md`.
 */

export type HelpPage = {
  slug: string;
  title: string;
};

type Route = HelpPage & {
  match: RegExp;
};

const PROJECTS = "^\\/(?:projects|funnel)";

const PROJECT_VIEWS: Record<string, HelpPage> = {
  "my-work": { slug: "projects", title: "Projects" },
  board: { slug: "projects-board", title: "Funnel board" },
  overview: { slug: "projects-overview", title: "Overview" },
  all: { slug: "projects-list", title: "All projects" },
  table: { slug: "projects-list", title: "All projects" },
  decisions: { slug: "projects-decisions", title: "Decisions" },
  proposals: { slug: "projects-proposals", title: "Proposals" },
  radar: { slug: "projects-radar-check", title: "Radar check" },
};

const routes: Route[] = [
  { match: /^\/radar(\/|$)/, slug: "radar", title: "Radar view" },
  { match: /^\/list(\/|$)/, slug: "list", title: "Technology list" },
  {
    match: new RegExp(`${PROJECTS}\\/method\\/?$`),
    slug: "projects-method",
    title: "The process",
  },
  {
    match: new RegExp(`${PROJECTS}\\/(propose|proposals\\/[^/]+)\\/?$`),
    slug: "projects-propose",
    title: "Propose a project",
  },
  {
    match: new RegExp(`${PROJECTS}\\/sessions\\/[^/]+\\/?$`),
    slug: "projects-session",
    title: "Decisions",
  },
  {
    match: new RegExp(`${PROJECTS}\\/[^/]+\\/assess\\/[^/]+\\/?$`),
    slug: "projects-assessment",
    title: "Self-assessment",
  },
  {
    match: new RegExp(`${PROJECTS}\\/[^/]+\\/review\\/[^/]+\\/?$`),
    slug: "projects-review",
    title: "Reviewing a self-assessment",
  },
  {
    match: new RegExp(`${PROJECTS}\\/[^/]+`),
    slug: "projects-project",
    title: "Project page",
  },
  { match: /^\/tree(\/|$)/, slug: "tree", title: "Tree view" },
  { match: /^\/manage\/cycles/, slug: "manage-cycles", title: "Cycles" },
  { match: /^\/manage\/settings/, slug: "manage-settings", title: "Settings" },
  {
    match: /^\/manage\/strategic-priorities/,
    slug: "manage-strategic-priorities",
    title: "Strategic priorities",
  },
  { match: /^\/manage\/branding/, slug: "manage-branding", title: "Branding" },
  { match: /^\/manage\/segments/, slug: "manage-segments", title: "Segments" },
  {
    match: /^\/manage\/groups/,
    slug: "manage-groups",
    title: "Technology groups",
  },
  { match: /^\/manage\/persons/, slug: "manage-persons", title: "People" },
  {
    match: /^\/manage\/process\/[^/]+\/edit/,
    slug: "manage-process-editor",
    title: "Process editor",
  },
  { match: /^\/manage\/process/, slug: "manage-process", title: "Process" },
  { match: /^\/manage\/users/, slug: "manage-users", title: "Users" },
  { match: /^\/manage\/teams/, slug: "manage-teams", title: "Teams" },
  {
    match: /^\/manage\/visibility/,
    slug: "manage-visibility",
    title: "Data visibility",
  },
  {
    match: /^\/manage\/backup/,
    slug: "manage-backup",
    title: "Backup and restore",
  },
  {
    match: /^\/manage\/import-technologies/,
    slug: "manage-import-technologies",
    title: "Import technologies",
  },
  {
    match: /^\/manage\/import/,
    slug: "manage-import",
    title: "Import peer references",
  },
  { match: /^\/manage\/api/, slug: "manage-api", title: "API" },
  { match: /^\/manage\/help/, slug: "manage-help", title: "Help pages" },
  { match: /^\/manage(\/|$)/, slug: "manage", title: "Manage" },
];

const fallback: HelpPage = { slug: "default", title: "Help" };

const PROJECTS_HOME = new RegExp(`${PROJECTS}\\/?$`);

/** Slug and title of the help page for a location. */
export function routeToHelp(pathname: string, search = ""): HelpPage {
  if (PROJECTS_HOME.test(pathname)) {
    const view = new URLSearchParams(search).get("view") ?? "my-work";
    const page = PROJECT_VIEWS[view] ?? PROJECT_VIEWS["my-work"]!;
    return { ...page };
  }
  for (const route of routes) {
    if (route.match.test(pathname)) {
      return { slug: route.slug, title: route.title };
    }
  }
  return fallback;
}

/** Display title for a slug known to the router, or null. */
export function helpTitleForSlug(slug: string): string | null {
  const known = [...routes, ...Object.values(PROJECT_VIEWS), fallback].find(
    (page) => page.slug === slug,
  );
  return known?.title ?? null;
}

/** Every slug the router can return. */
export function routedHelpSlugs(): string[] {
  return [
    ...new Set([
      ...routes.map((route) => route.slug),
      ...Object.values(PROJECT_VIEWS).map((page) => page.slug),
      fallback.slug,
    ]),
  ].sort();
}
