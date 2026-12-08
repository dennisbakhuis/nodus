import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../shared/Icon";
import { readPreference, writePreference } from "../shared/prefsStore";
import { CheckpointGlyph } from "./CheckpointGlyph";
import { methodOverviewPath } from "./paths";
import styles from "./HowThisWorks.module.css";

const HOW_KEY = "funnel.howThisWorks.hidden";

function Item({
  icon,
  term,
  children,
}: {
  icon: ReactNode;
  term: string;
  children: ReactNode;
}) {
  return (
    <li className={styles.howItem}>
      <span className={styles.howIcon} aria-hidden="true">
        {icon}
      </span>
      <span>
        <strong>{term}</strong> {children}
      </span>
    </li>
  );
}

/** A quiet, dismissible disclosure that explains the five core ideas in one line each. */
export function HowThisWorks() {
  const [hidden, setHidden] = useState(() =>
    readPreference<boolean>(HOW_KEY, false),
  );
  if (hidden) return null;
  return (
    <aside className={styles.how} aria-label="How this works">
      <details className={styles.howDetails}>
        <summary>How this works</summary>
        <div className={styles.howBody}>
          <ul className={styles.howList}>
            <Item
              icon={<span className={styles.iconPhase}>1</span>}
              term="Phase"
            >
              a stage of the project, from first idea to running service.
            </Item>
            <Item
              icon={
                <span className={styles.iconStep}>
                  <Icon name="check" size={12} />
                </span>
              }
              term="Step"
            >
              a piece of work your team does and ticks off.
            </Item>
            <Item
              icon={<CheckpointGlyph rule="authority_decides" size={16} />}
              term="Checkpoint"
            >
              a moment where the project is checked before it moves on.
            </Item>
            <Item
              icon={<CheckpointGlyph rule="auto_if_safe" size={16} />}
              term="Self-assessment"
            >
              questions your team answers; only answers that need review go to a
              reviewer.
            </Item>
            <Item
              icon={
                <span className={styles.iconDecision}>
                  <Icon name="check" size={12} />
                </span>
              }
              term="Decision"
            >
              the result of a checkpoint, with who decided and when.
            </Item>
          </ul>
          <div className={styles.howHead}>
            <Link to={methodOverviewPath()} className={styles.howLink}>
              Read how the process works
            </Link>
            <button
              type="button"
              className={styles.howHide}
              onClick={() => {
                writePreference(HOW_KEY, true);
                setHidden(true);
              }}
            >
              Hide
            </button>
          </div>
        </div>
      </details>
    </aside>
  );
}
