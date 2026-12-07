import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { formatDate } from "./ProjectCommonSection";
import { authorityNames, type AttemptView } from "./decisionTypes";
import { projectPath } from "./paths";

const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-3)",
  padding: "8px 12px",
  borderBottom: "1px solid var(--color-border)",
  fontSize: "var(--font-size-sm)",
  flexWrap: "wrap",
};

const mutedStyle: CSSProperties = {
  color: "var(--color-muted-text)",
  fontSize: 12,
};

/**
 * Path to a project page at the checkpoint of an attempt.
 *
 * @param attempt - The attempt whose checkpoint to open.
 */
export function attemptLink(attempt: AttemptView) {
  return {
    pathname: projectPath(attempt.project.identifier),
    hash: `#checkpoint-${attempt.checkpoint_key}`,
  };
}

/** One open attempt as a row: project, checkpoint, who submitted when, target date. */
export function AttemptRow({
  attempt,
  showState = false,
}: {
  attempt: AttemptView;
  showState?: boolean;
}) {
  const recorded = attempt.authorities.filter((a) => a.status !== "pending");
  return (
    <li style={rowStyle}>
      <span style={{ color: "var(--color-muted-text)" }}>
        {attempt.project.identifier}
      </span>
      <Link
        to={attemptLink(attempt)}
        style={{
          color: "var(--color-brand-dark-blue)",
          fontWeight: "var(--font-weight-medium)",
        }}
      >
        {attempt.project.title}
      </Link>
      <span>{attempt.checkpoint_label}</span>
      <span style={mutedStyle}>
        Submitted {formatDate(attempt.submitted_at)}
        {attempt.submitted_by_name ? ` by ${attempt.submitted_by_name}` : ""}
      </span>
      {attempt.target_date && (
        <span style={{ fontSize: 12 }}>
          Target {formatDate(attempt.target_date)}
        </span>
      )}
      {showState && (
        <span style={{ fontSize: 12 }}>
          Waiting for {authorityNames(attempt)}
          {recorded.length > 0 &&
            ` (${recorded
              .map((a) => `${a.label}: ${a.outcome_label ?? "recorded"}`)
              .join(", ")})`}
        </span>
      )}
      {attempt.excluded_reason && !attempt.can_decide && (
        <span
          style={{
            padding: "0 6px",
            borderRadius: 999,
            background: "#fff8e6",
            fontSize: 11,
          }}
          title={attempt.excluded_reason}
        >
          Excluded: {attempt.excluded_reason}
        </span>
      )}
    </li>
  );
}
