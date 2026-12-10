import { Button } from "../shared/Button";
import { Modal } from "../shared/Modal";
import { AttemptEvidence } from "./AttemptEvidence";
import { DecisionForm } from "./DecisionForm";
import { describeOutcome } from "./ProjectCheckpointDialog";
import type { MethodDefinition } from "./methodTypes";
import type {
  CheckpointView,
  ProjectDetail,
  RecordDecisionBody,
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
  const attempt = checkpoint.open_attempt;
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
        <AttemptEvidence attempt={attempt} />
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
