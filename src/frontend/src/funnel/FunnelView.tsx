import type { ReactNode } from "react";
import styles from "./FunnelView.module.css";

type Props = {
  title: string;
  intro?: ReactNode;
  action?: ReactNode;
  width?: "wide" | "text";
  children: ReactNode;
};

type ViewEmptyProps = {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
};

/**
 * Empty state shared by the project views.
 *
 * Parameters
 * ----------
 * title
 *     The plain statement that nothing is here.
 * children
 *     One sentence on what belongs here.
 * action
 *     The one action that fills the view, if there is one.
 */
export function ViewEmpty({ title, children, action }: ViewEmptyProps) {
  return (
    <div role="status" className="nd-empty nd-empty--inline">
      <p className={styles.emptyTitle}>{title}</p>
      {children && <p className={styles.emptyText}>{children}</p>}
      {action && <div className="nd-empty__actions">{action}</div>}
    </div>
  );
}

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
