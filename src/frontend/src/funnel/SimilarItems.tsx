import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getSimilarItems, type SimilarItem } from "../api/funnelOverview";
import { Chip } from "./Chip";
import { projectPath } from "./paths";
import { PROJECT_STATUS_LABELS, type ProjectStatus } from "./projectTypes";
import styles from "./SimilarItems.module.css";

const DELAY_MS = 400;
const MIN_TITLE_LENGTH = 3;
const MAX_ITEMS = 5;

type Props = {
  title: string;
  summary: string;
  exclude?: string;
};

function statusLabel(status: string): string {
  return PROJECT_STATUS_LABELS[status as ProjectStatus] ?? status;
}

function Row({ item }: { item: SimilarItem }) {
  const isProject = item.kind === "project" && item.identifier;
  const meta = [
    item.phase_label,
    statusLabel(item.status),
    item.division,
  ].filter(Boolean);
  return (
    <li className={styles.row}>
      <Chip tone={isProject ? "info" : "neutral"}>
        {isProject ? "Project" : "Proposal"}
      </Chip>
      {item.identifier && (
        <span className={styles.identifier}>{item.identifier}</span>
      )}
      {isProject ? (
        <Link
          className={styles.title}
          to={projectPath(item.identifier as string)}
        >
          {item.title}
        </Link>
      ) : (
        <span className={styles.title}>{item.title}</span>
      )}
      <span className={styles.meta}>{meta.join(" · ")}</span>
    </li>
  );
}

/**
 * Quiet panel listing projects and proposals that look like the text typed.
 *
 * Parameters
 * ----------
 * title, summary
 *     The text being typed; looked up about 400 ms after the last change.
 * exclude
 *     Identifier of a project to leave out of the results.
 *
 * Renders nothing while there is nothing similar, and never blocks submitting.
 */
export function SimilarItems({ title, summary, exclude }: Props) {
  const [items, setItems] = useState<SimilarItem[]>([]);
  const sequence = useRef(0);

  useEffect(() => {
    const text = title.trim();
    const seq = ++sequence.current;
    if (text.length < MIN_TITLE_LENGTH) {
      setItems([]);
      return;
    }
    const timer = setTimeout(() => {
      getSimilarItems({ title: text, summary: summary.trim(), exclude })
        .then((found) => {
          if (seq === sequence.current) setItems(found.slice(0, MAX_ITEMS));
        })
        .catch(() => {
          if (seq === sequence.current) setItems([]);
        });
    }, DELAY_MS);
    return () => clearTimeout(timer);
  }, [title, summary, exclude]);

  if (items.length === 0) return null;

  return (
    <aside className={styles.panel} aria-label="Similar projects and proposals">
      <h3 className={styles.heading}>This looks similar to</h3>
      <p className={styles.purpose}>
        Check whether you can join an existing project before starting a new
        one. You can still go on.
      </p>
      <ul className={styles.list}>
        {items.map((item) => (
          <Row
            key={`${item.kind}-${item.identifier ?? item.proposal_id}`}
            item={item}
          />
        ))}
      </ul>
    </aside>
  );
}
