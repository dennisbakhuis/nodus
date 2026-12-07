import type { ReactNode } from "react";
import styles from "./FunnelView.module.css";

type Props = {
  title: string;
  intro?: ReactNode;
  action?: ReactNode;
  width?: "wide" | "text";
  children: ReactNode;
};

/**
 * Page wrapper shared by the project views.
 *
 * Parameters
 * ----------
 * title
 *     Page heading, always the same size.
 * intro
 *     Optional one-line explanation under the heading.
 * action
 *     Optional primary action shown on the right of the heading.
 * width
 *     `wide` for lists and boards, `text` for forms and reading views.
 */
export function FunnelView({
  title,
  intro,
  action,
  width = "wide",
  children,
}: Props) {
  return (
    <section className={`${styles.view} ${styles[width]}`}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1 className={styles.title}>{title}</h1>
          {intro && <p className={styles.intro}>{intro}</p>}
        </div>
        {action && <div className={styles.action}>{action}</div>}
      </header>
      {children}
    </section>
  );
}
