/** Funnel API: portfolio overview and similar items. */

import { request } from "./client";

export type OverviewTotals = {
  planned: number;
  active: number;
  on_hold: number;
  stopped: number;
  completed: number;
};

export type OverviewLongest = {
  identifier: string;
  title: string;
  days: number;
};

export type OverviewPhase = {
  key: string;
  label: string;
  index: number;
  active: number;
  on_hold: number;
  median_days_in_phase: number | null;
  longest: OverviewLongest | null;
  advanced: number;
  stopped: number;
};

export type OverviewGroup = {
  name: string;
  count: number;
  by_phase: Record<string, number>;
};

export type OverviewPriority = {
  id: string;
  name: string;
  count: number;
  by_phase: Record<string, number>;
};

export type UpcomingDecision = {
  identifier: string;
  title: string;
  phase_label: string;
  next_decision_date: string;
  overdue: boolean;
};

export type PortfolioOverviewData = {
  method: { key: string; name: string } | null;
  totals: OverviewTotals;
  phases: OverviewPhase[];
  divisions: OverviewGroup[];
  priorities: OverviewPriority[];
  without_priority: number;
  upcoming_decisions: UpcomingDecision[];
  open_decisions: number;
  stale: number;
};

export type SimilarItem = {
  kind: "project" | "proposal";
  identifier: string | null;
  proposal_id: string | null;
  title: string;
  status: string;
  phase_label: string | null;
  division: string | null;
  score: number;
};

export type SimilarQuery = {
  title: string;
  summary?: string;
  exclude?: string;
};

/** Fetch the portfolio overview, optionally for one process. */
export function getPortfolioOverview(
  method: string | null,
): Promise<PortfolioOverviewData> {
  const query = method ? `?method=${encodeURIComponent(method)}` : "";
  return request<PortfolioOverviewData>(`/funnel/overview${query}`);
}

/** Fetch projects and proposals that look like the text being typed. */
export async function getSimilarItems(
  query: SimilarQuery,
): Promise<SimilarItem[]> {
  const params = new URLSearchParams({ title: query.title });
  if (query.summary) params.set("summary", query.summary);
  if (query.exclude) params.set("exclude", query.exclude);
  const response = await request<{ items: SimilarItem[] }>(
    `/funnel/similar?${params.toString()}`,
  );
  return response.items;
}
