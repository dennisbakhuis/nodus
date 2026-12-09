import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  archiveMethod,
  deleteMethod,
  restoreMethod,
  deleteDraft,
  exportVersion,
  getMethod,
  getVersion,
  importMethod,
  listBindings,
  listMethods,
  saveBindings,
  validateMethod,
} from "../api/methods";
import { ApiError } from "../api/client";
import { listTeams, type Team } from "../api/teams";
import { Chip, type ChipTone } from "../funnel/Chip";
import { MethodViewer } from "../funnel/MethodViewer";
import { formatDate } from "../funnel/ProjectCommonSection";
import type {
  Binding,
  Comparison,
  Issue,
  MethodDefinition,
  MethodDetail,
  MethodSummary,
  PublishResult,
  SchemaError,
  VersionDetail,
  VersionSummary,
} from "../funnel/methodTypes";
import { Badge } from "../shared/Badge";
import { Button } from "../shared/Button";
import { useConfirm } from "../shared/ConfirmDialog";
import { EmptyState } from "../shared/EmptyState";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { Table } from "../shared/Table";
import { ChangeList, Where } from "./process-publish/ChangeList";
import { ProjectVersionsPanel } from "./process-publish/ProjectVersionsPanel";
import { PublishDialog } from "./process-publish/PublishDialog";
import styles from "./ProcessPage.module.css";
import pageStyles from "./ManagePage.module.css";

const MAX_FILE_BYTES = 512 * 1024;

type Preview = {
  filename: string;
  definition: MethodDefinition;
  issues: Issue[];
  methodExists: boolean;
  comparison: Comparison | null;
};

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

function schemaErrors(e: unknown): SchemaError[] | null {
  if (!(e instanceof ApiError) || e.status !== 422) return null;
  const detail = e.detail;
  if (!Array.isArray(detail)) return null;
  return detail.map((d) => {
    const item = d as Record<string, unknown>;
    return {
      path: String(item.path ?? ""),
      message: String(item.message ?? item.msg ?? "Invalid value"),
    };
  });
}

function statusTone(status: VersionSummary["status"]): ChipTone {
  if (status === "published") return "success";
  if (status === "draft") return "warning";
  return "neutral";
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function usageText(m: MethodSummary): string | null {
  const parts = [
    m.project_count > 0 ? plural(m.project_count, "project") : null,
    (m.proposal_count ?? 0) > 0
      ? plural(m.proposal_count ?? 0, "proposal")
      : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" and ") : null;
}

function methodStatus(m: MethodSummary): { tone: ChipTone; text: string } {
  if (m.archived_at) return { tone: "neutral", text: "Archived" };
  if (m.published_version) {
    return {
      tone: "success",
      text: m.draft_version ? "Published, draft open" : "Published",
    };
  }
  if (m.draft_version) return { tone: "warning", text: "Draft only" };
  return { tone: "neutral", text: "No versions" };
}

function IssueList({
  issues,
  def,
}: {
  issues: Issue[];
  def: MethodDefinition | null;
}) {
  if (issues.length === 0) {
    return <p className={styles.meta}>No issues found.</p>;
  }
  return (
    <ul className={styles.issues} aria-label="Issues">
      {issues.map((issue, i) => (
        <li key={`${issue.code}-${issue.path}-${i}`} className={styles.issue}>
          <Badge variant={issue.severity === "error" ? "danger" : "warning"}>
            {issue.severity === "error" ? "Error" : "Warning"}
          </Badge>
          <span>
            <Where def={def} path={issue.path} /> {issue.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ProcessPage() {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const [importOpen, setImportOpen] = useState(false);

  const [methods, setMethods] = useState<MethodSummary[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [detail, setDetail] = useState<MethodDetail | null>(null);
  const [version, setVersion] = useState<VersionDetail | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [bindings, setBindings] = useState<Binding[]>([]);
  const [bindingEdits, setBindingEdits] = useState<Record<string, string>>({});
  const [teams, setTeams] = useState<Team[]>([]);

  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [versionsTick, setVersionsTick] = useState(0);
  const [busy, setBusy] = useState(false);

  const [preview, setPreview] = useState<Preview | null>(null);
  const [importErrors, setImportErrors] = useState<SchemaError[]>([]);
  const [importError, setImportError] = useState<string | null>(null);

  const refreshList = useCallback(async () => {
    try {
      setMethods(await listMethods({ includeArchived: true }));
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e, "Failed to load methods"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshList();
    listTeams()
      .then(setTeams)
      .catch(() => setTeams([]));
  }, [refreshList]);

  const loadVersion = useCallback(async (key: string, number: number) => {
    try {
      setVersion(await getVersion(key, number));
      setSelectedPath(null);
    } catch (e) {
      setError(errorText(e, "Failed to load the version"));
    }
  }, []);

  const loadMethod = useCallback(
    async (key: string, preferVersion?: number) => {
      try {
        const d = await getMethod(key);
        setDetail(d);
        const target =
          preferVersion ??
          d.draft_version?.version ??
          d.published_version?.version ??
          d.versions[0]?.version;
        if (target !== undefined) await loadVersion(key, target);
        else setVersion(null);
        const b = await listBindings(key);
        setBindings(b);
        setBindingEdits({});
      } catch (e) {
        setError(errorText(e, "Failed to load the method"));
      }
    },
    [loadVersion],
  );

  useEffect(() => {
    if (detail && detail.key === selectedKey) {
      detailRef.current?.scrollIntoView?.({
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [detail, selectedKey]);

  function selectMethod(m: MethodSummary) {
    setSelectedKey(m.key);
    setSuccess(null);
    setError(null);
    void loadMethod(m.key);
  }

  async function handleExport() {
    if (!version || !selectedKey) return;
    setError(null);
    try {
      const { blob, filename } = await exportVersion(
        selectedKey,
        version.version,
      );
      downloadBlob(blob, filename);
    } catch (e) {
      setError(errorText(e, "Export failed"));
    }
  }

  async function handlePublished(result: PublishResult) {
    if (!selectedKey) return;
    setPublishOpen(false);
    setSuccess(`Version ${result.version} is published.`);
    await refreshList();
    await loadMethod(selectedKey, result.version);
    setVersionsTick((t) => t + 1);
  }

  async function handleEditAsNewDraft() {
    if (!version || !selectedKey) return;
    if (detail?.draft_version) {
      const ok = await confirm({
        title: "Replace the draft?",
        body: `Version ${detail.draft_version.version} is the current draft. Saving your edits from version ${version.version} replaces it.`,
        confirmLabel: "Edit as new draft",
      });
      if (!ok) return;
    }
    navigate(
      `/manage/process/${encodeURIComponent(selectedKey)}/edit?from=${version.version}`,
    );
  }

  async function handleDeleteDraft() {
    if (!version || !selectedKey) return;
    const ok = await confirm({
      title: "Delete draft",
      body: `Delete draft version ${version.version}? This cannot be undone.`,
      danger: true,
      confirmLabel: "Delete draft",
    });
    if (!ok) return;
    setError(null);
    try {
      await deleteDraft(selectedKey);
      setSuccess("Draft deleted.");
      await refreshList();
      await loadMethod(selectedKey);
    } catch (e) {
      setError(errorText(e, "Delete failed"));
    }
  }

  async function handleArchive() {
    if (!detail) return;
    const running = (detail.projects_by_version ?? []).reduce(
      (sum, p) => sum + p.running,
      0,
    );
    const ok = await confirm({
      title: "Archive method",
      body: `Archive ${detail.name}? New projects and proposals can no longer start on it. ${
        running > 0
          ? `Its ${plural(running, "running project")} continue${running === 1 ? "s" : ""}. `
          : ""
      }You can restore it later.`,
      confirmLabel: "Archive",
    });
    if (!ok) return;
    setError(null);
    try {
      await archiveMethod(detail.key);
      setShowArchived(true);
      setSuccess(`${detail.name} is archived.`);
      await refreshList();
      await loadMethod(detail.key, version?.version);
    } catch (e) {
      setError(errorText(e, "Archiving failed"));
    }
  }

  async function handleRestore() {
    if (!detail) return;
    setError(null);
    try {
      await restoreMethod(detail.key);
      setSuccess(`${detail.name} is restored.`);
      await refreshList();
      await loadMethod(detail.key, version?.version);
    } catch (e) {
      setError(errorText(e, "Restoring failed"));
    }
  }

  async function handleDeleteMethod() {
    if (!detail) return;
    const ok = await confirm({
      title: "Delete method",
      body: `Delete ${detail.name} with its ${plural(detail.version_count, "version")} and its team bindings? This cannot be undone. Export a version first if you want to keep the file.`,
      danger: true,
      confirmLabel: "Delete method",
    });
    if (!ok) return;
    setError(null);
    try {
      await deleteMethod(detail.key);
      setSelectedKey(null);
      setDetail(null);
      setVersion(null);
      setSuccess(`${detail.name} is deleted.`);
      await refreshList();
    } catch (e) {
      setError(errorText(e, "Delete failed"));
    }
  }

  async function handleSaveBindings() {
    if (!selectedKey) return;
    setBusy(true);
    setError(null);
    try {
      const payload = bindings
        .filter((b) => b.kind === "team")
        .map((b) => ({
          authority_key: b.authority_key,
          team_id: (bindingEdits[b.authority_key] ?? b.team_id ?? "") || null,
        }));
      setBindings(await saveBindings(selectedKey, payload));
      setBindingEdits({});
      setSuccess("Bindings saved.");
    } catch (e) {
      setError(errorText(e, "Saving bindings failed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleFile(file: File) {
    setPreview(null);
    setImportErrors([]);
    setImportError(null);
    setSuccess(null);
    if (file.size > MAX_FILE_BYTES) {
      setImportError("The file is larger than 512 KB.");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      setImportError("The file is not valid JSON.");
      return;
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      setImportError("The file must contain a JSON object.");
      return;
    }
    const definition = parsed as MethodDefinition;
    setBusy(true);
    try {
      const result = await validateMethod(definition);
      setPreview({
        filename: file.name,
        definition,
        issues: result.issues,
        methodExists: result.method_exists,
        comparison: result.comparison,
      });
    } catch (e) {
      const list = schemaErrors(e);
      if (list) {
        setImportErrors(list);
        setImportError("The file does not match the method format.");
      } else {
        setImportError(errorText(e, "Validation failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  function clearImport() {
    setPreview(null);
    setImportErrors([]);
    setImportError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleImport() {
    if (!preview) return;
    setBusy(true);
    setImportError(null);
    try {
      const created = await importMethod(preview.definition);
      clearImport();
      setSuccess(
        `Imported ${created.method_name} as draft version ${created.version}.`,
      );
      await refreshList();
      setSelectedKey(created.method_key);
      await loadMethod(created.method_key, created.version);
    } catch (e) {
      const list = schemaErrors(e);
      if (list) setImportErrors(list);
      setImportError(errorText(e, "Import failed"));
    } finally {
      setBusy(false);
    }
  }

  const errorCount = useMemo(
    () => version?.issues.filter((i) => i.severity === "error").length ?? 0,
    [version],
  );
  const previewErrors =
    preview?.issues.filter((i) => i.severity === "error").length ?? 0;
  const hasOlderProjects = (detail?.projects_by_version ?? []).some(
    (p) => p.running > 0 && p.version !== detail?.published_version?.version,
  );
  const teamBindings = bindings.filter((b) => b.kind === "team");
  const archivedCount = methods.filter((m) => m.archived_at).length;
  const visibleMethods = showArchived
    ? methods
    : methods.filter((m) => !m.archived_at);
  const archived = Boolean(detail?.archived_at);
  const usage = detail ? usageText(detail) : null;

  return (
    <div className={styles.page}>
      <div className={`${pageStyles.header} ${pageStyles.headerRow}`}>
        <div>
          <h1>Process</h1>
          <p>
            Methods describe how projects move through the innovation funnel.
            Edit a method in the editor, or export it, change the file and
            import it again as a draft.
          </p>
        </div>
        <div className={styles.headerActions}>
          <Button
            variant="secondary"
            aria-expanded={importOpen}
            onClick={() => setImportOpen((v) => !v)}
          >
            Import
          </Button>
          <Button onClick={() => navigate("/manage/process/new/edit")}>
            New method
          </Button>
        </div>
      </div>

      <StatusBanner variant="success" message={success} />
      <StatusBanner variant="error" message={error} />

      {importOpen && (
        <section className={pageStyles.section}>
          <h2 className={pageStyles.sectionTitle}>Import a method</h2>
          <p className={pageStyles.sectionDesc}>
            Choose a method file (.json, at most 512 KB). It is checked first
            and nothing is stored until you confirm. An import always lands as a
            draft.
          </p>
          <div className={styles.actions}>
            <input
              ref={fileInputRef}
              type="file"
              className={styles.fileInput}
              accept=".json,application/json"
              aria-label="Method file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
              }}
            />
            {preview && (
              <button
                type="button"
                className={pageStyles.rowAction}
                onClick={clearImport}
              >
                Clear
              </button>
            )}
          </div>
          <StatusBanner variant="error" message={importError} />
          {importErrors.length > 0 && (
            <ul className={styles.issues} aria-label="Schema errors">
              {importErrors.map((e, i) => (
                <li key={`${e.path}-${i}`} className={styles.issue}>
                  <Badge variant="danger">Error</Badge>
                  <span>
                    <Where def={null} path={e.path} /> {e.message}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {preview && (
            <div aria-label="Import preview">
              <h3 className={styles.subtitle}>Preview</h3>
              <p className={styles.meta}>
                <strong>{preview.definition.meta.name}</strong> (
                {preview.definition.meta.key}).{" "}
                {preview.methodExists
                  ? "This replaces the draft of the existing method."
                  : "This creates a new method."}
              </p>
              <IssueList issues={preview.issues} def={preview.definition} />
              {preview.comparison && (
                <div>
                  <p className={styles.meta}>
                    Compared with the published version:{" "}
                    <Badge
                      variant={
                        preview.comparison.compatible ? "success" : "danger"
                      }
                    >
                      {preview.comparison.compatible
                        ? "Compatible"
                        : "Breaking"}
                    </Badge>
                  </p>
                  <ChangeList
                    changes={preview.comparison.changes}
                    def={preview.definition}
                    label="Changes"
                  />
                </div>
              )}
              <MethodViewer definition={preview.definition} compact />
              <div className={styles.actions}>
                <Button
                  variant="secondary"
                  onClick={handleImport}
                  disabled={busy}
                >
                  Import as draft
                </Button>
                {previewErrors > 0 && (
                  <span className={styles.meta}>
                    The draft has {previewErrors} error
                    {previewErrors === 1 ? "" : "s"} and cannot be published
                    until they are fixed.
                  </span>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      <section className={pageStyles.section}>
        {loading ? (
          <LoadingState>Loading methods…</LoadingState>
        ) : loadError ? (
          <StatusBanner variant="error" message={loadError} />
        ) : methods.length === 0 ? (
          <EmptyState>
            No methods yet. Create one or import a method file.
          </EmptyState>
        ) : (
          <>
            {archivedCount > 0 && (
              <label className={styles.archivedToggle}>
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => setShowArchived(e.target.checked)}
                />
                Show archived ({archivedCount})
              </label>
            )}
            {visibleMethods.length === 0 && (
              <p className={styles.meta}>Every method is archived.</p>
            )}
            <div className="nd-table-wrap" hidden={visibleMethods.length === 0}>
              <table className="nd-table">
                <caption className={styles.srOnly}>Methods</caption>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Status</th>
                    <th scope="col">Published</th>
                    <th scope="col">Draft</th>
                    <th scope="col">Projects</th>
                    <th scope="col">
                      <span className={styles.srOnly}>Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibleMethods.map((m) => {
                    const status = methodStatus(m);
                    const selected = m.key === selectedKey;
                    return (
                      <tr
                        key={m.key}
                        data-clickable="true"
                        aria-selected={selected}
                        onClick={() => selectMethod(m)}
                      >
                        <td>{m.name}</td>
                        <td>
                          <Chip tone={status.tone}>{status.text}</Chip>
                        </td>
                        <td>
                          {m.published_version
                            ? `Version ${m.published_version.version}`
                            : "None"}
                        </td>
                        <td>
                          {m.draft_version
                            ? `Version ${m.draft_version.version}`
                            : ""}
                        </td>
                        <td>{String(m.project_count)}</td>
                        <td>
                          <div className={styles.rowButtons}>
                            <button
                              type="button"
                              className={pageStyles.rowAction}
                              aria-label={`Open ${m.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                selectMethod(m);
                              }}
                            >
                              Open
                            </button>
                            {!m.archived_at && (
                              <button
                                type="button"
                                className={pageStyles.rowAction}
                                aria-label={`Edit ${m.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigate(
                                    `/manage/process/${encodeURIComponent(m.key)}/edit`,
                                  );
                                }}
                              >
                                Edit
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className={styles.hint}>
              Open a method to see its versions, its flow and who decides.
            </p>
          </>
        )}
      </section>

      {selectedKey && detail && (
        <section
          ref={detailRef}
          className={pageStyles.section}
          aria-label="Selected method"
        >
          <h2 className={pageStyles.sectionTitle}>{detail.name}</h2>
          {detail.description && (
            <p className={pageStyles.sectionDesc}>{detail.description}</p>
          )}
          {archived && (
            <p className={styles.archivedNote}>
              Archived on {formatDate(detail.archived_at ?? "")}. No new
              projects or proposals can start on this method, and it cannot be
              changed. Projects already on it continue.
            </p>
          )}
          <Table
            caption="Versions"
            rows={detail.versions}
            emptyMessage="This method has no versions yet."
            getRowKey={(v) => String(v.version)}
            onRowClick={(v) => void loadVersion(detail.key, v.version)}
            columns={[
              {
                key: "version",
                header: "Version",
                render: (v) => `Version ${v.version}`,
              },
              {
                key: "status",
                header: "Status",
                render: (v) => (
                  <Chip tone={statusTone(v.status)}>
                    {v.status.charAt(0).toUpperCase() + v.status.slice(1)}
                  </Chip>
                ),
              },
              { key: "label", header: "Label", render: (v) => v.label ?? "" },
              {
                key: "projects",
                header: "Projects",
                render: (v) => {
                  const entry = detail.projects_by_version?.find(
                    (p) => p.version === v.version,
                  );
                  if (!entry || entry.count === 0) return "";
                  return entry.running === entry.count
                    ? String(entry.count)
                    : `${entry.count} (${entry.running} running)`;
                },
              },
              {
                key: "summary",
                header: "Change summary",
                render: (v) => v.change_summary ?? "",
              },
              {
                key: "who",
                header: "Who and when",
                render: (v) => {
                  const published = v.status !== "draft";
                  const who = published
                    ? (v.published_by_name ?? v.created_by_name)
                    : v.created_by_name;
                  const when = formatDate(
                    published ? (v.published_at ?? v.created_at) : v.created_at,
                  );
                  return who ? `${who}, ${when}` : when;
                },
              },
            ]}
          />

          {hasOlderProjects && detail.published_version && (
            <ProjectVersionsPanel
              methodKey={detail.key}
              reloadKey={versionsTick}
              onChanged={() => {
                void refreshList();
                void loadMethod(detail.key, version?.version);
              }}
            />
          )}

          {version && (
            <>
              <div className={styles.actions}>
                <Button variant="secondary" onClick={handleExport}>
                  Export
                </Button>
                {archived ? null : version.status === "draft" ? (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      navigate(
                        `/manage/process/${encodeURIComponent(selectedKey)}/edit`,
                      )
                    }
                  >
                    Edit
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={handleEditAsNewDraft}>
                    Edit as new draft
                  </Button>
                )}
                {version.status === "draft" && !archived && (
                  <>
                    <Button
                      variant="secondary"
                      onClick={() => setPublishOpen(true)}
                      disabled={errorCount > 0 || busy}
                    >
                      Publish
                    </Button>
                    <Button
                      variant="secondary"
                      className={styles.dangerText}
                      onClick={handleDeleteDraft}
                    >
                      Delete draft
                    </Button>
                    {errorCount > 0 && (
                      <span className={styles.meta}>
                        Fix the {errorCount} error{errorCount === 1 ? "" : "s"}{" "}
                        below before publishing.
                      </span>
                    )}
                  </>
                )}
              </div>
              <h3 className={styles.subtitle}>
                Issues in version {version.version}
              </h3>
              <IssueList issues={version.issues} def={version.definition} />
              <h3 className={styles.subtitle}>Flow</h3>
              <div className={styles.flowWide}>
                <MethodViewer
                  definition={version.definition}
                  bindings={bindings}
                  selectedPath={selectedPath}
                  onSelect={setSelectedPath}
                />
              </div>
            </>
          )}

          <h3 className={styles.subtitle}>Who decides</h3>
          {bindings.length === 0 ? (
            <p className={styles.meta}>This method has no authorities.</p>
          ) : (
            <>
              <p className={styles.meta}>
                Team authorities are tied to a team here. Role authorities are
                filled in per project.
              </p>
              <Table
                caption="Authorities"
                rows={bindings}
                getRowKey={(b) => b.authority_key}
                columns={[
                  {
                    key: "authority",
                    header: "Authority",
                    render: (b) => b.label,
                  },
                  {
                    key: "kind",
                    header: "Kind",
                    render: (b) => (b.kind === "team" ? "Team" : "Role"),
                  },
                  {
                    key: "team",
                    header: "Team",
                    render: (b) =>
                      b.kind === "role" ? (
                        "Filled per project"
                      ) : (
                        <select
                          className={styles.select}
                          aria-label={`Team for ${b.label}`}
                          value={
                            bindingEdits[b.authority_key] ?? b.team_id ?? ""
                          }
                          onChange={(e) =>
                            setBindingEdits((prev) => ({
                              ...prev,
                              [b.authority_key]: e.target.value,
                            }))
                          }
                        >
                          <option value="">Not bound</option>
                          {teams.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      ),
                  },
                ]}
              />
              {teamBindings.length > 0 && (
                <div className={styles.actions}>
                  <Button
                    variant="secondary"
                    onClick={handleSaveBindings}
                    disabled={busy}
                  >
                    Save
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {selectedKey && detail && (
        <section
          className={pageStyles.section}
          aria-label="Archive or delete this method"
        >
          <h2 className={pageStyles.sectionTitle}>Archive or delete</h2>
          <p className={styles.meta}>
            {usage
              ? `${detail.name} has ${usage}, so it cannot be deleted. Archive it to close it for new projects and proposals.`
              : `Nothing uses ${detail.name}, so it can be deleted. Archive it instead to keep it and close it for new projects and proposals.`}
          </p>
          <div className={styles.actions}>
            {archived ? (
              <Button variant="secondary" onClick={handleRestore}>
                Restore
              </Button>
            ) : (
              <Button variant="secondary" onClick={handleArchive}>
                Archive
              </Button>
            )}
            {!usage && (
              <Button
                variant="secondary"
                className={styles.dangerText}
                onClick={handleDeleteMethod}
              >
                Delete method
              </Button>
            )}
          </div>
        </section>
      )}

      <PublishDialog
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        methodKey={selectedKey ?? ""}
        version={version?.status === "draft" ? version.version : null}
        onPublished={(r) => void handlePublished(r)}
      />
    </div>
  );
}
