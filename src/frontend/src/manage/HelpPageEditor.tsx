import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  HELP_MAX_CHARS,
  conflictPage,
  getHelpPage,
  helpProblem,
  listHelpRevisions,
  resetHelpPage,
  restoreHelpRevision,
  saveHelpPage,
  type HelpPage,
  type HelpPageProblem,
  type HelpPageRevision,
} from "../api/helpPages";
import { ApiError } from "../api/client";
import { hashHelpText } from "../help/helpHash";
import { lineDiff } from "../help/lineDiff";
import { bundledHelpText, invalidateHelpPage } from "../help/loadHelpContent";
import { MarkdownEditor } from "../help/MarkdownEditor";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { Chip } from "../funnel/Chip";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { useUnsavedGuard } from "./process-editor/useUnsavedGuard";
import { helpPageTitle } from "./helpPageCatalogue";
import { formatEdited } from "./HelpPagesList";
import styles from "./HelpPagesPage.module.css";
import pageStyles from "./ManagePage.module.css";

const ACTION_LABELS: Record<string, string> = {
  save: "Saved",
  reset: "Reset to default",
  restore: "Restored",
};

function errorMessage(e: unknown, fallback: string): string {
  if (e instanceof ApiError && typeof e.detail === "string") return e.detail;
  return e instanceof Error ? e.message : fallback;
}

function who(name: string | null, at: string | null): string {
  const parts: string[] = [];
  if (name) parts.push(`by ${name}`);
  if (at) parts.push(`on ${formatEdited(at)}`);
  return parts.join(" ");
}

type Props = { slug: string };

export function HelpPageEditor({ slug }: Props) {
  const bundled = bundledHelpText(slug);
  const title = helpPageTitle(slug);
  const [page, setPage] = useState<HelpPage | null>(null);
  const [value, setValue] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [defaultChanged, setDefaultChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<HelpPageProblem | null>(null);
  const [conflict, setConflict] = useState<HelpPage | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [revisions, setRevisions] = useState<HelpPageRevision[] | null>(null);

  const baseline = page ? (page.markdown ?? bundled ?? "") : "";
  const dirty = page !== null && value !== baseline;
  useUnsavedGuard(dirty);

  const applyPage = useCallback(
    (next: HelpPage) => {
      setPage(next);
      setValue(next.markdown ?? bundled ?? "");
    },
    [bundled],
  );

  useEffect(() => {
    if (bundled === null) return;
    let cancelled = false;
    getHelpPage(slug)
      .then((loaded) => {
        if (!cancelled) applyPage(loaded);
      })
      .catch((e) => {
        if (!cancelled)
          setLoadError(errorMessage(e, "The page could not be loaded."));
      });
    return () => {
      cancelled = true;
    };
  }, [slug, bundled, applyPage]);

  useEffect(() => {
    if (!page || page.markdown === null || page.base_hash === null) {
      setDefaultChanged(false);
      return;
    }
    let cancelled = false;
    void hashHelpText(bundled ?? "").then((hash) => {
      if (!cancelled) setDefaultChanged(hash !== page.base_hash);
    });
    return () => {
      cancelled = true;
    };
  }, [page, bundled]);

  const loadRevisions = useCallback(async () => {
    try {
      setRevisions(await listHelpRevisions(slug));
    } catch (e) {
      setError(errorMessage(e, "The history could not be loaded."));
    }
  }, [slug]);

  const diff = useMemo(
    () => (showDiff ? lineDiff(bundled ?? "", value) : []),
    [showDiff, bundled, value],
  );

  if (bundled === null) {
    return (
      <div className={pageStyles.subPage}>
        <div className={pageStyles.header}>
          <h1>Help page not found</h1>
          <p>
            <Link to="/manage/help">Back to all help pages</Link>
          </p>
        </div>
      </div>
    );
  }

  if (page === null && loadError === null) {
    return <LoadingState>Loading help page…</LoadingState>;
  }

  async function save(expectedUpdatedAt: string | null) {
    setSaving(true);
    setError(null);
    setNotice(null);
    setProblem(null);
    try {
      const saved = await saveHelpPage(slug, {
        markdown: value,
        base_hash: await hashHelpText(bundled ?? ""),
        expected_updated_at: expectedUpdatedAt,
      });
      invalidateHelpPage(slug);
      setPage(saved);
      setConflict(null);
      setNotice("Saved. Readers see this text now.");
      if (historyOpen) await loadRevisions();
    } catch (e) {
      const other = conflictPage(e);
      const refused = helpProblem(e);
      if (other) setConflict(other);
      else if (refused) setProblem(refused);
      else setError(errorMessage(e, "The page could not be saved."));
    } finally {
      setSaving(false);
    }
  }

  async function reset() {
    setSaving(true);
    setError(null);
    setNotice(null);
    setProblem(null);
    try {
      await resetHelpPage(slug);
      invalidateHelpPage(slug);
      setPage({
        slug,
        markdown: null,
        base_hash: null,
        updated_at: null,
        updated_by_name: null,
      });
      setValue(bundled ?? "");
      setConfirmReset(false);
      setConflict(null);
      setNotice("Reset. The default text applies again.");
      if (historyOpen) await loadRevisions();
    } catch (e) {
      setError(errorMessage(e, "The page could not be reset."));
    } finally {
      setSaving(false);
    }
  }

  async function restore(revision: HelpPageRevision) {
    setError(null);
    setNotice(null);
    setProblem(null);
    try {
      const restored = await restoreHelpRevision(slug, revision.id);
      invalidateHelpPage(slug);
      applyPage(restored);
      setNotice(`Restored version ${revision.number}.`);
      await loadRevisions();
    } catch (e) {
      const refused = helpProblem(e);
      if (refused) setProblem(refused);
      else setError(errorMessage(e, "The version could not be restored."));
    }
  }

  function toggleHistory() {
    const next = !historyOpen;
    setHistoryOpen(next);
    if (next && revisions === null) void loadRevisions();
  }

  const isEdited = page?.markdown != null;

  return (
    <div className={pageStyles.subPage}>
      <div className={pageStyles.header}>
        <Link to="/manage/help" className={styles.back}>
          All help pages
        </Link>
        <h1>{title}</h1>
        <p>
          {isEdited ? (
            <>
              <Chip tone="info">Edited</Chip>{" "}
              {who(page?.updated_by_name ?? null, page?.updated_at ?? null)}
            </>
          ) : (
            <Chip tone="neutral">Default</Chip>
          )}
        </p>
      </div>

      <StatusBanner variant="error" message={loadError ?? error} />
      <StatusBanner variant="success" message={notice} />
      {defaultChanged && (
        <StatusBanner
          variant="warning"
          message="The default text changed since your edit. Use Compare with default to see the differences."
        />
      )}
      {conflict && (
        <section className={pageStyles.section} aria-label="Edit conflict">
          <h2 className={pageStyles.sectionTitle}>
            Someone else saved this page
          </h2>
          <p>
            This page was saved{" "}
            {who(conflict.updated_by_name, conflict.updated_at)} while you were
            editing. Their version is shown below.
          </p>
          <pre className={styles.theirs}>
            {conflict.markdown ?? "The page was reset to the default text."}
          </pre>
          <div className={pageStyles.actionsRow}>
            <Button
              variant="secondary"
              onClick={() => {
                applyPage(conflict);
                setConflict(null);
              }}
            >
              Load their version
            </Button>
            <Button
              variant="danger"
              disabled={saving}
              onClick={() => void save(conflict.updated_at)}
            >
              Overwrite with mine
            </Button>
          </div>
        </section>
      )}

      {page && (
        <section className={pageStyles.section}>
          <div
            className={`${styles.layout} ${problem ? styles.withProblem : ""}`}
          >
            <MarkdownEditor
              label="Help text"
              value={value}
              onChange={setValue}
              maxLength={HELP_MAX_CHARS}
              rows={18}
              hint="Markdown. Figures come from the Figure menu; HTML and other images are not allowed."
            />
            {problem && (
              <div className={styles.problem} role="alert">
                <h3>Not saved</h3>
                <p>{problem.detail}</p>
                {problem.constructs.length > 0 && (
                  <ul aria-label="Unsupported content">
                    {problem.constructs.map((c) => (
                      <li key={c}>
                        <code>{c}</code>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className={pageStyles.actionsRow}>
            <Button
              variant="primary"
              disabled={saving || !dirty}
              onClick={() => void save(page.updated_at)}
            >
              Save
            </Button>
            <Button
              variant="secondary"
              disabled={saving || !isEdited}
              onClick={() => setConfirmReset(true)}
            >
              Reset to default
            </Button>
            <Button
              variant="secondary"
              aria-pressed={showDiff}
              onClick={() => setShowDiff((v) => !v)}
            >
              Compare with default
            </Button>
          </div>

          {confirmReset && (
            <div
              className={styles.confirm}
              role="group"
              aria-label="Confirm reset"
            >
              <p>
                Reset this page to the default text? Your version stays in the
                history.
              </p>
              <div className={pageStyles.actionsRow}>
                <Button
                  variant="danger"
                  disabled={saving}
                  onClick={() => void reset()}
                >
                  Reset page
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setConfirmReset(false)}
                >
                  Keep my version
                </Button>
              </div>
            </div>
          )}

          {showDiff && (
            <div className={styles.compare}>
              <h2 className={pageStyles.sectionTitle}>
                Your text against the default
              </h2>
              {value === bundled ? (
                <p className={styles.muted}>
                  Your text is the same as the default.
                </p>
              ) : (
                <pre className={styles.diff} aria-label="Differences">
                  {diff.map((line, index) => (
                    <span
                      key={index}
                      className={`${styles.diffLine} ${
                        line.kind === "added"
                          ? styles.added
                          : line.kind === "removed"
                            ? styles.removed
                            : ""
                      }`}
                    >
                      {line.kind === "added"
                        ? "+ "
                        : line.kind === "removed"
                          ? "- "
                          : "  "}
                      {line.text}
                    </span>
                  ))}
                </pre>
              )}
              <p className={styles.muted}>
                Lines starting with a minus are only in the default; lines
                starting with a plus are only in your text.
              </p>
            </div>
          )}

          <div className={styles.history}>
            <button
              type="button"
              className={styles.historyToggle}
              aria-expanded={historyOpen}
              onClick={toggleHistory}
            >
              <Icon name="chevron-right" size={14} className="nd-chevron" />
              History
            </button>
            {historyOpen && (
              <div className={styles.historyBody}>
                {revisions === null ? (
                  <LoadingState>Loading history…</LoadingState>
                ) : revisions.length === 0 ? (
                  <p className={styles.muted}>No earlier versions yet.</p>
                ) : (
                  <ul className={styles.list}>
                    {revisions.map((revision) => (
                      <li key={revision.id} className={styles.row}>
                        <span className={styles.rowTitle}>
                          Version {revision.number}:{" "}
                          {ACTION_LABELS[revision.action] ?? revision.action}{" "}
                          {who(revision.saved_by_name, revision.saved_at)}
                        </span>
                        <button
                          type="button"
                          className={pageStyles.rowAction}
                          aria-label={`Restore version ${revision.number}`}
                          onClick={() => void restore(revision)}
                        >
                          Restore
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      <p className={styles.footnote}>
        Help for phases, steps and checkpoints is part of the process and is
        edited in the process editor.{" "}
        <Link to="/manage/process">Go to Manage, Process</Link>
      </p>
    </div>
  );
}
