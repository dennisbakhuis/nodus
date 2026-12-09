import { request } from "./client";

export const TECHNOLOGY_SHARE_FORMAT = "nodus-technology-share";

export type ContentGroup =
  | "description"
  | "links"
  | "aliases"
  | "placement"
  | "maturity"
  | "images"
  | "scores"
  | "key_players";

/** Every selectable group, in the order the dialogs list them. */
export const CONTENT_GROUPS: {
  id: ContentGroup;
  label: string;
  hint: string;
}[] = [
  {
    id: "description",
    label: "Description",
    hint: "Description text and the date it was last updated",
  },
  { id: "links", label: "Publication links", hint: "Web links only" },
  { id: "aliases", label: "Aliases", hint: "Other names for the technology" },
  {
    id: "placement",
    label: "Ring and segment",
    hint: "Where it sits on the radar",
  },
  { id: "maturity", label: "Maturity", hint: "TRL and time to mainstream" },
  { id: "images", label: "Images", hint: "The hero image of each technology" },
  {
    id: "scores",
    label: "Scores",
    hint: "Strategic relevance, impact, feasibility and collaboration potential",
  },
  {
    id: "key_players",
    label: "Key players",
    hint: "Vendors, consortia and peers",
  },
];

export type ShareSource = { name: string; url: string | null };

export type ShareSegment = {
  name: string;
  slug: string;
  theme_key?: string;
};

export type ShareTechnology = {
  canonical_name: string;
  slug: string;
  summary: string;
  description: string | null;
  last_updated: string | null;
  publication_links: { url: string; description: string | null }[] | null;
  aliases: string[] | null;
  segment_slug: string | null;
  ring: string | null;
  maturity: { trl: number | null; time_to_mainstream: string | null } | null;
  scores: {
    strategic_relevance: string | null;
    impact_potential: string | null;
    implementation_feasibility: string | null;
    collaboration_potential: string | null;
  } | null;
  key_players: string | null;
  hero_image: {
    content_type: string;
    alt_text: string | null;
    data_base64: string;
  } | null;
};

export type TechnologyShareEnvelope = {
  version: string;
  format: string;
  exported_at: string | null;
  generator?: { name: string; version: string };
  source: ShareSource;
  content: string[];
  segments: ShareSegment[];
  technologies: ShareTechnology[];
};

export type ShareExportRequest = {
  slugs?: string[] | null;
  include?: ContentGroup[] | null;
  source?: ShareSource | null;
};

export type ExcludedTechnology = {
  slug: string;
  canonical_name: string | null;
  reason: "private" | "not_on_radar" | "not_found";
};

export type ShareExportPreview = {
  requested: number;
  included: number;
  excluded: ExcludedTechnology[];
  content: ContentGroup[];
  internal_groups: ContentGroup[];
  unavailable_groups: ContentGroup[];
  source: ShareSource;
  estimated_bytes: number;
};

export type SegmentChoice =
  | { action: "map"; to: string }
  | { action: "create" }
  | { action: "backlog" };

export type ShareImportOptions = {
  slugs?: string[] | null;
  placement?: "as_shared" | "backlog";
  take?: ContentGroup[] | null;
  segments?: Record<string, SegmentChoice>;
};

export type ImportRow = {
  slug: string;
  canonical_name: string;
  status: "new" | "exists" | "duplicate_in_file" | "not_selected";
  match: {
    slug: string;
    canonical_name: string;
    matched_on: "name" | "alias" | "slug";
  } | null;
  outcome: "radar" | "backlog" | null;
  ring: string | null;
  segment_slug: string | null;
  local_segment: string | null;
  reason: string | null;
  image: "none" | "ok" | "unreadable";
  result: "created" | "skipped" | "failed" | null;
  error: string | null;
};

export type ImportSegmentRow = {
  slug: string;
  name: string;
  status: "matched" | "missing" | "inactive";
  action: "map" | "create" | "backlog";
  local_slug: string | null;
  local_name: string | null;
  technology_count: number;
};

export type TechnologyImportReport = {
  dry_run: boolean;
  source_name: string;
  content: string[];
  rows: ImportRow[];
  segments: ImportSegmentRow[];
  selected: number;
  to_radar: number;
  to_backlog: number;
  existing: number;
  created: number;
  failed: number;
  warnings: string[];
};

export async function previewTechnologyShare(
  body: ShareExportRequest,
): Promise<ShareExportPreview> {
  return request<ShareExportPreview>(
    "/manage/export/technologies?dry_run=true",
    { method: "POST", body: JSON.stringify(body) },
  );
}

export async function exportTechnologyShare(
  body: ShareExportRequest,
): Promise<TechnologyShareEnvelope> {
  return request<TechnologyShareEnvelope>("/manage/export/technologies", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function importTechnologyShare(
  share: TechnologyShareEnvelope,
  options: ShareImportOptions,
  dryRun: boolean,
): Promise<TechnologyImportReport> {
  const qs = dryRun ? "?dry_run=true" : "";
  return request<TechnologyImportReport>(`/manage/import/technologies${qs}`, {
    method: "POST",
    body: JSON.stringify({ share, options }),
  });
}
