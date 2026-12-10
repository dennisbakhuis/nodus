import type { ReactNode } from "react";
import { HelpMarkdown } from "../help/HelpMarkdown";
import { Chip } from "./Chip";
import { describeOutcome } from "./ProjectCheckpointDialog";
import {
  EFFECT_ICONS,
  EFFECT_TONES,
  deciderNames,
  ruleSentence,
} from "./methodProse";
import type { MethodDefinition } from "./methodTypes";
import {
  PROJECT_EFFECT_LABELS,
  type CheckpointView,
  type ProjectDetail,
  type ProjectOutcome,
} from "./projectTypes";
import styles from "./ProjectPhase.module.css";

export { deciderNames, ruleSentence };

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

/**
 * "How this checkpoint works": description, help text, generated rule line
 * and outcome chips.
 */
export function CheckpointHelp({
  checkpoint,
  detail,
  definition,
}: {
  checkpoint: CheckpointView;
  detail: ProjectDetail;
  definition?: MethodDefinition | null;
}) {
  const description = checkpoint.description?.trim();
  const help = checkpoint.help?.trim();
  const outcomes = checkpoint.outcomes ?? [];
  return (
    <HelpDisclosure summary="How this checkpoint works">
      {description && <p className={styles.disclosureText}>{description}</p>}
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
