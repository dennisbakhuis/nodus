import type { Comparison, Issue } from "../../funnel/methodTypes";
import { Badge } from "../../shared/Badge";
import styles from "./ProcessEditor.module.css";

type Props = {
  issues: Issue[];
  validating: boolean;
  validationError: string | null;
  comparison: Comparison | null;
  methodExists: boolean;
  onJump: (issue: Issue) => void;
};

/** Errors and warnings of the draft, and how it compares with the published version. */
export function IssuePanel({
  issues,
  validating,
  validationError,
  comparison,
  methodExists,
  onJump,
}: Props) {
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");
  const ordered = [...errors, ...warnings];
  return (
    <aside className={styles.panel} aria-label="Checks">
      <h2 className={styles.panelTitle}>
        Checks{" "}
        <span className={styles.muted}>
          {validating
            ? "checking…"
            : `${errors.length} error${errors.length === 1 ? "" : "s"}, ${warnings.length} warning${warnings.length === 1 ? "" : "s"}`}
        </span>
      </h2>
      {validationError && (
        <p className={styles.warnText} role="alert">
          {validationError}
        </p>
      )}
      {ordered.length === 0 && !validating && !validationError && (
        <p className={styles.usedLine}>No issues found.</p>
      )}
      <ul className={styles.issueList} aria-label="Issues">
        {ordered.map((issue, i) => (
          <li key={`${issue.code}-${issue.path}-${i}`}>
            <button
              type="button"
              className={styles.issueButton}
              onClick={() => onJump(issue)}
            >
              <Badge
                variant={issue.severity === "error" ? "danger" : "warning"}
              >
                {issue.severity === "error" ? "Error" : "Warning"}
              </Badge>
              <span>{issue.message}</span>
              {issue.path && (
                <span className={styles.issuePath}>{issue.path}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <h3 className={styles.panelSub}>Compared with the published version</h3>
      {comparison ? (
        <div aria-label="Comparison">
          <p className={styles.usedLine}>
            <Badge variant={comparison.compatible ? "success" : "danger"}>
              {comparison.compatible ? "Compatible" : "Breaking"}
            </Badge>{" "}
            {comparison.changes.length === 0
              ? "No changes."
              : `${comparison.changes.length} change${comparison.changes.length === 1 ? "" : "s"}.`}
          </p>
          <ul className={styles.changeList}>
            {comparison.changes.map((c, i) => (
              <li key={`${c.path}-${i}`}>
                <Badge variant={c.breaking ? "danger" : "neutral"}>
                  {c.breaking ? "Breaking" : "Compatible"}
                </Badge>{" "}
                {c.message}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className={styles.usedLine}>
          {methodExists
            ? "The method has no published version yet."
            : "This is a new method, so there is nothing to compare with."}
        </p>
      )}
    </aside>
  );
}
