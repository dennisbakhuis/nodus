import { useEffect, useState } from "react";
import { ApiError } from "../../api/client";
import {
  getMigrationPreview,
  getPublishedVersion,
  migrateProject,
  migrateVersion,
} from "../../api/methods";
import type {
  MappingIncomplete,
  MethodDefinition,
  MigrationMapping,
  MigrationNeeds,
  MigrationPreview,
  MigrationResult,
} from "../../funnel/methodTypes";
import { Button } from "../../shared/Button";
import { LoadingState } from "../../shared/LoadingState";
import { Modal } from "../../shared/Modal";
import { StatusBanner } from "../../shared/StatusBanner";
import { MigrationMappingForm } from "./MigrationMappingForm";
import {
  countNeeds,
  missingNeeds,
  plural,
  scopeToProject,
  summaryLine,
} from "./mapping";
import { ProjectLinks } from "./ProjectLinks";
import styles from "./ProcessPublish.module.css";

export type MigrateScope =
  | { kind: "version"; version: number }
  | { kind: "project"; version: number; identifier: string };

type Props = {
  open: boolean;
  onClose: () => void;
  methodKey: string;
  scope: MigrateScope | null;
  onMigrated?: (result: MigrationResult) => void;
};

const NO_MISSING: MigrationNeeds = { phases: [], tracks: [], paths: [] };

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

/** Moves the running projects of an earlier version to the published one. */
export function MigrateDialog({
  open,
  onClose,
  methodKey,
  scope,
  onMigrated,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preview, setPreview] = useState<MigrationPreview | null>(null);
  const [target, setTarget] = useState<MethodDefinition | null>(null);
  const [mapping, setMapping] = useState<MigrationMapping>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverMissing, setServerMissing] =
    useState<MigrationNeeds>(NO_MISSING);
  const [serverInvalid, setServerInvalid] = useState<string[]>([]);
  const [result, setResult] = useState<MigrationResult | null>(null);

  const version = scope?.version ?? null;
  const identifier = scope?.kind === "project" ? scope.identifier : null;

  useEffect(() => {
    if (!open || version === null) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setPreview(null);
    setMapping({});
    setError(null);
    setServerMissing(NO_MISSING);
    setServerInvalid([]);
    setResult(null);
    Promise.all([
      getMigrationPreview(methodKey, version),
      getPublishedVersion(methodKey),
    ])
      .then(([p, v]) => {
        if (cancelled) return;
        setPreview(identifier ? scopeToProject(p, identifier) : p);
        setTarget(v.definition);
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
  }, [open, methodKey, version, identifier]);

  const missing = preview ? missingNeeds(preview, mapping) : NO_MISSING;
  const nothingToMove = preview !== null && preview.would_move.length === 0;
  const canMigrate =
    preview !== null && !busy && !nothingToMove && countNeeds(missing) === 0;

  function finish() {
    if (result) onMigrated?.(result);
    onClose();
  }

  async function migrate() {
    if (!scope) return;
    setBusy(true);
    setError(null);
    setServerMissing(NO_MISSING);
    setServerInvalid([]);
    const body = preview?.compatible ? undefined : mapping;
    try {
      setResult(
        scope.kind === "project"
          ? await migrateProject(methodKey, scope.identifier, body)
          : await migrateVersion(methodKey, scope.version, body),
      );
    } catch (e) {
      const data =
        e instanceof ApiError && typeof e.body === "object" && e.body
          ? (e.body as Record<string, unknown>)
          : null;
      if (
        e instanceof ApiError &&
        e.status === 422 &&
        data?.code === "mapping_incomplete"
      ) {
        const incomplete = data as unknown as MappingIncomplete;
        setServerMissing(incomplete.missing ?? NO_MISSING);
        setServerInvalid(incomplete.invalid ?? []);
        setError(
          typeof incomplete.detail === "string"
            ? incomplete.detail
            : "The mapping is incomplete.",
        );
      } else {
        setError(errorText(e, "Moving the projects failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  const shown = countNeeds(missing) > 0 ? missing : serverMissing;
  const title =
    identifier !== null
      ? `Move ${identifier} to the current version`
      : "Move to the current version";

  return (
    <Modal open={open} onClose={finish} title={title}>
      <div className={styles.body}>
        {loading && <LoadingState>Checking the projects…</LoadingState>}
        <StatusBanner variant="error" message={loadError} />
        {result ? (
          <>
            <StatusBanner
              variant="success"
              message={`${plural(result.upgraded.length + result.migrated.length, "project")} moved to version ${result.to_version}.`}
            />
            {result.waiting.length > 0 && (
              <p className={styles.meta}>
                {plural(result.waiting.length, "project")} will move when the
                open checkpoint closes.
              </p>
            )}
            <div className="nd-dialog__actions">
              <Button onClick={finish}>Close</Button>
            </div>
          </>
        ) : (
          preview && (
            <>
              <p className={styles.meta}>
                Moves running projects from version {preview.from_version} to
                version {preview.to_version}.{" "}
                {preview.compatible
                  ? "The versions are compatible, so no mapping is needed."
                  : "The versions differ in ways that need a choice."}
              </p>
              {preview.waiting.length > 0 && (
                <p>
                  Waiting for an open checkpoint:{" "}
                  <ProjectLinks
                    identifiers={preview.waiting.map((w) => w.identifier)}
                  />
                  . They move when it closes.
                </p>
              )}
              {!preview.compatible && (
                <MigrationMappingForm
                  preview={preview}
                  target={target}
                  value={mapping}
                  onChange={setMapping}
                  missing={shown}
                  serverInvalid={serverInvalid}
                />
              )}
              {preview.compatible && (
                <p className={styles.summary}>{summaryLine(preview)}</p>
              )}
              {nothingToMove && (
                <StatusBanner
                  variant="info"
                  message="No project can move right now."
                />
              )}
              <StatusBanner variant="error" message={error} />
              <div className="nd-dialog__actions">
                <Button variant="secondary" onClick={finish}>
                  Cancel
                </Button>
                <Button onClick={() => void migrate()} disabled={!canMigrate}>
                  Move projects
                </Button>
              </div>
            </>
          )
        )}
      </div>
    </Modal>
  );
}
