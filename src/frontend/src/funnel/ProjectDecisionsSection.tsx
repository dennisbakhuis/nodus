import type { ReactNode } from "react";
import { Chip } from "./Chip";
import {
  SectionCard,
  formatDate,
  type SectionProps,
} from "./ProjectCommonSection";
import { outcomeSignal, type OutcomeTone } from "./outcomeText";
import { deciderNames } from "./methodProse";
import type {
  CheckpointAttempt,
  CheckpointView,
  ProjectEvent,
} from "./projectTypes";
import { isFolded } from "./useProjectEvents";
import type { ViewerMode } from "./viewerMode";
import lower from "./ProjectLower.module.css";

const DOT_CLASS: Record<OutcomeTone | "info", string | undefined> = {
  success: lower.dotSuccess,
  warning: lower.dotWarning,
  danger: lower.dotDanger,
  info: lower.dotInfo,
  neutral: lower.dotNeutral,
};

type StepProps = {
  date: string;
  tone: OutcomeTone | "info";
  icon?: string;
  children: ReactNode;
};

/** One entry of a vertical timeline: date, a mark in the tone, and content. */
export function TimelineStep({ date, tone, children }: StepProps) {
  return (
    <li className={lower.step}>
      <span className={lower.stepDate}>{date}</span>
      <span className={lower.rail}>
        <span
          className={`${lower.dot} ${DOT_CLASS[tone]}`}
          aria-hidden="true"
        />
      </span>
      <div className={lower.stepBody}>{children}</div>
    </li>
  );
}

/**
 * Explains an authority checkpoint that has no open attempt yet.
 *
 * A decider who cannot decide yet hears it must first be submitted by an
 * editor; an editor who can submit hears who will decide afterwards.
 */
export function SubmitFirstNote({
  checkpoint,
  className,
}: {
  checkpoint: CheckpointView;
  className?: string;
}) {
  const window =
    checkpoint.rule === "objection_window" &&
    checkpoint.form.questionnaires.length === 0;
  if (
    (checkpoint.rule !== "authority_decides" && !window) ||
    checkpoint.open_attempt ||
    (checkpoint.blocked_by?.length ?? 0) > 0
  ) {
    return null;
  }
  if (checkpoint.can_submit && window) {
    return (
      <p className={className}>
        After you submit, {deciderNames(checkpoint)} can object within the
        waiting period.
      </p>
    );
  }
  if (checkpoint.can_submit) {
    return (
      <p className={className}>
        After you submit, {deciderNames(checkpoint)} will decide.
      </p>
    );
  }
  if (window) return null;
  if (checkpoint.decider_after_submit && !checkpoint.can_decide) {
    return (
      <p className={className}>
        This checkpoint must first be submitted for decision by an editor of the
        project. After that you can record the decision.
      </p>
    );
  }
  return null;
}

function recordedLine(decision: CheckpointAttempt): string | null {
  const party = decision.authority_label ?? decision.on_behalf;
  if (decision.decided_by_name && party) {
    return `Recorded by ${decision.decided_by_name} for ${party}`;
  }
  if (decision.decided_by_name) {
    return `Recorded by ${decision.decided_by_name}`;
  }
  return party ? `Recorded for ${party}` : null;
}

function DecisionStep({
  decision,
  conditionTexts,
}: {
  decision: CheckpointAttempt;
  conditionTexts: string[];
}) {
  const title =
    decision.kind === "advance"
      ? "Advanced without a checkpoint"
      : (decision.checkpoint_label ?? decision.checkpoint_key ?? "Checkpoint");
  const signal = outcomeSignal(decision.effect);
  const recorded = recordedLine(decision);
  const phaseChanged =
    decision.phase_before_label &&
    decision.phase_after_label &&
    decision.phase_before !== decision.phase_after;
  return (
    <TimelineStep date={formatDate(decision.decision_date)} tone={signal.tone}>
      <div className={lower.stepHead}>
        <span className={lower.stepTitle}>{title}</span>
        {decision.outcome_label && (
          <Chip tone={signal.tone}>{decision.outcome_label}</Chip>
        )}
        {decision.admin_override && (
          <Chip tone="neutral">Recorded by an administrator</Chip>
        )}
        {decision.supersedes_id && (
          <Chip tone="neutral">Supersedes an earlier record</Chip>
        )}
        {decision.superseded_by_id && <Chip tone="neutral">Superseded</Chip>}
        {decision.veto && <Chip tone="warning">Veto used</Chip>}
      </div>
      {recorded && <p className={lower.muted}>{recorded}</p>}
      {phaseChanged && (
        <p className={lower.muted}>
          Phase: {decision.phase_before_label} to {decision.phase_after_label}
        </p>
      )}
      {decision.submitted_at && (
        <p className={lower.muted}>
          Submitted
          {decision.submitted_by_name &&
            ` by ${decision.submitted_by_name}`} on{" "}
          {formatDate(decision.submitted_at)}
          {decision.session_id && ", decided in a session"}
        </p>
      )}
      {(decision.vote_for !== null || decision.vote_against !== null) && (
        <p className={lower.muted}>
          Votes: {decision.vote_for ?? 0} for, {decision.vote_against ?? 0}{" "}
          against
        </p>
      )}
      {decision.reviews.length > 1 && (
        <ul
          className={lower.conditions}
          aria-label="Reviews per deciding party"
        >
          {decision.reviews.map((r) => (
            <li key={r.key} className={lower.muted}>
              {r.label}: {r.outcome_label ?? "not recorded"}
              {r.decided_by_name && ` by ${r.decided_by_name}`}
              {r.on_behalf && ` on behalf of ${r.on_behalf}`}
              {r.veto && ", veto used"}
            </li>
          ))}
        </ul>
      )}
      {decision.recommendation && (
        <p className={lower.muted}>Recommendation: {decision.recommendation}</p>
      )}
      {decision.rationale && <p className={lower.text}>{decision.rationale}</p>}
      {conditionTexts.length > 0 && (
        <ul className={lower.conditions} aria-label="Conditions">
          {conditionTexts.map((t, i) => (
            <li key={i} className={lower.muted}>
              Condition: {t}
            </li>
          ))}
        </ul>
      )}
    </TimelineStep>
  );
}

type Entry =
  | { kind: "decision"; at: number; decision: CheckpointAttempt }
  | { kind: "event"; at: number; event: ProjectEvent };

function stamp(value: string | null | undefined): number {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isNaN(time) ? 0 : time;
}

function EventStep({ event }: { event: ProjectEvent }) {
  const phase =
    event.kind === "phase_advanced" || event.kind === "admin_correction";
  return (
    <TimelineStep date={formatDate(event.at)} tone={phase ? "info" : "neutral"}>
      <span>{event.summary}</span>
      <p className={lower.muted}>{event.actor_name ?? "System"}</p>
    </TimelineStep>
  );
}

/**
 * Checkpoint decisions with the phase and status changes between them, newest
 * first. A reader sees nothing while there is nothing to tell.
 */
export function ProjectDecisionsSection({
  detail,
  events = [],
  viewer,
}: SectionProps & { events?: ProjectEvent[]; viewer?: ViewerMode }) {
  const actionsById = new Map(detail.actions.map((a) => [a.id, a.text]));
  const entries: Entry[] = [
    ...detail.decisions.map(
      (decision): Entry => ({
        kind: "decision",
        at: stamp(decision.decided_at ?? decision.decision_date),
        decision,
      }),
    ),
    ...events
      .filter((event) => isFolded(event, detail.decisions))
      .map((event): Entry => ({ kind: "event", at: stamp(event.at), event })),
  ].sort((a, b) => b.at - a.at);
  if (entries.length === 0 && viewer === "reader") return null;
  return (
    <SectionCard id="project-decisions" title="Decisions">
      {entries.length === 0 ? (
        <p className={lower.muted}>No decisions recorded yet.</p>
      ) : (
        <ol className={lower.timeline} aria-label="Decision timeline">
          {entries.map((entry) =>
            entry.kind === "decision" ? (
              <DecisionStep
                key={entry.decision.id}
                decision={entry.decision}
                conditionTexts={entry.decision.condition_action_ids
                  .map((id) => actionsById.get(id))
                  .filter((t): t is string => Boolean(t))}
              />
            ) : (
              <EventStep key={entry.event.id} event={entry.event} />
            ),
          )}
        </ol>
      )}
    </SectionCard>
  );
}
