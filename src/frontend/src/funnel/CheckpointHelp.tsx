import type { ReactNode } from "react";
import { HelpMarkdown } from "../help/HelpMarkdown";
import { Chip, type ChipTone } from "./Chip";
import { describeOutcome } from "./ProjectCheckpointDialog";
import type { AuthorityState } from "./decisionTypes";
import type { MethodDefinition, OutcomeEffect } from "./methodTypes";
import {
  PROJECT_EFFECT_LABELS,
  pluralise,
  type CheckpointView,
  type ProjectDetail,
  type ProjectOutcome,
} from "./projectTypes";
import styles from "./ProjectPhase.module.css";

const DEFAULT_WAIT_DAYS = 5;

const EFFECT_ICONS: Record<OutcomeEffect, string> = {
  advance: "→",
  hold: "⏸",
  return: "↩",
  stop: "■",
  complete: "✓",
  stay: "•",
};

const EFFECT_TONES: Record<OutcomeEffect, ChipTone> = {
  advance: "success",
  complete: "success",
  hold: "warning",
  return: "warning",
  stop: "danger",
  stay: "neutral",
};

/**
 * Name the party that decides at a checkpoint, never the generic word.
 *
 * Parameters
 * ----------
 * checkpoint
 *     The checkpoint with its deciders and authorities.
 *
 * Returns
 * -------
 * string
 *     Bound team names, role holder names or the authority label, joined;
 *     "the decision-maker" when nothing is known.
 */
export function deciderNames(
  checkpoint: Pick<CheckpointView, "deciders" | "authorities">,
): string {
  const named = (checkpoint.deciders ?? []).map((a: AuthorityState) => {
    if (a.kind === "team" && a.team) return a.team.name;
    if (a.kind === "role" && a.role_holders.length > 0) {
      return a.role_holders.map((h) => h.name).join(", ");
    }
    return a.label;
  });
  const names =
    named.length > 0 ? named : checkpoint.authorities.map((a) => a.label);
  return names.length > 0 ? names.join(", ") : "the decision-maker";
}

/**
 * Plain-language sentence describing how a checkpoint's rule works.
 *
 * Parameters
 * ----------
 * checkpoint
 *     The checkpoint to describe.
 */
export function ruleSentence(checkpoint: CheckpointView): string {
  const who = deciderNames(checkpoint);
  switch (checkpoint.rule) {
    case "authority_decides":
      return `Your team submits this checkpoint and ${who} decides.`;
    case "team_records":
      return "Your team checks this itself and records the result.";
    case "auto_if_safe":
      return "It passes by itself when the self-assessment needs no review. Otherwise it goes to review.";
    case "objection_window": {
      const days = checkpoint.wait_days ?? DEFAULT_WAIT_DAYS;
      return `Your team submits it and ${who} has an objection window of ${pluralise(days, "working day")}. If nobody objects in that time, it passes.`;
    }
  }
}

/** One outcome as a chip with an effect icon and its meaning as tooltip. */
export function OutcomeChip({
  outcome,
  detail,
  checkpoint,
  definition,
}: {
  outcome: ProjectOutcome;
  detail: ProjectDetail;
  checkpoint: CheckpointView;
  definition?: MethodDefinition | null;
}) {
  return (
    <Chip
      tone={EFFECT_TONES[outcome.effect]}
      icon={EFFECT_ICONS[outcome.effect]}
      title={describeOutcome(outcome, detail, checkpoint, definition)}
    >
      {outcome.label}
      <span className={styles.srOnly}>
        {" "}
        ({PROJECT_EFFECT_LABELS[outcome.effect].toLowerCase()})
      </span>
    </Chip>
  );
}

/** Closed-by-default disclosure; renders nothing without content. */
export function HelpDisclosure({
  summary,
  children,
}: {
  summary: string;
  children: ReactNode;
}) {
  return (
    <details className={styles.disclosure}>
      <summary>{summary}</summary>
      <div className={styles.disclosureBody}>{children}</div>
    </details>
  );
}

/** "About this step" disclosure with the step's help text, when it has any. */
export function StepHelp({ help }: { help?: string | null }) {
  if (!help?.trim()) return null;
  return (
    <HelpDisclosure summary="About this step">
      <HelpMarkdown source={help} variant="compact" />
    </HelpDisclosure>
  );
}

/** "How this checkpoint works": help text, generated rule line and outcome chips. */
export function CheckpointHelp({
  checkpoint,
  detail,
  definition,
}: {
  checkpoint: CheckpointView;
  detail: ProjectDetail;
  definition?: MethodDefinition | null;
}) {
  const help = checkpoint.help?.trim();
  const outcomes = checkpoint.outcomes ?? [];
  return (
    <HelpDisclosure summary="How this checkpoint works">
      {help && <HelpMarkdown source={help} variant="compact" />}
      <p className={styles.hint} style={{ fontSize: "var(--font-size-sm)" }}>
        {ruleSentence(checkpoint)}
      </p>
      {outcomes.length > 0 && (
        <div>
          <span className={styles.hint}>Possible outcomes</span>
          <div className={styles.chipRow} role="list">
            {outcomes.map((o) => (
              <span key={o.key} role="listitem">
                <OutcomeChip
                  outcome={o}
                  detail={detail}
                  checkpoint={checkpoint}
                  definition={definition}
                />
              </span>
            ))}
          </div>
        </div>
      )}
    </HelpDisclosure>
  );
}
