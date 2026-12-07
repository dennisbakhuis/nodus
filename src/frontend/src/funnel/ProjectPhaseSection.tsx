import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Button } from "../shared/Button";
import {
  ErrorNote,
  SectionCard,
  formatDate,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import { ProjectCheckpointDialog } from "./ProjectCheckpointDialog";
import { ProjectFieldsSection } from "./ProjectFieldsSection";
import { deciderText } from "./PhaseBar";
import { CheckpointStateBanner } from "./CheckpointStateBanner";
import { DeciderList } from "./DeciderList";
import { ProjectDecideDialog } from "./ProjectDecideDialog";
import { ProjectSubmitDialog } from "./ProjectSubmitDialog";
import type { MethodDefinition } from "./methodTypes";
import type { CheckpointView, CurrentStepView } from "./projectTypes";
import { submitCheckpoint } from "../api/decisions";
import {
  advanceProject,
  getProject,
  recordCheckpointDecision,
  updateProjectStep,
} from "../api/funnel";
import assessmentStyles from "./Assessment.module.css";
import styles from "./ProjectPage.module.css";
import { assessPath, reviewPath } from "./paths";

type Props = SectionProps & { definition?: MethodDefinition | null };

function DeliverableSlot({
  step,
  deliverable,
  readOnly,
  detail,
  apply,
}: {
  step: CurrentStepView;
  deliverable: CurrentStepView["deliverables"][number];
  readOnly: boolean;
} & SectionProps) {
  const saved = step.deliverable_values[deliverable.key] ?? "";
  const [value, setValue] = useState(saved);
  const { busy, error, run } = useAction();
  const dirty = value.trim() !== saved;

  async function save(event: FormEvent) {
    event.preventDefault();
    await run(() =>
      apply(
        updateProjectStep(detail.identifier, step.key, {
          deliverables: { [deliverable.key]: value.trim() || null },
        }),
      ),
    );
  }

  if (readOnly) {
    const isUrl = /^https?:\/\//.test(saved);
    return (
      <div className={styles.note}>
        {deliverable.label}:{" "}
        {saved ? (
          isUrl ? (
            <a href={saved} target="_blank" rel="noreferrer">
              {saved}
            </a>
          ) : (
            saved
          )
        ) : (
          "not provided"
        )}
      </div>
    );
  }
  return (
    <form className={styles.row} onSubmit={save}>
      <label className={styles.label} style={{ flex: 1, minWidth: 220 }}>
        {deliverable.label} ({deliverable.kind === "link" ? "link" : "text"})
        <input
          className={styles.input}
          type={deliverable.kind === "link" ? "url" : "text"}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      {dirty && (
        <Button type="submit" size="xs" disabled={busy}>
          Save {deliverable.label}
        </Button>
      )}
      <ErrorNote message={error} />
    </form>
  );
}

function StepRow({
  step,
  readOnly,
  detail,
  apply,
}: { step: CurrentStepView; readOnly: boolean } & SectionProps) {
  const { busy, error, run } = useAction();
  return (
    <li className={styles.item}>
      <div className={styles.grow}>
        <label className={styles.outcome}>
          <input
            type="checkbox"
            checked={step.done}
            disabled={readOnly || busy}
            onChange={(e) =>
              void run(() =>
                apply(
                  updateProjectStep(detail.identifier, step.key, {
                    done: e.target.checked,
                  }),
                ),
              )
            }
          />
          <span className={step.done ? styles.done : undefined}>
            {step.label}
          </span>
        </label>
        {step.description && <p className={styles.note}>{step.description}</p>}
        {step.done && step.done_by_name && (
          <p className={styles.note}>
            Done by {step.done_by_name}
            {step.done_at ? ` on ${formatDate(step.done_at)}` : ""}
          </p>
        )}
        {step.deliverables.map((d) => (
          <DeliverableSlot
            key={d.key}
            step={step}
            deliverable={d}
            readOnly={readOnly}
            detail={detail}
            apply={apply}
          />
        ))}
        <ErrorNote message={error} />
      </div>
    </li>
  );
}

function CheckpointBlock({
  checkpoint,
  detail,
  apply,
  definition,
}: { checkpoint: CheckpointView } & Props) {
  const [mode, setMode] = useState<
    "team" | "behalf" | "submit" | "decide" | null
  >(null);
  const [notice, setNotice] = useState<string | null>(null);
  const p = detail.permissions;
  const archived = Boolean(detail.archived_at);
  const active = detail.status === "active" || detail.status === "on_hold";
  const hasAssessment = checkpoint.form.questionnaires.length > 0;
  const assessment = checkpoint.assessment ?? null;
  const reviewing =
    checkpoint.open_attempt?.review_mode === "window" ||
    checkpoint.open_attempt?.review_mode === "decide";
  const canAssess =
    hasAssessment &&
    !archived &&
    !checkpoint.open_attempt &&
    checkpoint.state !== "passed" &&
    (assessment ? assessment.can_edit : p.can_edit);
  const assessLabel =
    assessment?.status === "draft"
      ? `Continue self-assessment (${assessment.answered} of ${assessment.total} answered)`
      : checkpoint.state === "not_passed"
        ? "Revise and resubmit"
        : "Start self-assessment";
  const canTeam =
    !hasAssessment &&
    checkpoint.rule === "team_records" &&
    p.can_record_team_checkpoints &&
    !archived &&
    active;
  const canBehalf =
    checkpoint.rule !== "team_records" &&
    p.can_record_authority_checkpoints &&
    !archived &&
    active;
  const latest = checkpoint.latest_decision;
  const openAttempt = checkpoint.open_attempt;
  const canSubmit =
    !hasAssessment &&
    checkpoint.rule === "authority_decides" &&
    checkpoint.can_submit &&
    !openAttempt &&
    !archived;
  const canDecide =
    Boolean(openAttempt) && checkpoint.can_decide && !archived && !reviewing;
  const canReview =
    reviewing &&
    !archived &&
    (openAttempt?.can_review ?? checkpoint.can_decide);
  const excluded =
    Boolean(openAttempt) &&
    !checkpoint.can_decide &&
    checkpoint.excluded_reason;

  return (
    <div className={styles.checkpoint} id={`checkpoint-${checkpoint.key}`}>
      <div className={styles.cardHeader}>
        <strong>{checkpoint.label}</strong>
        <span className={styles.note}>
          {checkpoint.passed
            ? "Passed"
            : openAttempt
              ? reviewing
                ? "Under review"
                : "Waiting for decision"
              : checkpoint.required
                ? "Required"
                : "Optional"}
        </span>
      </div>
      {checkpoint.description && (
        <p className={styles.note}>{checkpoint.description}</p>
      )}
      {checkpoint.rule === "authority_decides" &&
      checkpoint.deciders.length > 0 ? (
        <DeciderList authorities={checkpoint.deciders} showStatus />
      ) : (
        <p className={styles.note}>{deciderText(checkpoint)}</p>
      )}
      {checkpoint.rule !== "team_records" &&
        !(
          checkpoint.rule === "authority_decides" &&
          checkpoint.deciders.length > 0
        ) && (
          <p className={styles.note}>
            The decision is recorded by that authority.
          </p>
        )}
      {openAttempt && (
        <CheckpointStateBanner
          detail={detail}
          apply={apply}
          checkpoint={checkpoint}
          compact
        />
      )}
      {notice && (
        <p role="alert" className={styles.warning}>
          {notice}
        </p>
      )}
      {excluded && <p className={styles.note}>{checkpoint.excluded_reason}</p>}
      {latest && (
        <p className={styles.note}>
          Latest result: {latest.outcome_label ?? "recorded"} on{" "}
          {formatDate(latest.decision_date)}
        </p>
      )}
      <div className={styles.row}>
        {canAssess && (
          <Link
            to={assessPath(detail.identifier, checkpoint.key)}
            className={assessmentStyles.linkButton}
          >
            {assessLabel}
          </Link>
        )}
        {canTeam && (
          <Button size="sm" onClick={() => setMode("team")}>
            Record result
          </Button>
        )}
        {canSubmit && (
          <Button size="sm" onClick={() => setMode("submit")}>
            Submit for decision
          </Button>
        )}
        {canReview && openAttempt && (
          <Link
            to={reviewPath(detail.identifier, openAttempt.id)}
            className={assessmentStyles.linkButton}
          >
            Review this self-assessment
          </Link>
        )}
        {canDecide && (
          <Button size="sm" onClick={() => setMode("decide")}>
            Record decision
          </Button>
        )}
        {canBehalf && !openAttempt && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setMode("behalf")}
          >
            Record on behalf…
          </Button>
        )}
      </div>
      {mode === "submit" && (
        <ProjectSubmitDialog
          open
          detail={detail}
          checkpoint={checkpoint}
          onSubmit={(body) =>
            apply(submitCheckpoint(detail.identifier, checkpoint.key, body))
          }
          onClose={() => setMode(null)}
        />
      )}
      {mode === "decide" && (
        <ProjectDecideDialog
          open
          detail={detail}
          checkpoint={checkpoint}
          definition={definition}
          onSubmit={(body) =>
            apply(
              recordCheckpointDecision(detail.identifier, checkpoint.key, body),
            )
          }
          onConflict={(message) => {
            setNotice(message);
            setMode(null);
            void apply(getProject(detail.identifier)).catch(() => undefined);
          }}
          onClose={() => setMode(null)}
        />
      )}
      {(mode === "team" || mode === "behalf") && (
        <ProjectCheckpointDialog
          open
          detail={detail}
          checkpoint={checkpoint}
          definition={definition}
          onBehalf={mode === "behalf"}
          onSubmit={(body) =>
            apply(
              recordCheckpointDecision(detail.identifier, checkpoint.key, body),
            )
          }
          onClose={() => setMode(null)}
        />
      )}
    </div>
  );
}

/** The current phase: steps, deliverables, fields and checkpoints. */
export function ProjectPhaseSection({ detail, apply, definition }: Props) {
  const phase = detail.current_phase;
  const { busy, error, run } = useAction();
  const archived = Boolean(detail.archived_at);
  const readOnly = !detail.permissions.can_edit || archived;
  const fieldKeys = [
    ...new Set([
      ...phase.steps.flatMap((s) => s.fields),
      ...phase.checkpoints.flatMap((c) => c.form.fields),
      ...detail.fields.filter((f) => f.missing).map((f) => f.key),
    ]),
  ];
  const canAdvance =
    phase.can_advance_without_checkpoint &&
    detail.permissions.can_advance &&
    !archived;

  return (
    <SectionCard id="project-phase" title={`Current phase: ${phase.label}`}>
      {phase.description && <p style={{ margin: 0 }}>{phase.description}</p>}
      {detail.warnings.length > 0 && (
        <div className={styles.warnings}>
          {detail.warnings.map((w) => (
            <p key={w} className={styles.warning}>
              {w}
            </p>
          ))}
        </div>
      )}
      {phase.steps.length > 0 ? (
        <ul className={styles.list} aria-label="Steps">
          {phase.steps.map((step) => (
            <StepRow
              key={step.key}
              step={step}
              readOnly={readOnly}
              detail={detail}
              apply={apply}
            />
          ))}
        </ul>
      ) : (
        <p className={styles.note}>No steps apply in this phase.</p>
      )}
      <ProjectFieldsSection
        detail={detail}
        apply={apply}
        fieldKeys={fieldKeys}
        readOnly={readOnly}
      />
      {phase.checkpoints.map((checkpoint) => (
        <CheckpointBlock
          key={checkpoint.key}
          checkpoint={checkpoint}
          detail={detail}
          apply={apply}
          definition={definition}
        />
      ))}
      {canAdvance && (
        <div>
          <Button
            disabled={busy}
            onClick={() =>
              void run(() => apply(advanceProject(detail.identifier)))
            }
          >
            Move to next phase
          </Button>
        </div>
      )}
      <ErrorNote message={error} />
    </SectionCard>
  );
}
