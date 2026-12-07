import {
  bundledGuideSlugs,
  bundledHelpSlugs,
  bundledHelpText,
} from "../help/loadHelpContent";
import { helpTitleForSlug } from "../help/routeToHelp";

export type HelpGroupId = "radar" | "projects" | "manage" | "guide";

export const HELP_GROUPS: { id: HelpGroupId; heading: string }[] = [
  { id: "radar", heading: "Radar" },
  { id: "projects", heading: "Projects" },
  { id: "manage", heading: "Manage" },
  { id: "guide", heading: "Guide" },
];

export type HelpCatalogueEntry = {
  slug: string;
  title: string;
  group: HelpGroupId;
};

function groupOf(slug: string): HelpGroupId {
  if (slug.startsWith("guide-")) return "guide";
  if (slug === "manage" || slug.startsWith("manage-")) return "manage";
  if (slug === "projects" || slug.startsWith("projects-")) return "projects";
  if (slug === "funnel" || slug.startsWith("funnel-")) return "projects";
  return "radar";
}

function headingOf(markdown: string | null): string | null {
  const match = /^#\s+(.+)$/m.exec(markdown ?? "");
  return match?.[1]?.trim() ?? null;
}

/** Title of a help page or Guide chapter. */
export function helpPageTitle(slug: string): string {
  return helpTitleForSlug(slug) ?? headingOf(bundledHelpText(slug)) ?? slug;
}

/** Every bundled help page and Guide chapter, with its title and group. */
export function helpCatalogue(): HelpCatalogueEntry[] {
  return [...bundledHelpSlugs(), ...bundledGuideSlugs()].map((slug) => ({
    slug,
    title: helpPageTitle(slug),
    group: groupOf(slug),
  }));
}
