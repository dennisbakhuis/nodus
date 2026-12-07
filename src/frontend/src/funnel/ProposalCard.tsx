import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "../shared/Button";
import {
  finalSummary,
  proposalOutcome,
  triageDetail,
  triageHeadline,
  type Proposal,
} from "./proposalTypes";
import { formatDate } from "./ProjectCommonSection";
import styles from "./Proposals.module.css";
import { projectPath, proposalPath } from "./paths";

type Props = {
  proposal: Proposal;
  questionTexts?: Record<string, string>;
  trackLabels?: Record<string, string>;
  linkTitle?: boolean;
  onAccept?: (proposal: Proposal) => void;
  onDecline?: (proposal: Proposal) => void;
  footer?: ReactNode;
};

const BANNER_CLASS = {
  neutral: styles.bannerNeutral,
  info: styles.bannerInfo,
  success: styles.bannerSuccess,
  warning: styles.bannerWarning,
};

function AnswerMark({ value }: { value: boolean | null | undefined }) {
  if (value === true) {
    return (
      <>
        <span className={styles.markYes} aria-hidden="true">
          ✓
        </span>
        <span className={styles.srOnly}>Yes: </span>
      </>
    );
  }
  if (value === false) {
    return (
      <>
        <span className={styles.markNo} aria-hidden="true">
          ✗
        </span>
        <span className={styles.srOnly}>No: </span>
      </>
    );
  }
  return (
    <>
      <span className={styles.markNone} aria-hidden="true">
        –
      </span>
      <span className={styles.srOnly}>Not answered: </span>
    </>
  );
}

/** One proposal: result first, then who proposed it, with the answers on request. */
export function ProposalCard({
  proposal,
  questionTexts = {},
  trackLabels = {},
  linkTitle = true,
  onAccept,
  onDecline,
  footer,
}: Props) {
  const [showAnswers, setShowAnswers] = useState(false);
  const result = proposal.computed_result;
  const headline = result ? triageHeadline(result) : "";
  const detail = result ? triageDetail(result) : "";
  const answers = Object.entries(proposal.intake_answers);
  const dateLabel = proposal.submitted_at ?? proposal.created_at;
  const canAccept = proposal.permissions.can_accept && onAccept;
  const canDecline = proposal.permissions.can_decline && onDecline;
  const outcome = proposalOutcome(proposal);

  return (
    <article
      className={styles.proposalCard}
      aria-label={`Proposal ${proposal.title}`}
    >
      <div
        className={`${styles.banner} ${BANNER_CLASS[outcome.tone]}`}
        role="status"
      >
        <span>{outcome.text}</span>
        {outcome.projects.map((id, index) => (
          <span key={id}>
            {index > 0 ? "," : ""} <Link to={projectPath(id)}>{id}</Link>
          </span>
        ))}
        {proposal.final_result && proposal.status === "accepted" && (
          <span className={styles.bannerDetail}>
            {finalSummary(proposal.final_result, trackLabels, {
              key: proposal.suggested_track_key,
              label: proposal.suggested_track_label,
            })}
            {proposal.override_reason
              ? ` (changed: ${proposal.override_reason})`
              : ""}
          </span>
        )}
      </div>
      <div className={styles.cardHead}>
        <span className={styles.cardName}>
          {linkTitle ? (
            <Link to={proposalPath(proposal.id)}>{proposal.title}</Link>
          ) : (
            proposal.title
          )}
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
      {headline && (
        <div>
          <strong>{headline}</strong>
          {detail ? `: ${detail}` : ""}
        </div>
      )}
      {answers.length > 0 && (
        <div>
          <button
            type="button"
            className={styles.linkButton}
            aria-expanded={showAnswers}
            onClick={() => setShowAnswers((open) => !open)}
          >
            {showAnswers ? "Hide answers" : "Show answers"}
          </button>
          {showAnswers && (
            <ul className={styles.answers} aria-label="Triage answers">
              {answers.map(([key, value]) => (
                <li key={key} className={styles.answerRow}>
                  <AnswerMark value={value} />
                  <span>
                    {questionTexts[key] ?? "Question no longer in use"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {proposal.justification && (
        <div>Justification: {proposal.justification}</div>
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
