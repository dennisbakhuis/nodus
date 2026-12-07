import { Link } from "react-router-dom";
import { slugifyHeading } from "../help/HelpMarkdown";
import { MethodJourney } from "./MethodJourney";
import { methodIntroductionSentences } from "./methodProse";
import type { MethodDefinition, VersionDetail } from "./methodTypes";
import { methodOverviewPath } from "./paths";
import styles from "./MethodGuideSection.module.css";

export const PROCESS_SECTION_TITLE = "How the process works here";

/**
 * The first two sentences of the generated introduction of a method.
 *
 * @param definition - The method definition.
 */
export function teaserText(definition: MethodDefinition): string {
  return methodIntroductionSentences(definition).slice(0, 2).join(" ");
}

/** Link to the overview page of one published process. */
export function overviewLink(methodKey: string, many: boolean): string {
  return many
    ? `${methodOverviewPath()}?process=${encodeURIComponent(methodKey)}`
    : methodOverviewPath();
}

/**
 * Generated Guide section: per published process a journey strip, two
 * sentences and a link to the page that explains the whole process.
 */
export function MethodGuideSection({
  versions,
}: {
  versions: VersionDetail[];
}) {
  if (versions.length === 0) return null;
  const many = versions.length > 1;
  return (
    <section aria-label={PROCESS_SECTION_TITLE} className={styles.section}>
      <h2 id={slugifyHeading(PROCESS_SECTION_TITLE)} className={styles.title}>
        {PROCESS_SECTION_TITLE}
      </h2>
      {versions.map((v) => (
        <div key={v.method_key} className={styles.method}>
          <h3 id={slugifyHeading(v.method_name)} className={styles.name}>
            {v.method_name}
          </h3>
          <p className={styles.text}>{teaserText(v.definition)}</p>
          <MethodJourney
            definition={v.definition}
            label={`The phases of ${v.method_name}`}
          />
          <Link className={styles.link} to={overviewLink(v.method_key, many)}>
            Read how the process works, phase by phase
          </Link>
        </div>
      ))}
    </section>
  );
}
