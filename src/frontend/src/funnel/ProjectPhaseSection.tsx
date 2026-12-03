import { useState, type FormEvent } from "react";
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
import type { MethodDefinition } from "./methodTypes";
import type { CheckpointView, CurrentStepView } from "./projectTypes";
import {
  advanceProject,
  recordCheckpointDecision,
  updateProjectStep,
} from "../api/funnel";
import styles from "./ProjectPage.module.css";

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
  const [mode, setMode] = useState<"team" | "behalf" | null>(null);
  const p = detail.permissions;
  const archived = Boolean(detail.archived_at);
  const active = detail.status === "active" || detail.status === "on_hold";
  const canTeam =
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

  return (
    <div className={styles.checkpoint}>
      <div className={styles.cardHeader}>
        <strong>{checkpoint.label}</strong>
        <span className={styles.note}>
          {checkpoint.passed
            ? "Passed"
            : checkpoint.required
              ? "Required"
              : "Optional"}
        </span>
      </div>
      {checkpoint.description && (
        <p className={styles.note}>{checkpoint.description}</p>
      )}
      <p className={styles.note}>{deciderText(checkpoint)}</p>
      {checkpoint.rule !== "team_records" && (
        <p className={styles.note}>
          The decision is recorded by that authority.
        </p>
      )}
      {latest && (
        <p className={styles.note}>
          Latest result: {latest.outcome_label ?? "recorded"} on{" "}
          {formatDate(latest.decision_date)}
        </p>
      )}
      <div className={styles.row}>
        {canTeam && (
          <Button size="sm" onClick={() => setMode("team")}>
            Record result
          </Button>
        )}
        {canBehalf && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setMode("behalf")}
          >
            Record on behalf…
          </Button>
        )}
      </div>
      {mode && (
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
