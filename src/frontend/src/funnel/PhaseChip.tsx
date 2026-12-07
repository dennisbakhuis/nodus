import type { CSSProperties } from "react";
import styles from "./Chip.module.css";

type Props = {
  /** Zero-based position of the phase in the method. */
  index: number;
  label: string;
  /** Number of phases; only used to describe the position in the tooltip. */
  total?: number;
};

const PHASE_COLOURS = 5;

/** Chip showing the phase number and name, tinted by position from light to deep blue. */
export function PhaseChip({ index, label, total }: Props) {
  const step = Math.min(Math.max(index, 0), PHASE_COLOURS - 1) + 1;
  const style: CSSProperties = {
    background: `var(--color-funnel-phase-${step})`,
    color: `var(--color-funnel-phase-${step}-text)`,
    borderColor: `var(--color-funnel-phase-${step})`,
  };
  return (
    <span
      className={styles.chip}
      style={style}
      data-phase={step}
      title={total ? `Phase ${index + 1} of ${total}` : undefined}
    >
      {index + 1} · {label}
    </span>
  );
}
