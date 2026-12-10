/** Proposals API: propose a project, triage it, and validate it. */

import { request } from "./client";
import type {
  AcceptBody,
  IntakeAnswers,
  IntakeMethod,
  Proposal,
  ProposalBody,
  ProposalEditBody,
  ProposalList,
  ProposalListQuery,
  ResubmitBody,
  TriageResult,
} from "../funnel/proposalTypes";

const PROPOSALS = "/funnel/proposals";

function proposalPath(id: string): string {
  return `${PROPOSALS}/${encodeURIComponent(id)}`;
}

function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export function getIntake(): Promise<{ methods: IntakeMethod[] }> {
  return request<{ methods: IntakeMethod[] }>(`${PROPOSALS}/intake`);
}

export function triageProposal(body: {
  method_key?: string;
  answers: IntakeAnswers;
}): Promise<TriageResult> {
  return send<TriageResult>("POST", `${PROPOSALS}/triage`, body);
}

export function listProposals(
  query: ProposalListQuery = {},
): Promise<ProposalList> {
  const params = new URLSearchParams();
  if (query.status) params.append("status", query.status);
  if (query.mine) params.append("mine", "true");
  if (query.q?.trim()) params.append("q", query.q.trim());
  const qs = params.toString();
  return request<ProposalList>(qs ? `${PROPOSALS}?${qs}` : PROPOSALS);
}

export function getProposal(id: string): Promise<Proposal> {
  return request<Proposal>(proposalPath(id));
}

export function createProposal(body: ProposalBody): Promise<Proposal> {
  return send<Proposal>("POST", PROPOSALS, body);
}

export function patchProposal(
  id: string,
  body: ProposalEditBody,
): Promise<Proposal> {
  return send<Proposal>("PATCH", proposalPath(id), body);
}

export function deleteProposal(id: string): Promise<void> {
  return send<void>("DELETE", proposalPath(id));
}

export function submitProposal(
  id: string,
  justification?: string,
): Promise<Proposal> {
  return send<Proposal>(
    "POST",
    `${proposalPath(id)}/submit`,
    justification ? { justification } : {},
  );
}

export function withdrawProposal(
  id: string,
  reason?: string,
): Promise<Proposal> {
  return send<Proposal>(
    "POST",
    `${proposalPath(id)}/withdraw`,
    reason ? { reason } : {},
  );
}

export function resubmitProposal(
  id: string,
  body: ResubmitBody = {},
): Promise<Proposal> {
  return send<Proposal>("POST", `${proposalPath(id)}/resubmit`, body);
}

export function acceptProposal(
  id: string,
  body: AcceptBody = {},
): Promise<Proposal> {
  return send<Proposal>("POST", `${proposalPath(id)}/accept`, body);
}

export function declineProposal(id: string, reason: string): Promise<Proposal> {
  return send<Proposal>("POST", `${proposalPath(id)}/decline`, { reason });
}
