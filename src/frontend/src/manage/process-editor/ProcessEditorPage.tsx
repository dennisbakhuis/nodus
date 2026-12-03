import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { ApiError } from "../../api/client";
import {
  getMethod,
  getVersion,
  importMethod,
  listBindings,
  listMethods,
  publishVersion,
  saveDraft,
  validateMethod,
} from "../../api/methods";
import type {
  Binding,
  Comparison,
  Issue,
  MethodDefinition,
} from "../../funnel/methodTypes";
import { Badge } from "../../shared/Badge";
import { Button } from "../../shared/Button";
import { useConfirm } from "../../shared/ConfirmDialog";
import { LoadingState } from "../../shared/LoadingState";
import { Modal } from "../../shared/Modal";
import { StatusBanner } from "../../shared/StatusBanner";
import { Textarea } from "../../shared/Textarea";
import { AssessmentsTab } from "./AssessmentsTab";
import { EditorProvider, type EditorApi } from "./context";
import { FlowTab } from "./FlowTab";
import { IntakeTab } from "./IntakeTab";
import { IssuePanel } from "./IssuePanel";
import {
  findElement,
  issueTarget,
  markIndex,
  TABS,
  type EditorTab,
} from "./issues";
import { uniqueKey } from "./keys";
import {
  AuthoritiesTab,
  FieldsTab,
  RolesTab,
  SettingsTab,
  TracksTab,
} from "./ListTabs";
import {
  describeRemoval,
  removeItem,
  type ListRef,
  updateItem,
} from "./operations";
import { editorReducer, initialState, isDirty } from "./reducer";
import { newMethodTemplate } from "./templates";
import { TryModal } from "./TryModal";
import { useUnsavedGuard } from "./useUnsavedGuard";
import styles from "./ProcessEditor.module.css";

export const VALIDATION_DELAY_MS = 400;

type Phase = "loading" | "ready" | "error";

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

function schemaMessages(e: unknown): string[] | null {
  if (!(e instanceof ApiError) || e.status !== 422) return null;
  const detail = e.detail;
  if (!Array.isArray(detail)) return null;
  return detail.map((d) => {
    const item = d as Record<string, unknown>;
    return `${String(item.path ?? "")}: ${String(item.message ?? item.msg ?? "Invalid value")}`;
  });
}

function schemaIssues(e: unknown): Issue[] {
  return (schemaMessages(e) ?? []).map((m) => {
    const [path = "", ...rest] = m.split(": ");
    return {
      severity: "error" as const,
      code: "schema",
      message: rest.join(": ") || m,
      path,
    };
  });
}

/** The full-width outline editor for one method. */
function ProcessEditorPage() {
  const { key: routeKey = "" } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const isNew = routeKey === "new";
  const fromParam = searchParams.get("from");

  const [state, dispatch] = useReducer(editorReducer, undefined, () =>
    initialState(newMethodTemplate()),
  );
  const def = state.present;
  const dirty = isDirty(state);
  useUnsavedGuard(dirty);

  const [phase, setPhase] = useState<Phase>(isNew ? "ready" : "loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [methodKey, setMethodKey] = useState<string | null>(
    isNew ? null : routeKey,
  );
  const [draftVersion, setDraftVersion] = useState<number | null>(null);
  const [baseVersion, setBaseVersion] = useState<number | null>(null);
  const [bindings, setBindings] = useState<Binding[]>([]);
  const loadedFor = useRef<string | null>(null);

  const [tab, setTab] = useState<EditorTab>("flow");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [jump, setJump] = useState<string | null>(null);

  const [issues, setIssues] = useState<Issue[]>([]);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [methodExists, setMethodExists] = useState(false);
  const [validating, setValidating] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [tryOpen, setTryOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [summary, setSummary] = useState("");
  const [publishIssues, setPublishIssues] = useState<Issue[]>([]);
  const [publishError, setPublishError] = useState<string | null>(null);

  useEffect(() => {
    if (isNew) return;
    if (loadedFor.current === routeKey) {
      loadedFor.current = null;
      return;
    }
    let cancelled = false;
    setPhase("loading");
    (async () => {
      try {
        const detail = await getMethod(routeKey);
        const from = fromParam ? Number(fromParam) : null;
        const target =
          from ??
          detail.draft_version?.version ??
          detail.published_version?.version ??
          detail.versions[0]?.version;
        if (target === undefined)
          throw new Error("This method has no versions.");
        const version = await getVersion(routeKey, target);
        const b = await listBindings(routeKey).catch(() => []);
        if (cancelled) return;
        dispatch({ type: "load", definition: version.definition });
        setMethodKey(routeKey);
        setDraftVersion(
          from === null && version.status === "draft" ? version.version : null,
        );
        setBaseVersion(from ?? detail.published_version?.version ?? null);
        setBindings(b);
        setOpen(
          new Set(
            version.definition.phases[0]
              ? [`phase:${version.definition.phases[0].key}`]
              : [],
          ),
        );
        setPhase("ready");
      } catch (e) {
        if (cancelled) return;
        setLoadError(errorText(e, "Failed to load the method"));
        setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [routeKey, fromParam, isNew]);

  useEffect(() => {
    if (isNew && phase === "ready" && open.size === 0) {
      setOpen(new Set(["phase:explore"]));
    }
  }, [isNew, phase, open.size]);

  const validationDefinition = useMemo<MethodDefinition>(() => {
    const key = def.meta.key || methodKey || "new-method";
    return key === def.meta.key ? def : { ...def, meta: { ...def.meta, key } };
  }, [def, methodKey]);

  const firstValidation = useRef(true);
  useEffect(() => {
    if (phase !== "ready") return;
    const delay = firstValidation.current ? 0 : VALIDATION_DELAY_MS;
    firstValidation.current = false;
    let stale = false;
    setValidating(true);
    const timer = setTimeout(() => {
      validateMethod(validationDefinition)
        .then((result) => {
          if (stale) return;
          setIssues(result.issues);
          setComparison(result.comparison);
          setMethodExists(result.method_exists);
          setValidationError(null);
        })
        .catch((e) => {
          if (stale) return;
          const list = schemaIssues(e);
          if (list.length > 0) {
            setIssues(list);
            setComparison(null);
            setValidationError("The draft does not match the method format.");
          } else {
            setValidationError(errorText(e, "Checking the draft failed"));
          }
        })
        .finally(() => {
          if (!stale) setValidating(false);
        });
    }, delay);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [validationDefinition, phase]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        dispatch({ type: "undo" });
      } else if ((k === "z" && e.shiftKey) || k === "y") {
        e.preventDefault();
        dispatch({ type: "redo" });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!jump) return;
    const el = findElement(document, jump);
    setJump(null);
    if (!el) return;
    el.scrollIntoView?.({ block: "center", behavior: "smooth" });
    el.classList.add(styles.flash as string);
    const timer = setTimeout(
      () => el.classList.remove(styles.flash as string),
      2200,
    );
    return () => clearTimeout(timer);
  }, [jump, tab, open]);

  const marks = useMemo(() => markIndex(issues), [issues]);
  const tabMarks = useMemo(() => {
    const map = new Map<EditorTab, "error" | "warning">();
    for (const issue of issues) {
      const tabId = issueTarget(def, issue.path).tab;
      if (issue.severity === "error" || !map.has(tabId)) {
        map.set(tabId, issue.severity);
      }
    }
    return map;
  }, [issues, def]);
  const unbound = useMemo(
    () =>
      new Set(
        bindings
          .filter((b) => b.kind === "team" && !b.team_id)
          .map((b) => b.authority_key),
      ),
    [bindings],
  );

  const apply = useCallback<EditorApi["apply"]>((fn, coalesce) => {
    dispatch({ type: "apply", fn, coalesce });
  }, []);

  const update = useCallback<EditorApi["update"]>(
    (ref, key, patch, coalesce) => {
      dispatch({
        type: "apply",
        fn: (d) => updateItem(d, ref, key, patch),
        coalesce: coalesce ? `${coalesce}` : undefined,
      });
    },
    [],
  );

  const remove = useCallback(
    async (ref: ListRef, key: string, name: string) => {
      const lines = describeRemoval(def, ref, key);
      const ok = await confirm({
        title: `Remove "${name}"?`,
        body: (
          <div>
            <p>
              This removes it from the draft. You can undo it until you leave
              the editor.
            </p>
            {lines.length > 0 && (
              <>
                <p>These are affected and are cleaned up:</p>
                <ul>
                  {lines.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ),
        confirmLabel: "Remove",
        danger: true,
      });
      if (ok) dispatch({ type: "apply", fn: (d) => removeItem(d, ref, key) });
      return ok;
    },
    [confirm, def],
  );

  const api = useMemo<EditorApi>(
    () => ({
      def,
      marks,
      issues,
      unbound,
      bindings,
      isOpen: (id) => open.has(id),
      toggle: (id, value) =>
        setOpen((prev) => {
          const next = new Set(prev);
          const want = value ?? !next.has(id);
          if (want) next.add(id);
          else next.delete(id);
          return next;
        }),
      apply,
      update,
      remove,
      openAfterAdd: (id) => setOpen((prev) => new Set(prev).add(id)),
    }),
    [def, marks, issues, unbound, bindings, open, apply, update, remove],
  );

  function onJump(issue: Issue) {
    const target = issueTarget(def, issue.path);
    setTab(target.tab);
    setOpen((prev) => new Set([...prev, ...target.open]));
    setJump(issue.path);
  }

  const errorIssues = issues.filter((i) => i.severity === "error");

  async function save(): Promise<number | null> {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      let key = methodKey;
      let version: number;
      if (!key) {
        const existing = (await listMethods()).map((m) => m.key);
        key = uniqueKey(def.meta.name || "method", existing, "method");
        const keyed = { ...def, meta: { ...def.meta, key } };
        const created = await importMethod(keyed);
        version = created.version;
        dispatch({ type: "rekey", key });
        dispatch({ type: "saved", definition: keyed });
        loadedFor.current = key;
        setMethodKey(key);
        navigate(`/manage/process/${key}/edit`, { replace: true });
      } else {
        const keyed =
          def.meta.key === key ? def : { ...def, meta: { ...def.meta, key } };
        const saved = await saveDraft(key, keyed);
        version = saved.version;
        dispatch({ type: "saved", definition: def });
      }
      setDraftVersion(version);
      setSuccess(`Draft version ${version} saved.`);
      return version;
    } catch (e) {
      const list = schemaMessages(e);
      setError(
        list
          ? `The draft was not saved: ${list.join("; ")}`
          : errorText(e, "Saving the draft failed"),
      );
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function startPublish() {
    setPublishIssues([]);
    setPublishError(null);
    let version = draftVersion;
    if (dirty || version === null) {
      version = await save();
      if (version === null) return;
    }
    setDraftVersion(version);
    setPublishOpen(true);
  }

  async function doPublish() {
    if (!methodKey || draftVersion === null) return;
    setBusy(true);
    setPublishError(null);
    setPublishIssues([]);
    try {
      await publishVersion(
        methodKey,
        draftVersion,
        summary.trim() || undefined,
      );
      setPublishOpen(false);
      setSummary("");
      setSuccess(`Version ${draftVersion} is published.`);
      setBaseVersion(draftVersion);
      setDraftVersion(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const body = e.body as { detail?: unknown; issues?: Issue[] };
        setPublishIssues(body?.issues ?? []);
        setPublishError(
          typeof body?.detail === "string"
            ? body.detail
            : "The draft has errors and cannot be published.",
        );
      } else {
        setPublishError(errorText(e, "Publishing failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  if (phase === "loading") {
    return (
      <div className={styles.page}>
        <LoadingState block>Loading the method…</LoadingState>
      </div>
    );
  }
  if (phase === "error") {
    return (
      <div className={styles.page}>
        <Link className={styles.back} to="/manage/process">
          ← Back to Process
        </Link>
        <StatusBanner variant="error" message={loadError} />
      </div>
    );
  }

  const breaking = comparison !== null && !comparison.compatible;
  const status = dirty
    ? "Unsaved changes"
    : draftVersion !== null
      ? `Draft version ${draftVersion} saved`
      : baseVersion !== null
        ? `Copy of version ${baseVersion}, no draft yet`
        : "New method, not saved yet";

  return (
    <EditorProvider value={api}>
      <div className={styles.page}>
        <header className={styles.topbar}>
          <Link className={styles.back} to="/manage/process">
            ← Back to Process
          </Link>
          <h1 className={styles.title}>{def.meta.name || "Untitled method"}</h1>
          <span
            className={dirty ? styles.statusDirty : styles.status}
            role="status"
            aria-live="polite"
          >
            {status}
          </span>
          <span className={styles.topActions}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => dispatch({ type: "undo" })}
              disabled={state.past.length === 0}
              title="Undo (Ctrl or Cmd + Z)"
            >
              Undo
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => dispatch({ type: "redo" })}
              disabled={state.future.length === 0}
              title="Redo (Ctrl or Cmd + Shift + Z)"
            >
              Redo
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setTryOpen(true)}
            >
              Try as project lead
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void save()}
              disabled={busy || (!dirty && draftVersion !== null)}
            >
              Save draft
            </Button>
            <Button
              size="sm"
              onClick={() => void startPublish()}
              disabled={busy || errorIssues.length > 0 || validating}
              aria-describedby="publish-note"
            >
              Publish
            </Button>
          </span>
        </header>
        {errorIssues.length > 0 && (
          <p id="publish-note" className={styles.publishNote}>
            Publishing is blocked: fix the {errorIssues.length} error
            {errorIssues.length === 1 ? "" : "s"} listed under Checks. A draft
            with errors can still be saved.
          </p>
        )}
        <StatusBanner variant="success" message={success} />
        <StatusBanner variant="error" message={error} />
        {breaking && (
          <StatusBanner
            variant="warning"
            message="This draft has breaking changes compared with the published version. Running projects are affected and a migration step follows when you publish."
          />
        )}
        {draftVersion === null && fromParam && (
          <StatusBanner
            variant="info"
            message={`This starts from version ${fromParam}. Saving replaces any existing draft.`}
          />
        )}

        <div className={styles.layout}>
          <div className={styles.main}>
            <div
              role="tablist"
              aria-label="Method sections"
              className={styles.tabs}
            >
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  id={`tab-${t.id}`}
                  aria-selected={tab === t.id}
                  aria-controls="editor-panel"
                  className={tab === t.id ? styles.tabActive : styles.tab}
                  onClick={() => setTab(t.id)}
                >
                  {t.label}
                  {tabMarks.get(t.id) && (
                    <span
                      className={
                        tabMarks.get(t.id) === "error"
                          ? styles.markError
                          : styles.markWarning
                      }
                      role="img"
                      aria-label={
                        tabMarks.get(t.id) === "error"
                          ? "Has errors"
                          : "Has warnings"
                      }
                    />
                  )}
                </button>
              ))}
            </div>
            <div
              id="editor-panel"
              role="tabpanel"
              aria-labelledby={`tab-${tab}`}
              className={styles.tabPanel}
            >
              {tab === "flow" && <FlowTab />}
              {tab === "assessments" && <AssessmentsTab />}
              {tab === "fields" && <FieldsTab />}
              {tab === "roles" && <RolesTab />}
              {tab === "authorities" && <AuthoritiesTab />}
              {tab === "tracks" && <TracksTab />}
              {tab === "intake" && <IntakeTab />}
              {tab === "settings" && (
                <SettingsTab keyEditable={methodKey === null} />
              )}
            </div>
          </div>
          <IssuePanel
            issues={issues}
            validating={validating}
            validationError={validationError}
            comparison={comparison}
            methodExists={methodExists}
            onJump={onJump}
          />
        </div>

        <TryModal open={tryOpen} onClose={() => setTryOpen(false)} def={def} />

        <Modal
          open={publishOpen}
          onClose={() => setPublishOpen(false)}
          title="Publish version"
        >
          <div className={styles.publishBody}>
            {breaking && comparison && (
              <StatusBanner
                variant="warning"
                message="Breaking change: projects running on the published version are affected, and a migration step follows before they move."
              />
            )}
            {comparison && comparison.changes.length > 0 && (
              <ul className={styles.changeList} aria-label="Changes to publish">
                {comparison.changes.map((c, i) => (
                  <li key={`${c.path}-${i}`}>
                    <Badge variant={c.breaking ? "danger" : "neutral"}>
                      {c.breaking ? "Breaking" : "Compatible"}
                    </Badge>{" "}
                    {c.message}
                  </li>
                ))}
              </ul>
            )}
            <p className={styles.usedLine}>
              Publishing makes this version the one new projects start on.
            </p>
            <Textarea
              label="Change summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="What changed and why"
            />
            <StatusBanner variant="error" message={publishError} />
            {publishIssues.length > 0 && (
              <ul className={styles.changeList}>
                {publishIssues.map((i, n) => (
                  <li key={n}>{i.message}</li>
                ))}
              </ul>
            )}
            <div className={styles.publishActions}>
              <Button onClick={() => void doPublish()} disabled={busy}>
                Publish now
              </Button>
              <Button variant="secondary" onClick={() => setPublishOpen(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </Modal>
      </div>
    </EditorProvider>
  );
}

export default ProcessEditorPage;
export { ProcessEditorPage };
