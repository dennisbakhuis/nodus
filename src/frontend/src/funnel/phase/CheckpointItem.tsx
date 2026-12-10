import { useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { Button } from "../../shared/Button";
import { Icon } from "../../shared/Icon";
import { formatDate, type SectionProps } from "../ProjectCommonSection";
import { ProjectCheckpointDialog } from "../ProjectCheckpointDialog";
import { ProjectSubmitDialog } from "../ProjectSubmitDialog";
import { Chip } from "../Chip";
import { CheckpointGlyph } from "../CheckpointGlyph";
import { CheckpointHelp, deciderNames } from "../CheckpointHelp";
import type { AuthorityState } from "../decisionTypes";
import type { MethodDefinition } from "../methodTypes";
import type {
  AuthorityStateExtras,
  CheckpointView,
  PathItem,
  ReadinessItem,
  StepDeliverable,
} from "../projectTypes";
import { submitCheckpoint } from "../../api/decisions";
import { recordCheckpointDecision } from "../../api/funnel";
import { assessPath, decidePath, reviewPath } from "../paths";
import { blockersOf, waitsForText } from "../projectNextStep";
import { checkpointAnchor, type PhaseViewer } from "./pathModel";
import { DeliverableSlot } from "./StepItem";
import styles from "../ProjectPhase.module.css";

type Props = SectionProps & {
  checkpoint: CheckpointView;
  item: PathItem;
  open: boolean;
  onToggle: () => void;
  viewer: PhaseViewer;
  definition?: MethodDefinition | null;
  isAdmin: boolean;
  /** Whether the project can be changed by the caller. */
  readOnly: boolean;
  /** Documents the checkpoint rests on that a step of another phase owns. */
  earlier: ReadinessItem[];
  /** Element id of where a readiness item lives; null when not on the page. */
  targetOf: (item: ReadinessItem) => string | null;
  onReveal: (id: string) => void;
};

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

type Hint = { key: string; kind: "team_not_linked" | "team_without_members" };

function adminHints(checkpoint: CheckpointView): (Hint & {
  authority: AuthorityState;
})[] {
  return checkpoint.deciders.flatMap((authority) => {
    const sent = (authority as AuthorityState & AuthorityStateExtras)
      .admin_hint;
    let kind: Hint["kind"] | null = sent ?? null;
    if (sent === undefined && authority.kind === "team") {
      if (!authority.bound || !authority.team) kind = "team_not_linked";
      else if (authority.members.length === 0) kind = "team_without_members";
    }
    return kind ? [{ key: authority.key, kind, authority }] : [];
  });
}

type MenuEntry =
  | { label: string; onSelect: () => void }
  | { label: string; to: string };

function MoreMenu({ label, entries }: { label: string; entries: MenuEntry[] }) {
  const [open, setOpen] = useState(false);
  if (entries.length === 0) return null;
  return (
    <div
      className={styles.moreMenu}
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <Button
        size="sm"
        variant="secondary"
        aria-haspopup="menu"
        aria-expanded={open}
        title={label}
        onClick={() => setOpen((v) => !v)}
      >
        More
        <Icon name="chevron-down" size={12} />
      </Button>
      {open && (
        <div role="menu" className={`nd-menu ${styles.moreList}`}>
          {entries.map((entry) =>
            "to" in entry ? (
              <Link
                key={entry.label}
                role="menuitem"
                className="nd-menu__item"
                to={entry.to}
              >
                {entry.label}
              </Link>
            ) : (
              <button
                key={entry.label}
                type="button"
                role="menuitem"
                className="nd-menu__item"
                onClick={() => {
                  setOpen(false);
                  entry.onSelect();
                }}
              >
                {entry.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

function ReadinessLine({
  checkpoint,
  targetOf,
  onReveal,
}: Pick<Props, "checkpoint" | "targetOf" | "onReveal">) {
  const readiness = checkpoint.readiness;
  if (!readiness || readiness.missing_count === 0) return null;
  const follow = (id: string) => (event: MouseEvent) => {
    event.preventDefault();
    onReveal(id);
  };
  return (
    <p className={styles.readiness}>
      {readiness.missing_count} of {readiness.item_count}{" "}
      {readiness.item_count === 1 ? "thing" : "things"} this decision rests on{" "}
      {readiness.missing_count === 1 ? "is" : "are"} missing:{" "}
      {readiness.missing.map((item, index) => {
        const id = targetOf(item);
        return (
          <span key={`${item.kind}-${item.step_key ?? ""}-${item.key}`}>
            {index > 0 && ", "}
            {id ? (
              <a href={`#${id}`} onClick={follow(id)}>
                {item.label}
              </a>
            ) : (
              item.label
            )}
          </span>
        );
      })}
    </p>
  );
}

function methodDeliverable(
  definition: MethodDefinition | null | undefined,
  item: ReadinessItem,
): StepDeliverable {
  const found = definition?.phases
    .find((p) => p.key === item.phase_key)
    ?.steps?.find((s) => s.key === item.step_key)
    ?.deliverables?.find((d) => d.key === item.key);
  return {
    key: item.key,
    label: item.label,
    kind: found?.kind ?? "link",
    description: found?.description,
    template_url: found?.template_url ?? null,
  };
}

/** Slots for the documents a step of another phase owns, saved to that step. */
function EarlierDocuments({
  checkpoint,
  items,
  definition,
  readOnly,
  detail,
  apply,
}: SectionProps & {
  checkpoint: CheckpointView;
  items: ReadinessItem[];
  definition?: MethodDefinition | null;
  readOnly: boolean;
}) {
  const headingId = `${checkpointAnchor(checkpoint.key)}-earlier`;
  return (
    <section className={styles.earlier} aria-labelledby={headingId}>
      <h4 id={headingId} className={styles.earlierTitle}>
        From an earlier phase
      </h4>
      {items.map((item) => (
        <DeliverableSlot
          key={`${item.step_key}-${item.key}`}
          stepKey={item.step_key!}
          saved={
            detail.progress[item.step_key!]?.deliverables?.[item.key] ?? ""
          }
          deliverable={methodDeliverable(definition, item)}
          readOnly={readOnly}
          needed={!item.present}
          detail={detail}
          apply={apply}
        />
      ))}
    </section>
  );
}

/**
 * A checkpoint at its place in the phase path: one line with glyph, label,
 * status, who decides and the action; below it, when open, what the decision
 * still lacks and how the checkpoint works. A passed checkpoint is one line
 * with a Show toggle; an optional one that has not started is one muted line
 * with its actions under More.
 */
export function CheckpointItem({
  checkpoint,
  item,
  open,
  onToggle,
  viewer,
  detail,
  apply,
  definition,
  isAdmin,
  readOnly,
  earlier,
  targetOf,
  onReveal,
}: Props) {
  const [mode, setMode] = useState<"team" | "behalf" | "submit" | null>(null);
  const p = detail.permissions;
  const archived = Boolean(detail.archived_at);
  const active = detail.status === "active" || detail.status === "on_hold";
  const editor = viewer === "editor";
  const evidence = viewer !== "editor";
  const hasAssessment = checkpoint.form.questionnaires.length > 0;
  const assessment = checkpoint.assessment ?? null;
  const openAttempt = checkpoint.open_attempt;
  const reviewing =
    openAttempt?.review_mode === "window" ||
    openAttempt?.review_mode === "decide";
  const canAssess =
    editor &&
    hasAssessment &&
    !archived &&
    !openAttempt &&
    checkpoint.state !== "passed" &&
    (assessment ? assessment.can_edit : p.can_edit);
  const assessLabel =
    assessment?.status === "draft"
      ? `Continue self-assessment (${assessment.answered} of ${assessment.total} answered)`
      : checkpoint.state === "not_passed"
        ? "Revise and resubmit"
        : "Start self-assessment";
  const canTeam =
    editor &&
    !hasAssessment &&
    checkpoint.rule === "team_records" &&
    p.can_record_team_checkpoints &&
    !archived &&
    active;
  const canBehalf =
    editor &&
    checkpoint.rule !== "team_records" &&
    p.can_record_authority_checkpoints &&
    !archived &&
    active &&
    !openAttempt;
  const latest = checkpoint.latest_decision;
  const blockers = checkpoint.passed ? [] : blockersOf(checkpoint);
  const canSubmit =
    editor &&
    !hasAssessment &&
    (checkpoint.rule === "authority_decides" ||
      checkpoint.rule === "objection_window") &&
    checkpoint.can_submit &&
    blockers.length === 0 &&
    !openAttempt &&
    !archived;
  const canDecide =
    viewer !== "reader" &&
    Boolean(openAttempt) &&
    checkpoint.can_decide &&
    !archived &&
    !reviewing;
  const canReview =
    viewer !== "reader" &&
    reviewing &&
    !archived &&
    (openAttempt?.can_review ?? checkpoint.can_decide);
  const excluded =
    Boolean(openAttempt) && !checkpoint.can_decide && checkpoint.excluded_reason
      ? checkpoint.excluded_reason
      : null;
  const optionalIdle =
    !checkpoint.required &&
    !checkpoint.passed &&
    !openAttempt &&
    checkpoint.state !== "not_passed";
  const submitLabel =
    checkpoint.rule === "objection_window"
      ? "Submit for review"
      : "Submit for decision";
  const reviewLabel = hasAssessment
    ? "Review this self-assessment"
    : "Review this submission";
  const hints = isAdmin ? adminHints(checkpoint) : [];
  const bodyId = `${checkpointAnchor(checkpoint.key)}-body`;

  const menu: MenuEntry[] = [];
  if (optionalIdle) {
    if (canAssess) {
      menu.push({
        label: assessLabel,
        to: assessPath(detail.identifier, checkpoint.key),
      });
    }
    if (canTeam) {
      menu.push({ label: "Record result", onSelect: () => setMode("team") });
    }
    if (canSubmit) {
      menu.push({ label: submitLabel, onSelect: () => setMode("submit") });
    }
  }
  if (canBehalf) {
    menu.push({
      label: "Record a decision taken elsewhere",
      onSelect: () => setMode("behalf"),
    });
  }

  const actions = (
    <>
      {!optionalIdle && canAssess && (
        <Link
          to={assessPath(detail.identifier, checkpoint.key)}
          className={`nd-btn nd-btn--secondary ${styles.linkBtn}`}
        >
          {assessLabel}
        </Link>
      )}
      {!optionalIdle && canTeam && (
        <Button size="sm" variant="secondary" onClick={() => setMode("team")}>
          Record result
        </Button>
      )}
      {!optionalIdle && canSubmit && (
        <Button size="sm" variant="secondary" onClick={() => setMode("submit")}>
          {submitLabel}
        </Button>
      )}
      {canReview && openAttempt && (
        <Link
          to={reviewPath(detail.identifier, openAttempt.id)}
          className={`nd-btn nd-btn--secondary ${styles.linkBtn}`}
        >
          {reviewLabel}
        </Link>
      )}
      {canDecide && (
        <Link
          to={decidePath(detail.identifier, checkpoint.key)}
          className={`nd-btn nd-btn--secondary ${styles.linkBtn}`}
        >
          Decide
        </Link>
      )}
      <MoreMenu label={`More for ${checkpoint.label}`} entries={menu} />
    </>
  );

  const hasBody = !evidence;
  const where =
    blockers.length > 0 ? (
      <span className={styles.after}>{waitsForText(blockers)}</span>
    ) : item.state === "later" && item.after_checkpoint ? (
      <span className={styles.after}>after {item.after_checkpoint.label}</span>
    ) : null;

  const classes = [
    styles.item,
    styles.checkpointItem,
    item.state === "later" ? styles.later : "",
    optionalIdle ? styles.optional : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li
      id={checkpointAnchor(checkpoint.key)}
      className={classes}
      data-state={item.state}
      data-current={item.state === "current" || undefined}
    >
      <div className={styles.itemHead}>
        <span className={styles.mark}>
          <CheckpointGlyph rule={checkpoint.rule} />
        </span>
        {hasBody && !checkpoint.passed ? (
          <button
            type="button"
            className={styles.itemToggle}
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={onToggle}
          >
            {checkpoint.label}
          </button>
        ) : (
          <strong className={styles.itemLabel}>{checkpoint.label}</strong>
        )}
        <StatusChip checkpoint={checkpoint} />
        {checkpoint.passed ? (
          latest?.outcome_label && (
            <span className={styles.muted}>{latest.outcome_label}</span>
          )
        ) : optionalIdle ? null : (
          <span className={styles.decider}>{deciderText(checkpoint)}</span>
        )}
        {where}
        {hasBody && checkpoint.passed && (
          <button
            type="button"
            className={styles.textButton}
            aria-expanded={open}
            aria-controls={bodyId}
            aria-label={`${open ? "Hide" : "Show"} ${checkpoint.label}`}
            onClick={onToggle}
          >
            {open ? "Hide" : "Show"}
          </button>
        )}
        {excluded && <span className={styles.muted}>{excluded}</span>}
        {!checkpoint.passed && (
          <span className={styles.itemActions}>{actions}</span>
        )}
      </div>
      {hasBody && (
        <div id={bodyId} className={styles.itemBody} hidden={!open}>
          {!checkpoint.passed && (
            <ReadinessLine
              checkpoint={checkpoint}
              targetOf={targetOf}
              onReveal={onReveal}
            />
          )}
          {earlier.length > 0 && (
            <EarlierDocuments
              checkpoint={checkpoint}
              items={earlier}
              definition={definition}
              readOnly={readOnly}
              detail={detail}
              apply={apply}
            />
          )}
          {latest && !checkpoint.passed && (
            <p className={styles.muted}>
              Latest result: {latest.outcome_label ?? "recorded"} on{" "}
              {formatDate(latest.decision_date)}
            </p>
          )}
          {hints.map((hint) => (
            <p key={hint.key} className={styles.adminHint}>
              {hint.kind === "team_not_linked"
                ? `No team is linked yet for ${hint.authority.label}. `
                : `${hint.authority.team?.name ?? hint.authority.label} has no members, so only an administrator can decide. `}
              <Link to="/manage/teams">
                {hint.kind === "team_not_linked"
                  ? "Link a team in Manage, Teams"
                  : "Add members in Manage, Teams"}
              </Link>
            </p>
          ))}
          <CheckpointHelp
            checkpoint={checkpoint}
            detail={detail}
            definition={definition}
          />
        </div>
      )}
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
    </li>
  );
}
