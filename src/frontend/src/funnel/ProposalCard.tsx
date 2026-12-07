import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "../shared/Button";
import {
  PROPOSAL_STATUS_LABELS,
  triageDetail,
  triageHeadline,
  type FinalResult,
  type Proposal,
} from "./proposalTypes";
import styles from "./Proposals.module.css";
import { proposalPath } from "./paths";

type Props = {
  proposal: Proposal;
  questionTexts?: Record<string, string>;
  linkTitle?: boolean;
  onAccept?: (proposal: Proposal) => void;
  onDecline?: (proposal: Proposal) => void;
  footer?: ReactNode;
};

function formatDate(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

function answerLabel(value: boolean | null | undefined): string {
  if (value === true) return "Yes";
  if (value === false) return "No";
  return "Not answered";
}

function describeFinal(final: FinalResult): string {
  if (final.kind === "paired") return "Two linked projects";
  return final.track_key ? `Project on track ${final.track_key}` : "Project";
}

/** One proposal with its proposer, answers and result, plus validate actions. */
export function ProposalCard({
  proposal,
  questionTexts = {},
  linkTitle = true,
  onAccept,
  onDecline,
  footer,
}: Props) {
  const result = proposal.computed_result;
  const headline = result ? triageHeadline(result) : "";
  const detail = result ? triageDetail(result) : "";
  const answers = Object.entries(proposal.intake_answers);
  const dateLabel = proposal.submitted_at ?? proposal.created_at;
  const canAccept = proposal.permissions.can_accept && onAccept;
  const canDecline = proposal.permissions.can_decline && onDecline;

  return (
    <article
      className={styles.proposalCard}
      aria-label={`Proposal ${proposal.title}`}
    >
      <div className={styles.cardHead}>
        <span className={styles.cardName}>
          {linkTitle ? (
            <Link to={proposalPath(proposal.id)}>{proposal.title}</Link>
          ) : (
            proposal.title
          )}
        </span>
        <span className={styles.badge}>
          {PROPOSAL_STATUS_LABELS[proposal.status]}
        </span>
      </div>
      {proposal.summary && <div>{proposal.summary}</div>}
      <div className={styles.meta}>
        <span>Proposed by {proposal.proposer.name}</span>
        <span>{formatDate(dateLabel)}</span>
        {proposal.division && <span>Division: {proposal.division}</span>}
        {proposal.business_owner && (
          <span>Business owner: {proposal.business_owner.name}</span>
        )}
        {proposal.suggested_track_label && (
          <span>Track: {proposal.suggested_track_label}</span>
        )}
      </div>
      {proposal.technology && (
        <div>
          Technology:{" "}
          <Link to={`/radar/${proposal.technology.topic_slug}`}>
            {proposal.technology.name}
          </Link>{" "}
          <span className={styles.help}>{proposal.technology.relevance}</span>
        </div>
      )}
      {answers.length > 0 && (
        <ul className={styles.answers} aria-label="Triage answers">
          {answers.map(([key, value]) => (
            <li key={key}>
              {questionTexts[key] ?? key}: <strong>{answerLabel(value)}</strong>
            </li>
          ))}
        </ul>
      )}
      {headline && (
        <div>
          <strong>{headline}</strong>
          {detail ? ` - ${detail}` : ""}
        </div>
      )}
      {proposal.justification && (
        <div>Justification: {proposal.justification}</div>
      )}
      {proposal.final_result && (
        <div>
          Final result: {describeFinal(proposal.final_result)}
          {proposal.override_reason
            ? ` (override: ${proposal.override_reason})`
            : ""}
        </div>
      )}
      {proposal.status === "declined" && proposal.decline_reason && (
        <div>Declined: {proposal.decline_reason}</div>
      )}
      {(canAccept || canDecline) && (
        <div className={styles.actions}>
          {canDecline && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onDecline(proposal)}
            >
              Decline
            </Button>
          )}
          {canAccept && (
            <Button size="sm" onClick={() => onAccept(proposal)}>
              Accept
            </Button>
          )}
        </div>
      )}
      {footer}
    </article>
  );
}
