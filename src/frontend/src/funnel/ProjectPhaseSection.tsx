import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import {
  ErrorNote,
  SectionCard,
  formatDate,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import { ProjectCheckpointDialog } from "./ProjectCheckpointDialog";
import { ProjectFieldsSection, countFields } from "./ProjectFieldsSection";
import { SubmitFirstNote } from "./ProjectDecisionsSection";
import { CheckpointStateBanner } from "./CheckpointStateBanner";
import { DeciderList } from "./DeciderList";
import { Chip } from "./Chip";
import { CheckpointGlyph } from "./CheckpointGlyph";
import {
  CheckpointHelp,
  HelpDisclosure,
  StepHelp,
  deciderNames,
} from "./CheckpointHelp";
import { HelpMarkdown } from "../help/HelpMarkdown";
import { ProjectDecideDialog } from "./ProjectDecideDialog";
import { ProjectSubmitDialog } from "./ProjectSubmitDialog";
import type { MethodDefinition } from "./methodTypes";
import {
  pluralise,
  type CheckpointView,
  type CurrentStepView,
} from "./projectTypes";
import { submitCheckpoint } from "../api/decisions";
import {
  advanceProject,
  getProject,
  recordCheckpointDecision,
  updateProjectStep,
} from "../api/funnel";
import styles from "./ProjectPage.module.css";
import phaseStyles from "./ProjectPhase.module.css";
import { assessPath, reviewPath } from "./paths";
import { blockersOf, waitsForText } from "./projectNextStep";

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
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useAction();
  const isLink = deliverable.kind === "link";
  const isUrl = /^https?:\/\//.test(saved);

  async function save(event: FormEvent) {
    event.preventDefault();
    const ok = await run(() =>
      apply(
        updateProjectStep(detail.identifier, step.key, {
          deliverables: { [deliverable.key]: value.trim() || null },
        }),
      ),
    );
    if (ok) setEditing(false);
  }

  const shown = saved ? (
    isUrl ? (
      <a href={saved} target="_blank" rel="noreferrer">
        {saved}
      </a>
    ) : (
      saved
    )
  ) : (
    "not provided"
  );

  if (readOnly) {
    return (
      <div className={styles.note}>
        {deliverable.label}: {shown}
      </div>
    );
  }
  if (editing) {
    return (
      <form className={phaseStyles.slotForm} onSubmit={save}>
        <label className={styles.label}>
          {deliverable.label} ({isLink ? "link" : "text"})
          <input
            className={styles.input}
            type={isLink ? "url" : "text"}
            value={value}
            autoFocus
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <Button type="submit" size="xs" disabled={busy}>
          Save {deliverable.label}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => {
            setValue(saved);
            setEditing(false);
          }}
        >
          Cancel
        </Button>
        <ErrorNote message={error} />
      </form>
    );
  }
  return (
    <div className={phaseStyles.slot}>
      <span className={styles.note}>
        {deliverable.label}
        {saved ? ":" : ""}
      </span>
      {saved && <span>{shown}</span>}
      <button
        type="button"
        className={phaseStyles.addChip}
        aria-label={`${saved ? "Change" : "Add"} ${deliverable.label}`}
        onClick={() => setEditing(true)}
      >
        {saved ? "Change" : isLink ? "Add link" : "Add text"}
      </button>
    </div>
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
    <li className={phaseStyles.step}>
      <label className={phaseStyles.stepRow}>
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
      <div className={phaseStyles.stepDetail}>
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
        <StepHelp help={step.help} />
        <ErrorNote message={error} />
      </div>
    </li>
  );
}

function StatusChip({ checkpoint }: { checkpoint: CheckpointView }) {
  const attempt = checkpoint.open_attempt;
  if (checkpoint.passed) {
    const date = checkpoint.latest_decision?.decision_date;
    return (
      <Chip tone="success">Passed{date ? ` ${formatDate(date)}` : ""}</Chip>
    );
  }
  if (attempt) {
    const reviewing =
      attempt.review_mode === "window" || attempt.review_mode === "decide";
    return (
      <Chip tone="info">
        {reviewing ? "Under review" : "Waiting for decision"}
      </Chip>
    );
  }
  if (checkpoint.state === "not_passed") {
    return <Chip tone="warning">Returned</Chip>;
  }
  return (
    <Chip tone="neutral">{checkpoint.required ? "To do" : "Optional"}</Chip>
  );
}

function deciderText(checkpoint: CheckpointView): string {
  switch (checkpoint.rule) {
    case "team_records":
      return "Your team checks this itself";
    case "auto_if_safe":
      return "Automatic when no review is needed";
    case "objection_window":
      return `Can object: ${deciderNames(checkpoint)}`;
    default:
      return `Decides: ${deciderNames(checkpoint)}`;
  }
}

function DeciderChip({ checkpoint }: { checkpoint: CheckpointView }) {
  return <span className={phaseStyles.decider}>{deciderText(checkpoint)}</span>;
}

function CheckpointBlock({
  checkpoint,
  detail,
  apply,
  definition,
  isNext,
}: { checkpoint: CheckpointView; isNext: boolean } & Props) {
  const [expanded, setExpanded] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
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
  const blockers = checkpoint.passed ? [] : blockersOf(checkpoint);
  const canSubmit =
    !hasAssessment &&
    (checkpoint.rule === "authority_decides" ||
      checkpoint.rule === "objection_window") &&
    checkpoint.can_submit &&
    blockers.length === 0 &&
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

  const emptyTeam = checkpoint.deciders.find(
    (d) => d.kind === "team" && d.bound && d.team && d.members.length === 0,
  );

  if (checkpoint.passed && !expanded) {
    return (
      <div
        className={phaseStyles.collapsed}
        id={`checkpoint-${checkpoint.key}`}
      >
        <CheckpointGlyph rule={checkpoint.rule} />
        <strong>{checkpoint.label}</strong>
        <StatusChip checkpoint={checkpoint} />
        {latest?.outcome_label && (
          <span className={styles.note}>{latest.outcome_label}</span>
        )}
        <button
          type="button"
          className={phaseStyles.textButton}
          aria-expanded={false}
          aria-label={`Show ${checkpoint.label}`}
          onClick={() => setExpanded(true)}
        >
          Show
        </button>
      </div>
    );
  }

  return (
    <div
      className={phaseStyles.checkpoint}
      id={`checkpoint-${checkpoint.key}`}
      data-next={isNext || undefined}
    >
      <div className={phaseStyles.cardTitleRow}>
        <CheckpointGlyph rule={checkpoint.rule} />
        <strong>{checkpoint.label}</strong>
        <StatusChip checkpoint={checkpoint} />
        <DeciderChip checkpoint={checkpoint} />
        {checkpoint.passed && (
          <button
            type="button"
            className={phaseStyles.textButton}
            aria-expanded
            aria-label={`Hide ${checkpoint.label}`}
            onClick={() => setExpanded(false)}
          >
            Hide
          </button>
        )}
      </div>
      {checkpoint.description && (
        <p className={styles.note}>{checkpoint.description}</p>
      )}
      {openAttempt ? (
        <DeciderList
          authorities={checkpoint.deciders}
          showStatus
          isAdmin={p.is_admin}
        />
      ) : (
        emptyTeam &&
        p.is_admin && (
          <p className={styles.warning}>
            {emptyTeam.team?.name} has no members, so only an administrator can
            decide. <Link to="/manage/teams">Add members in Manage, Teams</Link>
            .
          </p>
        )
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
      {blockers.length > 0 && (
        <p className={styles.note}>{waitsForText(blockers)}</p>
      )}
      {excluded && <p className={styles.note}>{checkpoint.excluded_reason}</p>}
      <SubmitFirstNote checkpoint={checkpoint} className={styles.note} />
      {latest && !checkpoint.passed && (
        <p className={styles.note}>
          Latest result: {latest.outcome_label ?? "recorded"} on{" "}
          {formatDate(latest.decision_date)}
        </p>
      )}
      <div className={styles.row}>
        {canAssess && (
          <Link
            to={assessPath(detail.identifier, checkpoint.key)}
            className={`nd-btn nd-btn--secondary ${phaseStyles.linkBtn}`}
          >
            {assessLabel}
          </Link>
        )}
        {canTeam && (
          <Button size="sm" variant="secondary" onClick={() => setMode("team")}>
            Record result
          </Button>
        )}
        {canSubmit && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setMode("submit")}
          >
            {checkpoint.rule === "objection_window"
              ? "Submit for review"
              : "Submit for decision"}
          </Button>
        )}
        {canReview && openAttempt && (
          <Link
            to={reviewPath(detail.identifier, openAttempt.id)}
            className={`nd-btn nd-btn--secondary ${phaseStyles.linkBtn}`}
          >
            {hasAssessment
              ? "Review this self-assessment"
              : "Review this submission"}
          </Link>
        )}
        {canDecide && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setMode("decide")}
          >
            Record decision
          </Button>
        )}
        {canBehalf && !openAttempt && (
          <div
            className={phaseStyles.moreMenu}
            onKeyDown={(e) => {
              if (e.key === "Escape") setMoreOpen(false);
            }}
          >
            <Button
              size="sm"
              variant="secondary"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
            >
              More
              <Icon name="chevron-down" size={12} />
            </Button>
            {moreOpen && (
              <div role="menu" className={`nd-menu ${phaseStyles.moreList}`}>
                <button
                  type="button"
                  role="menuitem"
                  className="nd-menu__item"
                  onClick={() => {
                    setMoreOpen(false);
                    setMode("behalf");
                  }}
                >
                  Record a decision taken elsewhere
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      <CheckpointHelp
        checkpoint={checkpoint}
        detail={detail}
        definition={definition}
      />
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

function Progress({ done, total }: { done: number; total: number }) {
  const left = total - done;
  return (
    <div className={phaseStyles.progressLine}>
      <span
        className={phaseStyles.bar}
        role="progressbar"
        aria-label="Steps done"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <span
          className={phaseStyles.barFill}
          style={{ width: `${total === 0 ? 0 : (done / total) * 100}%` }}
        />
      </span>
      <span>
        {left === 0
          ? `All ${total} ${total === 1 ? "step" : "steps"} done`
          : `${left} ${left === 1 ? "step" : "steps"} still to do`}
      </span>
    </div>
  );
}

/** The current phase: steps, deliverables, fields and checkpoints in three blocks. */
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
  const problems = detail.warnings;
  const stepsDone = phase.steps.filter((s) => s.done).length;
  const fieldCount = countFields(detail, fieldKeys);
  const passed = phase.checkpoints.filter((c) => c.passed).length;
  const nextKey =
    (
      phase.checkpoints.find((c) => !c.passed && c.required) ??
      phase.checkpoints.find((c) => !c.passed)
    )?.key ?? null;
  const hasFields = fieldCount.total > 0;
  const hasCheckpoints = phase.checkpoints.length > 0;
  const fieldsNumber = 2;
  const decisionNumber = hasFields ? 3 : 2;

  return (
    <SectionCard id="project-phase" title={`Current phase: ${phase.label}`}>
      {phase.description && <p style={{ margin: 0 }}>{phase.description}</p>}
      {phase.help?.trim() && (
        <HelpDisclosure summary="About this phase">
          <HelpMarkdown source={phase.help} variant="compact" />
        </HelpDisclosure>
      )}
      {problems.length > 0 && (
        <div className={styles.warnings}>
          {problems.map((w) => (
            <p key={w} className={styles.warning}>
              {w}
            </p>
          ))}
        </div>
      )}
      <section className={phaseStyles.block} aria-labelledby="phase-block-work">
        {phase.steps.length > 0 ? (
          <>
            <h3 id="phase-block-work" className={phaseStyles.blockTitle}>
              1. Do the work ({stepsDone} of{" "}
              {pluralise(phase.steps.length, "step")})
            </h3>
            <Progress done={stepsDone} total={phase.steps.length} />
            <ul className={phaseStyles.steps} aria-label="Steps">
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
          </>
        ) : (
          <>
            <h3 id="phase-block-work" className={phaseStyles.blockTitle}>
              1. Do the work
            </h3>
            <p className={styles.note}>No steps apply in this phase.</p>
          </>
        )}
      </section>
      {hasFields && (
        <section
          className={phaseStyles.block}
          aria-labelledby="phase-block-details"
        >
          <h3 id="phase-block-details" className={phaseStyles.blockTitle}>
            {fieldsNumber}. Fill in the details ({fieldCount.filled} of{" "}
            {fieldCount.total})
          </h3>
          <ProjectFieldsSection
            detail={detail}
            apply={apply}
            fieldKeys={fieldKeys}
            readOnly={readOnly}
            showTitle={false}
          />
        </section>
      )}
      {(hasCheckpoints || canAdvance) && (
        <section
          className={phaseStyles.block}
          aria-labelledby="phase-block-decision"
        >
          <h3 id="phase-block-decision" className={phaseStyles.blockTitle}>
            {decisionNumber}. Get the decision
            {hasCheckpoints
              ? ` (${passed} of ${pluralise(phase.checkpoints.length, "checkpoint")})`
              : ""}
          </h3>
          {phase.checkpoints.map((checkpoint) => (
            <CheckpointBlock
              key={checkpoint.key}
              checkpoint={checkpoint}
              isNext={checkpoint.key === nextKey}
              detail={detail}
              apply={apply}
              definition={definition}
            />
          ))}
          {canAdvance && (
            <div>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(() => apply(advanceProject(detail.identifier)))
                }
              >
                Move to next phase
              </Button>
            </div>
          )}
        </section>
      )}
      <ErrorNote message={error} />
    </SectionCard>
  );
}
