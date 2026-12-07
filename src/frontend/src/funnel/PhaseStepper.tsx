import styles from "./PhaseStepper.module.css";

type Props = {
  index: number;
  total: number;
  label: string;
};

export const DEFAULT_PHASE_TOTAL = 5;

/**
 * Row of dots, one per phase: earlier phases tinted, the current one filled.
 *
 * Parameters
 * ----------
 * index
 *     Zero-based position of the current phase.
 * total
 *     Number of phases in the process.
 * label
 *     Name of the current phase, used in the accessible description.
 */
export function PhaseStepper({ index, total, label }: Props) {
  const count = Math.max(total, index + 1, 1);
  return (
    <span
      className={styles.stepper}
      role="img"
      aria-label={`Phase ${index + 1} of ${count}: ${label}`}
      title={`Phase ${index + 1} of ${count}: ${label}`}
    >
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className={`${styles.dot} ${
            i === index ? styles.current : i < index ? styles.done : ""
          }`}
        />
      ))}
    </span>
  );
}
