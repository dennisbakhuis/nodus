import type { ReactNode } from "react";
import { Icon } from "../shared/Icon";
import styles from "./ManagePage.module.css";

/** The longer explanation of a Manage page, closed until asked for. */
export function AboutThisPage({ children }: { children: ReactNode }) {
  return (
    <details className={`nd-disclosure ${styles.about}`}>
      <summary>
        <Icon name="chevron-right" size={12} className="nd-chevron" />
        About this page
      </summary>
      <p>{children}</p>
    </details>
  );
}
