import { formatDate } from "./ProjectCommonSection";
import { authorityNames } from "./decisionTypes";
import type { MethodDefinition } from "./methodTypes";
import type {
  CheckpointAttempt,
  CheckpointView,
  ProjectPhaseInfo,
} from "./projectTypes";
import styles from "./ProjectPage.module.css";

type Props = {
  phases: ProjectPhaseInfo[];
  currentKey: string;
  decisions: CheckpointAttempt[];
  nextCheckpoint: CheckpointView | null;
  definition?: MethodDefinition | null;
};

/**
 * Who decides a checkpoint, in words.
 *
 * @param checkpoint - The checkpoint view from the project detail.
 */
export function deciderText(checkpoint: CheckpointView): string {
  if (checkpoint.rule === "team_records") return "The project team records it";
  const names = checkpoint.authorities.map((a) => a.label).join(", ");
  return names ? `Decided by ${names}` : "Decided by its authority";
}

function leftDate(
  phaseKey: string,
  decisions: CheckpointAttempt[],
): string | null {
  const found = decisions.find(
    (d) =>
      d.phase_before === phaseKey &&
      d.phase_after !== phaseKey &&
      !d.superseded_by_id &&
      (d.kind === "advance" || d.effect === "advance"),
  );
  return found ? found.decision_date : null;
}

/** All phases of the pinned method version, the current one marked, and the next checkpoint. */
export function PhaseBar({
  phases,
  currentKey,
  decisions,
  nextCheckpoint,
  definition,
}: Props) {
  const currentIndex = phases.find((p) => p.key === currentKey)?.index ?? 0;
  const descriptions = new Map(
    (definition?.phases ?? []).map((p) => [p.key, p.description ?? ""]),
  );
  return (
    <div className={styles.phaseBar}>
      <ol className={styles.phases} aria-label="Phases">
        {phases.map((phase) => {
          const past = phase.index < currentIndex;
          const current = phase.key === currentKey;
          const date = past ? leftDate(phase.key, decisions) : null;
          const className = [
            styles.phase,
            past ? styles.phasePast : "",
            current ? styles.phaseCurrent : "",
          ].join(" ");
          return (
            <li
              key={phase.key}
              className={className}
              aria-current={current ? "step" : undefined}
              title={descriptions.get(phase.key) || undefined}
            >
              <span>
                {phase.index + 1}. {phase.label}
              </span>
              {past && (
                <span className={styles.phaseDate}>
                  {date ? `Decided ${formatDate(date)}` : "Passed"}
                </span>
              )}
              {current && <span className={styles.phaseDate}>Current</span>}
            </li>
          );
        })}
      </ol>
      {nextCheckpoint && (
        <div className={styles.nextCheckpoint}>
          <strong>Next checkpoint: {nextCheckpoint.label}</strong>
          <div>{deciderText(nextCheckpoint)}</div>
          {nextCheckpoint.state === "open" && nextCheckpoint.open_attempt && (
            <div>
              Submitted, waiting for{" "}
              {authorityNames(nextCheckpoint.open_attempt)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
