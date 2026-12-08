/** Help page overrides API: bundled markdown stays the default, an override wins. */

import { ApiError, request } from "./client";

export type HelpPage = {
  slug: string;
  markdown: string | null;
  base_hash: string | null;
  updated_at: string | null;
  updated_by_name: string | null;
};

export type HelpPageSummary = {
  slug: string;
  updated_at: string;
  updated_by_name: string | null;
  base_hash: string | null;
  size: number;
};

export type HelpPageWrite = {
  markdown: string;
  base_hash?: string | null;
  expected_updated_at?: string | null;
};

export type HelpPageRevision = {
  id: string;
  slug: string;
  number: number;
  action: string;
  markdown: string;
  base_hash: string | null;
  saved_at: string;
  saved_by_name: string | null;
};

export type HelpPageProblem = {
  code: string;
  detail: string;
  constructs: string[];
};

export const HELP_MAX_CHARS = 60_000;

function pagePath(slug: string): string {
  return `/help/pages/${encodeURIComponent(slug)}`;
}

export function getHelpPage(slug: string): Promise<HelpPage> {
  return request<HelpPage>(pagePath(slug));
}

export function listHelpPages(): Promise<HelpPageSummary[]> {
  return request<HelpPageSummary[]>("/help/pages");
}

export function saveHelpPage(
  slug: string,
  body: HelpPageWrite,
): Promise<HelpPage> {
  return request<HelpPage>(pagePath(slug), {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export function resetHelpPage(slug: string): Promise<void> {
  return request<void>(pagePath(slug), { method: "DELETE" });
}

export function listHelpRevisions(slug: string): Promise<HelpPageRevision[]> {
  return request<HelpPageRevision[]>(`${pagePath(slug)}/revisions`);
}

export function restoreHelpRevision(
  slug: string,
  revisionId: string,
): Promise<HelpPage> {
  return request<HelpPage>(
    `${pagePath(slug)}/revisions/${encodeURIComponent(revisionId)}/restore`,
    { method: "POST" },
  );
}

/** The current page carried by a 409 conflict, or null for any other error. */
export function conflictPage(error: unknown): HelpPage | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const body = error.body as { code?: string; page?: HelpPage } | undefined;
  return body?.code === "help_page_conflict" && body.page ? body.page : null;
}

/** The validation problem carried by a 422 refusal, or null. */
export function helpProblem(error: unknown): HelpPageProblem | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null;
  const body = error.body as
    | { code?: string; detail?: unknown; constructs?: unknown }
    | undefined;
  if (typeof body?.code !== "string" || !body.code.startsWith("help_")) {
    return null;
  }
  return {
    code: body.code,
    detail: typeof body.detail === "string" ? body.detail : "Not saved.",
    constructs: Array.isArray(body.constructs)
      ? body.constructs.filter((c): c is string => typeof c === "string")
      : [],
  };
}
