import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  deleteDraft,
  exportVersion,
  getMethod,
  getVersion,
  importMethod,
  listBindings,
  listMethods,
  publishVersion,
  saveBindings,
  validateMethod,
} from "../api/methods";
import { ApiError } from "../api/client";
import { listTeams, type Team } from "../api/teams";
import { MethodViewer } from "../funnel/MethodViewer";
import type {
  Binding,
  Comparison,
  Issue,
  MethodDefinition,
  MethodDetail,
  MethodSummary,
  SchemaError,
  VersionDetail,
  VersionSummary,
} from "../funnel/methodTypes";
import { Badge } from "../shared/Badge";
import { Button } from "../shared/Button";
import { useConfirm } from "../shared/ConfirmDialog";
import { EmptyState } from "../shared/EmptyState";
import { LoadingState } from "../shared/LoadingState";
import { Modal } from "../shared/Modal";
import { StatusBanner } from "../shared/StatusBanner";
import { Table } from "../shared/Table";
import styles from "./ProcessPage.module.css";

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

function formatDate(value: string | null): string {
  return value ? new Date(value).toLocaleDateString("en-GB") : "";
}

function statusVariant(status: VersionSummary["status"]) {
  if (status === "published") return "success" as const;
  if (status === "draft") return "warning" as const;
  return "neutral" as const;
}

function IssueList({ issues }: { issues: Issue[] }) {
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
          <span>{issue.message}</span>
          {issue.path && <span className={styles.path}>{issue.path}</span>}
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

  const [methods, setMethods] = useState<MethodSummary[]>([]);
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
  const [publishIssues, setPublishIssues] = useState<Issue[]>([]);
  const [publishOpen, setPublishOpen] = useState(false);
  const [changeSummary, setChangeSummary] = useState("");
  const [busy, setBusy] = useState(false);

  const [preview, setPreview] = useState<Preview | null>(null);
  const [importErrors, setImportErrors] = useState<SchemaError[]>([]);
  const [importError, setImportError] = useState<string | null>(null);

  const refreshList = useCallback(async () => {
    try {
      setMethods(await listMethods());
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

  function selectMethod(m: MethodSummary) {
    setSelectedKey(m.key);
    setSuccess(null);
    setError(null);
    setPublishIssues([]);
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

  async function handlePublish() {
    if (!version || !selectedKey) return;
    setBusy(true);
    setError(null);
    setPublishIssues([]);
    try {
      await publishVersion(
        selectedKey,
        version.version,
        changeSummary.trim() || undefined,
      );
      setPublishOpen(false);
      setChangeSummary("");
      setSuccess(`Version ${version.version} is published.`);
      await refreshList();
      await loadMethod(selectedKey, version.version);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const body = e.body as { detail?: unknown; issues?: Issue[] };
        setPublishIssues(body?.issues ?? []);
        setError(
          typeof body?.detail === "string"
            ? body.detail
            : "The draft has errors and cannot be published.",
        );
        setPublishOpen(false);
      } else {
        setError(errorText(e, "Publish failed"));
      }
    } finally {
      setBusy(false);
    }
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
  const teamBindings = bindings.filter((b) => b.kind === "team");

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <h1>Process</h1>
        <p>
          Methods describe how projects move through the innovation funnel. Edit
          a method in the editor, or export it, change the file and import it
          again as a draft.
        </p>
      </div>

      <StatusBanner variant="success" message={success} />
      <StatusBanner variant="error" message={error} />
      {publishIssues.length > 0 && <IssueList issues={publishIssues} />}

      <div className={styles.actions}>
        <Button onClick={() => navigate("/manage/process/new/edit")}>
          New method
        </Button>
      </div>

      <section className={styles.section}>
        {loading ? (
          <LoadingState>Loading methods…</LoadingState>
        ) : loadError ? (
          <StatusBanner variant="error" message={loadError} />
        ) : methods.length === 0 ? (
          <EmptyState>No methods yet. Import a method file below.</EmptyState>
        ) : (
          <>
            <Table
              caption="Methods"
              rows={methods}
              getRowKey={(m) => m.key}
              onRowClick={selectMethod}
              columns={[
                { key: "name", header: "Name", render: (m) => m.name },
                { key: "key", header: "Key", render: (m) => m.key },
                {
                  key: "published",
                  header: "Published",
                  render: (m) =>
                    m.published_version
                      ? `Version ${m.published_version.version}`
                      : "None",
                },
                {
                  key: "draft",
                  header: "Draft",
                  render: (m) =>
                    m.draft_version ? `Version ${m.draft_version.version}` : "",
                },
                {
                  key: "projects",
                  header: "Projects",
                  render: (m) => String(m.project_count),
                },
              ]}
            />
            <p className={styles.hint}>
              Select a method to see its versions, its flow and who decides.
            </p>
          </>
        )}
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Import a method</h2>
        <p className={styles.sectionDesc}>
          Choose a method file (.json, at most 512 KB). It is checked first and
          nothing is stored until you confirm. An import always lands as a
          draft.
        </p>
        <div className={styles.actions}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            aria-label="Method file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
            }}
          />
          {preview && (
            <Button variant="secondary" size="sm" onClick={clearImport}>
              Clear
            </Button>
          )}
        </div>
        <StatusBanner variant="error" message={importError} />
        {importErrors.length > 0 && (
          <ul className={styles.issues} aria-label="Schema errors">
            {importErrors.map((e, i) => (
              <li key={`${e.path}-${i}`} className={styles.issue}>
                <Badge variant="danger">Error</Badge>
                <span>{e.message}</span>
                <span className={styles.path}>{e.path}</span>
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
            <IssueList issues={preview.issues} />
            {preview.comparison && (
              <div>
                <p className={styles.meta}>
                  Compared with the published version:{" "}
                  <Badge
                    variant={
                      preview.comparison.compatible ? "success" : "danger"
                    }
                  >
                    {preview.comparison.compatible ? "Compatible" : "Breaking"}
                  </Badge>
                </p>
                <ul className={styles.issues} aria-label="Changes">
                  {preview.comparison.changes.map((c, i) => (
                    <li key={`${c.path}-${i}`} className={styles.issue}>
                      <Badge variant={c.breaking ? "danger" : "neutral"}>
                        {c.breaking ? "Breaking" : "Compatible"}
                      </Badge>
                      <span>{c.message}</span>
                      <span className={styles.path}>{c.path}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <MethodViewer definition={preview.definition} compact />
            <div className={styles.actions}>
              <Button onClick={handleImport} disabled={busy}>
                Import as draft
              </Button>
              {previewErrors > 0 && (
                <span className={styles.meta}>
                  The draft has {previewErrors} error
                  {previewErrors === 1 ? "" : "s"} and cannot be published until
                  they are fixed.
                </span>
              )}
            </div>
          </div>
        )}
      </section>

      {selectedKey && detail && (
        <section className={styles.section} aria-label="Selected method">
          <h2 className={styles.sectionTitle}>{detail.name}</h2>
          {detail.description && (
            <p className={styles.sectionDesc}>{detail.description}</p>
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
                  <Badge variant={statusVariant(v.status)}>{v.status}</Badge>
                ),
              },
              { key: "label", header: "Label", render: (v) => v.label ?? "" },
              {
                key: "summary",
                header: "Change summary",
                render: (v) => v.change_summary ?? "",
              },
              {
                key: "who",
                header: "Who and when",
                render: (v) =>
                  v.status === "draft"
                    ? `${v.created_by_name ?? "Unknown"}, ${formatDate(v.created_at)}`
                    : `${v.published_by_name ?? v.created_by_name ?? "Unknown"}, ${formatDate(v.published_at ?? v.created_at)}`,
              },
            ]}
          />

          {version && (
            <>
              <div className={styles.actions}>
                <Button variant="secondary" onClick={handleExport}>
                  Export
                </Button>
                {version.status === "draft" ? (
                  <Button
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
                {version.status === "draft" && (
                  <>
                    <Button
                      onClick={() => setPublishOpen(true)}
                      disabled={errorCount > 0 || busy}
                    >
                      Publish
                    </Button>
                    <Button variant="danger" onClick={handleDeleteDraft}>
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
              <IssueList issues={version.issues} />
              <h3 className={styles.subtitle}>Flow</h3>
              <MethodViewer
                definition={version.definition}
                bindings={bindings}
                selectedPath={selectedPath}
                onSelect={setSelectedPath}
              />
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
                  <Button onClick={handleSaveBindings} disabled={busy}>
                    Save
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      <Modal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        title="Publish version"
      >
        <div style={{ padding: "var(--space-4)" }}>
          <p className={styles.meta}>
            Publishing makes this version the one new projects start on. Running
            projects are not changed silently.
          </p>
          <label className={styles.meta} htmlFor="change-summary">
            Change summary (optional)
          </label>
          <textarea
            id="change-summary"
            className={styles.textarea}
            value={changeSummary}
            onChange={(e) => setChangeSummary(e.target.value)}
          />
          <div className={styles.actions}>
            <Button onClick={handlePublish} disabled={busy}>
              Publish now
            </Button>
            <Button variant="secondary" onClick={() => setPublishOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
