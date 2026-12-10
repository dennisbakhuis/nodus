import { Button } from "../shared/Button";
import { Modal } from "../shared/Modal";
import { AttemptEvidence } from "./AttemptEvidence";
import type {
  AttemptBase,
  CheckpointAttemptView,
  Snapshot,
} from "./decisionTypes";
import { DecisionForm } from "./DecisionForm";
import { describeOutcome } from "./ProjectCheckpointDialog";
import type { MethodDefinition } from "./methodTypes";
import type {
  AttemptDecideExtras,
  CheckpointView,
  ProjectDetail,
  RecordDecisionBody,
  SnapshotFieldExtras,
} from "./projectTypes";
import styles from "./ProjectPage.module.css";

type Props = {
  open: boolean;
  detail: ProjectDetail;
  checkpoint: CheckpointView;
  definition?: MethodDefinition | null;
  onSubmit: (body: RecordDecisionBody) => Promise<unknown>;
  onConflict?: (message: string) => void;
  onClose: () => void;
};

/**
 * What the decision rests on that is missing: live while the checkpoint is
 * in the current phase, else as frozen at submission.
 *
 * @param attempt - The open submission with the 0.10 additions.
 * @param checkpoint - The checkpoint, with its live readiness, when known.
 */
export function missingOf(
  attempt: AttemptDecideExtras,
  checkpoint?: Pick<CheckpointView, "readiness"> | null,
) {
  return (
    attempt.readiness?.missing ??
    checkpoint?.readiness?.missing ??
    attempt.missing_at_submission ??
    []
  );
}

/**
 * Prefill of "Recorded on behalf of": only for someone who is not a decider.
 *
 * @param attempt - The open submission with the 0.10 additions.
 */
export function behalfDefault(attempt: AttemptDecideExtras): string | null {
  return attempt.caller_role && attempt.caller_role !== "decider"
    ? (attempt.on_behalf_default ?? null)
    : null;
}

/**
 * The submission with each frozen field value replaced by its display text,
 * so choice fields read as their labels in the evidence.
 *
 * @param attempt - The submission as loaded.
 */
export function withDisplayValues<T extends AttemptBase>(attempt: T): T {
  const snapshot = attempt.snapshot;
  if (!snapshot) return attempt;
  const fields: (Snapshot["fields"][number] & SnapshotFieldExtras)[] =
    snapshot.fields;
  return {
    ...attempt,
    snapshot: {
      ...snapshot,
      fields: fields.map((f) => ({
        ...f,
        value: f.display ?? f.value,
      })),
    },
  };
}

/** Record the decision of an authority on a submitted checkpoint. */
export function ProjectDecideDialog({
  open,
  detail,
  checkpoint,
  definition,
  onSubmit,
  onConflict,
  onClose,
}: Props) {
  const attempt: (CheckpointAttemptView & AttemptDecideExtras) | null =
    checkpoint.open_attempt;
  if (!attempt) return null;
  const overrideOnly =
    checkpoint.decide_as.length > 0 &&
    checkpoint.decide_as.every((d) => d.mode === "admin_override");
  const warning = overrideOnly
    ? "You are not one of the deciders. This is recorded as an override by an administrator and is logged."
    : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Record decision: ${checkpoint.label}`}
    >
      <div className={styles.form}>
        <AttemptEvidence attempt={withDisplayValues(attempt)} />
        <hr
          style={{
            width: "100%",
            margin: 0,
            border: "none",
            borderTop: "var(--rule)",
          }}
        />
        <DecisionForm
          attemptId={attempt.id}
          outcomes={checkpoint.outcomes}
          describe={(o) => describeOutcome(o, detail, checkpoint, definition)}
          authorities={attempt.authorities}
          decideAs={checkpoint.decide_as}
          submitLabel="Record decision"
          warning={warning}
          blockedBy={checkpoint.blocked_by}
          criteria={attempt.criteria ?? []}
          outcomeHint={attempt.outcome_hint}
          missing={missingOf(attempt, checkpoint)}
          onBehalfDefault={behalfDefault(attempt)}
          onSubmit={onSubmit}
          onDone={onClose}
          onConflict={onConflict}
          extraActions={
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
          }
        />
      </div>
    </Modal>
  );
}
