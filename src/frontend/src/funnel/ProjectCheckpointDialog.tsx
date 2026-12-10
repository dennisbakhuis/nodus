import { Button } from "../shared/Button";
import { Modal } from "../shared/Modal";
import { DecisionForm } from "./DecisionForm";
import { nextPhase, phaseLabel } from "./ProjectCommonSection";
import type { MethodDefinition } from "./methodTypes";
import type {
  CheckpointView,
  ProjectDetail,
  ProjectOutcome,
  RecordDecisionBody,
} from "./projectTypes";
import { describeOutcomeEffect } from "./outcomeText";
import { blockersOf } from "./projectNextStep";
import styles from "./ProjectPage.module.css";

type Props = {
  open: boolean;
  detail: ProjectDetail;
  checkpoint: CheckpointView;
  definition?: MethodDefinition | null;
  onBehalf?: boolean;
  onSubmit: (body: RecordDecisionBody) => Promise<unknown>;
  onClose: () => void;
};

/**
 * Explain in words what recording an outcome does to the project.
 *
 * @param outcome - The outcome as the server resolved it.
 * @param detail - The project detail, for phase labels.
 * @param checkpoint - The checkpoint the outcome belongs to.
 * @param definition - The pinned method definition, for path labels.
 */
export function describeOutcome(
  outcome: ProjectOutcome,
  detail: ProjectDetail,
  checkpoint: CheckpointView,
  definition?: MethodDefinition | null,
): string {
  return describeOutcomeEffect(outcome, {
    atPhaseEnd: checkpoint.position === "phase_end",
    nextPhaseLabel: nextPhase(detail)?.label ?? null,
    phaseLabelOf: (key) => phaseLabel(detail, key),
    definition,
  });
}

/** Record the result of a checkpoint, or an administrative record on behalf of its authority. */
export function ProjectCheckpointDialog({
  open,
  detail,
  checkpoint,
  definition,
  onBehalf = false,
  onSubmit,
  onClose,
}: Props) {
  const missing = checkpoint.readiness?.missing ?? [];
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        onBehalf
          ? `Record a decision taken elsewhere: ${checkpoint.label}`
          : `Record result: ${checkpoint.label}`
      }
    >
      <div className={styles.form}>
        {checkpoint.description && (
          <p className={styles.note}>{checkpoint.description}</p>
        )}
        <DecisionForm
          outcomes={checkpoint.outcomes}
          describe={(o) => describeOutcome(o, detail, checkpoint, definition)}
          authorities={checkpoint.authorities}
          decideAs={
            onBehalf
              ? checkpoint.authorities.map((a) => ({
                  authority_key: a.key,
                  mode: "admin_override" as const,
                }))
              : []
          }
          submitLabel={onBehalf ? "Record the decision" : "Record result"}
          warning={
            onBehalf
              ? "This is recorded by an administrator for a decision taken elsewhere. It is logged and marked as such in the decisions."
              : null
          }
          requireBehalf={onBehalf}
          behalfLabel="Who took the decision"
          authorityLabel="Decision-maker"
          blockedBy={blockersOf(checkpoint)}
          criteria={checkpoint.criteria}
          explainUnticked={checkpoint.rule === "team_records"}
          outcomeHint={checkpoint.outcome_hint}
          missing={missing}
          followUps={false}
          votes={false}
          rationaleUnlessPassing={false}
          onSubmit={onSubmit}
          onDone={onClose}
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
