import type {
  ComparisonChange,
  MethodDefinition,
} from "../../funnel/methodTypes";
import { Chip } from "../../funnel/Chip";
import { describeChange, describeLocation } from "../process-editor/issues";
import styles from "./ProcessPublish.module.css";

type LocationProps = { def: MethodDefinition | null; path: string };

/** A path into the definition in words, with the raw path as tooltip. */
export function Where({ def, path }: LocationProps) {
  if (path === "") return null;
  return (
    <span className={styles.where} title={path}>
      {def ? describeLocation(def, path) : path}
    </span>
  );
}

type Props = {
  changes: ComparisonChange[];
  def: MethodDefinition | null;
  label: string;
};

/** Changes against the published version, grouped by their effect on running projects. */
export function ChangeList({ changes, def, label }: Props) {
  const safe = changes.filter((c) => !c.breaking);
  const needsChoice = changes.filter((c) => c.breaking);
  const groups = [
    { title: "Safe for running projects", tone: "success", items: safe },
    {
      title: "Needs a choice for running projects",
      tone: "warning",
      items: needsChoice,
    },
  ] as const;
  return (
    <div className={styles.changes} aria-label={label}>
      {groups
        .filter((g) => g.items.length > 0)
        .map((g) => (
          <section key={g.title}>
            <h4 className={styles.changeTitle}>
              <Chip tone={g.tone}>{g.title}</Chip>
            </h4>
            <ul className={styles.list} aria-label={g.title}>
              {g.items.map((c, i) => (
                <li key={`${c.path}-${i}`}>
                  <Where def={def} path={c.path} /> {describeChange(c)}
                </li>
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}
