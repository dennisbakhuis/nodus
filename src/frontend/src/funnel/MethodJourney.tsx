import type { CSSProperties } from "react";
import { CheckpointGlyph } from "./CheckpointGlyph";
import { Chip } from "./Chip";
import {
  RULE_TITLES,
  closingCheckpoint,
  decidedByClause,
  whoDecidesLabel,
} from "./methodProse";
import type { MethodDefinition, MethodPhase } from "./methodTypes";
import { pluralise } from "./projectTypes";
import styles from "./MethodJourney.module.css";

const PHASE_TONES = 5;

/**
 * The phase colour token number (1 to 5) for a phase, spread over the range
 * when a method has more phases than tokens.
 *
 * @param index - Zero-based position of the phase.
 * @param count - Number of phases in the method.
 */
export function phaseTone(index: number, count: number): number {
  if (count <= PHASE_TONES) return Math.min(index + 1, PHASE_TONES);
  return 1 + Math.round((index * (PHASE_TONES - 1)) / (count - 1));
}

/**
 * CSS custom properties that tint an element with a phase colour.
 *
 * @param index - Zero-based position of the phase.
 * @param count - Number of phases in the method.
 */
export function phaseToneStyle(index: number, count: number): CSSProperties {
  const tone = phaseTone(index, count);
  return {
    "--phase-bg": `var(--color-funnel-phase-${tone})`,
    "--phase-fg": `var(--color-funnel-phase-${tone}-text)`,
  } as CSSProperties;
}

type Props = {
  definition: MethodDefinition;
  label?: string;
  anchorFor?: (phase: MethodPhase) => string;
};

/**
 * The phases of a method as a journey: numbered tiles tinted with the phase
 * colours, the checkpoint that closes each phase between them with who
 * decides it, and the end states. Wraps to a vertical list in narrow
 * containers.
 *
 * Parameters
 * ----------
 * definition
 *     The method to draw.
 * label
 *     Accessible name of the list; defaults to "The journey at a glance".
 * anchorFor
 *     When given, each phase tile links to this in-page anchor.
 */
export function MethodJourney({
  definition,
  label = "The journey at a glance",
  anchorFor,
}: Props) {
  const phases = definition.phases;
  const ends = definition.end_states ?? [];
  return (
    <div className={styles.root}>
      <div className={styles.row}>
        <ol className={styles.list} aria-label={label}>
          {phases.map((phase, i) => {
            const closing = closingCheckpoint(phase);
            const steps = (phase.steps ?? []).length;
            const body = (
              <>
                <span className={styles.number} aria-hidden="true">
                  {i + 1}
                </span>
                <span className={styles.text}>
                  <span className={styles.name}>
                    <span className={styles.srOnly}>Phase {i + 1}: </span>
                    {phase.label}
                  </span>
                  <span className={styles.meta}>
                    {pluralise(steps, "step")}
                  </span>
                </span>
              </>
            );
            return (
              <li
                key={phase.key}
                className={styles.item}
                style={phaseToneStyle(i, phases.length)}
              >
                {anchorFor ? (
                  <a className={styles.tile} href={anchorFor(phase)}>
                    {body}
                  </a>
                ) : (
                  <span className={styles.tile}>{body}</span>
                )}
                <span className={styles.gate}>
                  <span className={styles.connector} aria-hidden="true">
                    <span className={styles.line} />
                    {closing ? (
                      <CheckpointGlyph rule={closing.rule} size={20} />
                    ) : (
                      <span className={styles.arrow}>›</span>
                    )}
                    <span className={styles.line} />
                  </span>
                  {closing && (
                    <span
                      className={styles.who}
                      title={`${closing.label}: ${RULE_TITLES[closing.rule]}`}
                    >
                      <span className={styles.srOnly}>
                        Ends with the checkpoint “{closing.label}”,{" "}
                        {decidedByClause(definition, closing)}.{" "}
                      </span>
                      <span aria-hidden="true">
                        {whoDecidesLabel(definition, closing)}
                      </span>
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
        {ends.length > 0 && (
          <ul className={styles.ends} aria-label="Where a project can end">
            {ends.map((end) => (
              <li key={end.key}>
                <Chip
                  tone={end.kind === "completed" ? "success" : "danger"}
                  icon={end.kind === "completed" ? "✓" : "■"}
                >
                  {end.label}
                </Chip>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
