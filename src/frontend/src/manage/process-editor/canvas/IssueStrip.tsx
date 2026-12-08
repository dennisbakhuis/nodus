import type {
  Comparison,
  Issue,
  MethodDefinition,
} from "../../../funnel/methodTypes";
import { Badge } from "../../../shared/Badge";
import { Icon } from "../../../shared/Icon";
import { ChangeList } from "../../process-publish/ChangeList";
import { describeLocation } from "../issues";
import styles from "./Canvas.module.css";

type Props = {
  open: boolean;
  onToggle: () => void;
  issues: Issue[];
  validating: boolean;
  validationError: string | null;
  comparison: Comparison | null;
  def: MethodDefinition;
  methodExists: boolean;
  onJump: (issue: Issue) => void;
};

const LIST_ID = "editor-issue-strip";

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** The checks of the draft as a strip along the bottom of the workspace. */
export function IssueStrip({
  open,
  onToggle,
  issues,
  validating,
  validationError,
  comparison,
  def,
  methodExists,
  onJump,
}: Props) {
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");
  const ordered = [...errors, ...warnings];
  const summary = validating
    ? "checking…"
    : `${plural(errors.length, "error")}, ${plural(warnings.length, "warning")}`;
  const compared = comparison
    ? `${comparison.compatible ? "Compatible" : "Breaking"} with the published version, ${plural(comparison.changes.length, "change")}`
    : methodExists
      ? "No published version yet"
      : "New method, nothing to compare with";

  return (
    <section className={styles.strip} aria-label="Checks">
      <div className={styles.stripHead}>
        <button
          type="button"
          className={styles.stripToggle}
          aria-expanded={open}
          aria-controls={LIST_ID}
          onClick={onToggle}
        >
          <Icon name="chevron-right" size={14} className="nd-chevron" />
          <span className={styles.stripTitle}>Checks</span>
          <span
            className="nd-status"
            data-tone={
              errors.length > 0
                ? "danger"
                : warnings.length > 0
                  ? "warning"
                  : "quiet"
            }
          >
            {summary}
          </span>
        </button>
        <span className={styles.stripCompare}>{compared}</span>
      </div>
      {open && (
        <div id={LIST_ID} className={styles.stripBody}>
          {validationError && (
            <p className={styles.stripAlert} role="alert">
              {validationError}
            </p>
          )}
          {ordered.length === 0 && !validating && !validationError && (
            <p className={styles.stripEmpty}>No issues found.</p>
          )}
          {ordered.length > 0 && (
            <ul className={styles.stripList} aria-label="Issues">
              {ordered.map((issue, i) => (
                <li key={`${issue.code}-${issue.path}-${i}`}>
                  <button
                    type="button"
                    className={styles.stripIssue}
                    onClick={() => onJump(issue)}
                  >
                    <Badge
                      variant={
                        issue.severity === "error" ? "danger" : "warning"
                      }
                    >
                      {issue.severity === "error" ? "Error" : "Warning"}
                    </Badge>
                    <span>{issue.message}</span>
                    {issue.path && (
                      <span className={styles.stripWhere} title={issue.path}>
                        {describeLocation(def, issue.path)}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {comparison && comparison.changes.length > 0 && (
            <details className={styles.stripChanges}>
              <summary>Changes since the published version</summary>
              <ChangeList
                changes={comparison.changes}
                def={def}
                label="Changes"
              />
            </details>
          )}
        </div>
      )}
    </section>
  );
}
