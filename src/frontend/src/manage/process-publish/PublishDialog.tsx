import { useEffect, useState } from "react";
import { ApiError } from "../../api/client";
import {
  getPublishPreview,
  getVersion,
  publishWithMigration,
} from "../../api/methods";
import type {
  Issue,
  MappingIncomplete,
  MethodDefinition,
  MigrationMapping,
  MigrationNeeds,
  MigrationPreview,
  PublishInput,
  PublishResult,
} from "../../funnel/methodTypes";
import { Badge } from "../../shared/Badge";
import { Button } from "../../shared/Button";
import { LoadingState } from "../../shared/LoadingState";
import { Modal } from "../../shared/Modal";
import { StatusBanner } from "../../shared/StatusBanner";
import { Textarea } from "../../shared/Textarea";
import { MigrationMappingForm } from "./MigrationMappingForm";
import { countNeeds, missingNeeds, plural } from "./mapping";
import { ProjectLinks } from "./ProjectLinks";
import styles from "./ProcessPublish.module.css";

type Strategy = "new_projects_only" | "migrate";

type Props = {
  open: boolean;
  onClose: () => void;
  methodKey: string;
  version: number | null;
  onPublished?: (result: PublishResult) => void;
};

const NO_MISSING: MigrationNeeds = { phases: [], tracks: [], paths: [] };

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

function bodyOf(e: unknown): Record<string, unknown> | null {
  if (!(e instanceof ApiError) || typeof e.body !== "object" || !e.body) {
    return null;
  }
  return e.body as Record<string, unknown>;
}

function ResultSummary({ result }: { result: PublishResult }) {
  const { migration } = result;
  const lines: string[] = [];
  if (migration.upgraded.length > 0) {
    lines.push(`${plural(migration.upgraded.length, "project")} upgraded`);
  }
  if (migration.migrated.length > 0) {
    lines.push(`${plural(migration.migrated.length, "project")} migrated`);
  }
  if (migration.waiting.length > 0) {
    lines.push(
      `${plural(migration.waiting.length, "project")} will be upgraded when the open checkpoint closes`,
    );
  }
  return (
    <>
      <StatusBanner
        variant="success"
        message={`Version ${result.version} is published.`}
      />
      {lines.length > 0 ? (
        <ul className={styles.list} aria-label="Result">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : (
        <p className={styles.meta}>No running projects were affected.</p>
      )}
    </>
  );
}

/** Publish dialog with a preview of what happens to running projects. */
export function PublishDialog({
  open,
  onClose,
  methodKey,
  version,
  onPublished,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preview, setPreview] = useState<MigrationPreview | null>(null);
  const [target, setTarget] = useState<MethodDefinition | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [strategy, setStrategy] = useState<Strategy | null>(null);
  const [mapping, setMapping] = useState<MigrationMapping>({});
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [serverMissing, setServerMissing] =
    useState<MigrationNeeds>(NO_MISSING);
  const [serverInvalid, setServerInvalid] = useState<string[]>([]);
  const [result, setResult] = useState<PublishResult | null>(null);

  useEffect(() => {
    if (!open || version === null) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setPreview(null);
    setTarget(null);
    setIssues([]);
    setStrategy(null);
    setMapping({});
    setSummary("");
    setError(null);
    setNotice(null);
    setServerMissing(NO_MISSING);
    setServerInvalid([]);
    setResult(null);
    Promise.all([
      getPublishPreview(methodKey, version),
      getVersion(methodKey, version),
    ])
      .then(([p, v]) => {
        if (cancelled) return;
        setPreview(p);
        setTarget(v.definition);
        setIssues(v.issues);
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setLoadError(errorText(e, "Failed to load the preview"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, methodKey, version]);

  const errorIssues = issues.filter((i) => i.severity === "error");
  const breaking = preview !== null && !preview.compatible;
  const needsChoice =
    preview !== null &&
    (preview.strategy_required || (breaking && preview.candidates > 0));
  const missing = preview ? missingNeeds(preview, mapping) : NO_MISSING;
  const mappingGaps = strategy === "migrate" ? countNeeds(missing) : 0;
  const blocked = errorIssues.length > 0;
  const canPublish =
    !blocked &&
    !busy &&
    (!needsChoice || strategy !== null) &&
    mappingGaps === 0;

  function finish() {
    if (result) onPublished?.(result);
    onClose();
  }

  async function publish() {
    if (version === null) return;
    const input: PublishInput = {};
    if (summary.trim()) input.change_summary = summary.trim();
    if (needsChoice && strategy) {
      input.strategy = strategy;
      if (strategy === "migrate") input.mapping = mapping;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    setServerMissing(NO_MISSING);
    setServerInvalid([]);
    try {
      setResult(await publishWithMigration(methodKey, version, input));
    } catch (e) {
      const body = bodyOf(e);
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 409 && body?.code === "strategy_required") {
        setPreview(body.preview as MigrationPreview);
        setStrategy(null);
        setNotice(
          "These changes affect running projects. Choose what happens to them before publishing.",
        );
      } else if (status === 409) {
        setIssues((body?.issues as Issue[] | undefined) ?? []);
        setError(
          typeof body?.detail === "string"
            ? body.detail
            : "The draft has errors and cannot be published.",
        );
      } else if (status === 422 && body?.code === "mapping_incomplete") {
        const incomplete = body as unknown as MappingIncomplete;
        setServerMissing(incomplete.missing ?? NO_MISSING);
        setServerInvalid(incomplete.invalid ?? []);
        setError(
          typeof incomplete.detail === "string"
            ? incomplete.detail
            : "The mapping is incomplete.",
        );
      } else {
        setError(errorText(e, "Publishing failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  const shownMissing: MigrationNeeds =
    countNeeds(missing) > 0 ? missing : serverMissing;

  return (
    <Modal
      open={open}
      onClose={finish}
      title={result ? "Version published" : "Publish version"}
    >
      <div className={styles.body}>
        {loading && (
          <LoadingState>Checking the effect on projects…</LoadingState>
        )}
        <StatusBanner variant="error" message={loadError} />
        {result ? (
          <>
            <ResultSummary result={result} />
            <div className={styles.actions}>
              <Button onClick={finish}>Close</Button>
            </div>
          </>
        ) : (
          preview && (
            <>
              {blocked ? (
                <>
                  <StatusBanner
                    variant="error"
                    message={`Publishing is blocked: the draft has ${plural(errorIssues.length, "error")}. Fix them first.`}
                  />
                  <ul className={styles.list} aria-label="Issues">
                    {errorIssues.map((i, n) => (
                      <li key={`${i.code}-${n}`}>
                        {i.message}
                        {i.path && (
                          <span className={styles.meta}> {i.path}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <>
                  {preview.changes.length > 0 && (
                    <ul className={styles.list} aria-label="Changes to publish">
                      {preview.changes.map((c, i) => (
                        <li key={`${c.path}-${i}`}>
                          <Badge variant={c.breaking ? "danger" : "neutral"}>
                            {c.breaking ? "Breaking" : "Compatible"}
                          </Badge>{" "}
                          {c.message}
                        </li>
                      ))}
                    </ul>
                  )}
                  <StatusBanner variant="info" message={notice} />
                  {!breaking || preview.candidates === 0 ? (
                    <CompatibleInfo preview={preview} />
                  ) : (
                    <BreakingInfo
                      preview={preview}
                      target={target}
                      strategy={strategy}
                      onStrategy={setStrategy}
                      mapping={mapping}
                      onMapping={setMapping}
                      missing={shownMissing}
                      serverInvalid={serverInvalid}
                    />
                  )}
                  <Textarea
                    label="Change summary (optional)"
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    placeholder="What changed and why"
                  />
                </>
              )}
              <StatusBanner variant="error" message={error} />
              <div className={styles.actions}>
                {!blocked && (
                  <Button onClick={() => void publish()} disabled={!canPublish}>
                    {strategy === "migrate" ? "Publish and migrate" : "Publish"}
                  </Button>
                )}
                <Button variant="secondary" onClick={finish}>
                  {blocked ? "Close" : "Cancel"}
                </Button>
              </div>
            </>
          )
        )}
      </div>
    </Modal>
  );
}

function CompatibleInfo({ preview }: { preview: MigrationPreview }) {
  const upgrading = preview.would_move.length;
  return (
    <div>
      <p className={styles.meta}>
        Publishing makes this version the one new projects start on.
      </p>
      {upgrading > 0 && (
        <p>
          {plural(upgrading, "running project")} will be upgraded automatically.
        </p>
      )}
      {preview.waiting.length > 0 && (
        <p>
          {plural(preview.waiting.length, "project")} wait
          {preview.waiting.length === 1 ? "s" : ""} for an open checkpoint and{" "}
          {preview.waiting.length === 1 ? "is" : "are"} upgraded when it closes:{" "}
          <ProjectLinks
            identifiers={preview.waiting.map((w) => w.identifier)}
          />
        </p>
      )}
    </div>
  );
}

type BreakingProps = {
  preview: MigrationPreview;
  target: MethodDefinition | null;
  strategy: Strategy | null;
  onStrategy: (s: Strategy) => void;
  mapping: MigrationMapping;
  onMapping: (m: MigrationMapping) => void;
  missing: MigrationNeeds;
  serverInvalid: string[];
};

function BreakingInfo({
  preview,
  target,
  strategy,
  onStrategy,
  mapping,
  onMapping,
  missing,
  serverInvalid,
}: BreakingProps) {
  return (
    <>
      <StatusBanner
        variant="warning"
        message={`Breaking change: ${plural(preview.candidates, "running project")} use the published version, and this draft changes what they depend on. Choose what happens to them.`}
      />
      <fieldset className={styles.choice}>
        <legend>Running projects</legend>
        <label className={styles.radio}>
          <input
            type="radio"
            name="strategy"
            checked={strategy === "new_projects_only"}
            onChange={() => onStrategy("new_projects_only")}
          />
          <span>
            <strong>Only new projects use this version</strong>
            <br />
            <span className={styles.meta}>
              Existing projects stay on their version.
            </span>
          </span>
        </label>
        <label className={styles.radio}>
          <input
            type="radio"
            name="strategy"
            checked={strategy === "migrate"}
            onChange={() => onStrategy("migrate")}
          />
          <span>
            <strong>Move running projects to this version</strong>
            <br />
            <span className={styles.meta}>
              Choose where projects in removed phases, tracks and paths go.
            </span>
          </span>
        </label>
      </fieldset>
      {strategy === "migrate" && (
        <MigrationMappingForm
          preview={preview}
          target={target}
          value={mapping}
          onChange={onMapping}
          missing={missing}
          serverInvalid={serverInvalid}
        />
      )}
      {strategy === "migrate" && preview.fields_set_aside.length > 0 && (
        <p className={styles.meta}>
          Some field values no longer fit and are kept out of sight:{" "}
          {preview.fields_set_aside.map((f) => f.label).join(", ")}.
        </p>
      )}
    </>
  );
}
