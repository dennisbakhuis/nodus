import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { listHelpPages, type HelpPageSummary } from "../api/helpPages";
import { Chip } from "../funnel/Chip";
import { hashHelpText } from "../help/helpHash";
import { bundledHelpText } from "../help/loadHelpContent";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { HELP_GROUPS, helpCatalogue } from "./helpPageCatalogue";
import styles from "./HelpPagesPage.module.css";
import pageStyles from "./ManagePage.module.css";

export function formatEdited(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function HelpPagesList() {
  const [overrides, setOverrides] = useState<HelpPageSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const entries = helpCatalogue();

  useEffect(() => {
    let cancelled = false;
    listHelpPages()
      .then((list) => {
        if (!cancelled) setOverrides(list);
      })
      .catch(() => {
        if (!cancelled)
          setError("The list of edited pages could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!overrides) return;
    let cancelled = false;
    void Promise.all(
      overrides.map(async (item) => {
        const bundled = bundledHelpText(item.slug);
        if (bundled === null || item.base_hash === null) return null;
        return (await hashHelpText(bundled)) === item.base_hash
          ? null
          : item.slug;
      }),
    ).then((slugs) => {
      if (!cancelled) {
        setChanged(new Set(slugs.filter((s): s is string => s !== null)));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [overrides]);

  if (overrides === null && error === null) {
    return <LoadingState>Loading help pages…</LoadingState>;
  }
  const byslug = new Map((overrides ?? []).map((o) => [o.slug, o]));

  return (
    <div className={pageStyles.subPage}>
      <div className={pageStyles.header}>
        <h1>Help pages</h1>
        <p>
          Replace the help text of a screen or Guide chapter with your own. The
          text that ships with Nodus stays as the default and can be restored.
        </p>
      </div>
      <StatusBanner variant="error" message={error} />
      <section className={pageStyles.section}>
        {HELP_GROUPS.map((group) => {
          const items = entries.filter((e) => e.group === group.id);
          if (items.length === 0) return null;
          return (
            <div
              key={group.id}
              role="group"
              aria-label={group.heading}
              className={styles.group}
            >
              <h2 className={styles.groupTitle}>{group.heading}</h2>
              <ul className={styles.list}>
                {items.map((entry) => {
                  const edited = byslug.get(entry.slug);
                  return (
                    <li key={entry.slug} className={styles.row}>
                      <Link
                        className={styles.rowTitle}
                        to={`/manage/help/${entry.slug}`}
                      >
                        {entry.title}
                      </Link>
                      {edited ? (
                        <>
                          <Chip tone="info">Edited</Chip>
                          <span className={styles.rowMeta}>
                            {edited.updated_by_name
                              ? `by ${edited.updated_by_name} `
                              : ""}
                            on {formatEdited(edited.updated_at)}
                          </span>
                          {changed.has(entry.slug) && (
                            <Chip tone="warning">
                              Default changed since your edit
                            </Chip>
                          )}
                        </>
                      ) : (
                        <Chip tone="neutral">Default</Chip>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </section>
      <p className={styles.footnote}>
        Help for phases, steps and checkpoints is part of the process and is
        edited in the process editor.{" "}
        <Link to="/manage/process">Go to Manage, Process</Link>
      </p>
    </div>
  );
}
