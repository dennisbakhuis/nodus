import type { ReactNode } from "react";
import styles from "./Chip.module.css";

export type ChipTone = "neutral" | "info" | "success" | "warning" | "danger";

type Props = {
  tone?: ChipTone;
  icon?: ReactNode;
  title?: string;
  children: ReactNode;
};

/**
 * Small tinted pill that pairs a dot or icon with its text, never colour alone.
 *
 * Parameters
 * ----------
 * tone
 *     Colour family; defaults to neutral.
 * icon
 *     Decorative icon shown before the text; a dot is drawn when omitted.
 * title
 *     Optional tooltip text.
 */
export function Chip({ tone = "neutral", icon, title, children }: Props) {
  return (
    <span className={`${styles.chip} ${styles[tone]}`} title={title}>
      {icon ? (
        <span className={styles.icon} aria-hidden="true">
          {icon}
        </span>
      ) : (
        <span className={styles.dot} aria-hidden="true" />
      )}
      {children}
    </span>
  );
}
