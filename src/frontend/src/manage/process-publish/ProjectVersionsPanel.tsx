import { useCallback, useEffect, useState } from "react";
import { getMigrationPreview, listProjectVersions } from "../../api/methods";
import type {
  MigrationResult,
  VersionProjects,
} from "../../funnel/methodTypes";
import { Button } from "../../shared/Button";
import { StatusBanner } from "../../shared/StatusBanner";
import { MigrateDialog, type MigrateScope } from "./MigrateDialog";
import { plural } from "./mapping";
import { ProjectLinks } from "./ProjectLinks";
import styles from "./ProcessPublish.module.css";

type Props = {
  methodKey: string;
  canMigrate?: boolean;
  reloadKey?: unknown;
  onChanged?: (result: MigrationResult) => void;
};

/** Projects of the selected method that run on an earlier version. */
export function ProjectVersionsPanel({
  methodKey,
  canMigrate = true,
  reloadKey,
  onChanged,
}: Props) {
  const [versions, setVersions] = useState<VersionProjects[] | null>(null);
  const [waiting, setWaiting] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<MigrateScope | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    listProjectVersions(methodKey)
      .then(async (list) => {
        if (cancelled) return;
        setVersions(list);
        const older = list.filter((v) => !v.current && v.running > 0);
        const previews = await Promise.all(
          older.map((v) =>
            getMigrationPreview(methodKey, v.version).catch(() => null),
          ),
        );
        if (cancelled) return;
        setWaiting(
          new Set(
            previews.flatMap((p) => p?.waiting.map((w) => w.identifier) ?? []),
          ),
        );
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setError(
            e instanceof Error
              ? e.message
              : "Failed to load projects by version",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [methodKey, reloadKey, tick]);

  const handleMigrated = useCallback(
    (result: MigrationResult) => {
      setTick((t) => t + 1);
      onChanged?.(result);
    },
    [onChanged],
  );

  const older = (versions ?? []).filter((v) => !v.current && v.running > 0);

  return (
    <section aria-label="Projects by version">
      <h3 style={{ margin: "var(--space-4) 0 var(--space-2)" }}>
        Projects by version
      </h3>
      <StatusBanner variant="error" message={error} />
      {versions && older.length === 0 && !error && (
        <p className={styles.meta}>
          All running projects use the current version.
        </p>
      )}
      {older.map((v) => (
        <div key={v.version} className={styles.versionBlock}>
          <div className={styles.versionHead}>
            <strong>Version {v.version}</strong>
            <span>{plural(v.running, "running project")}</span>
            {v.ended > 0 && (
              <span className={styles.meta}>
                {v.ended} stopped or completed, never moved
              </span>
            )}
            {canMigrate && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setScope({ kind: "version", version: v.version })
                }
              >
                Move to the current version…
              </Button>
            )}
          </div>
          {v.projects.map((p) => (
            <div key={p.identifier} className={styles.projectRow}>
              <ProjectLinks identifiers={[p.identifier]} />
              <span>{p.title}</span>
              <span className={styles.meta}>
                {waiting.has(p.identifier)
                  ? "Waiting for an open checkpoint, then upgraded"
                  : "Kept on this version (new projects only)"}
              </span>
              {canMigrate && !waiting.has(p.identifier) && (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={`Move ${p.identifier} to the current version`}
                  onClick={() =>
                    setScope({
                      kind: "project",
                      version: v.version,
                      identifier: p.identifier,
                    })
                  }
                >
                  Move…
                </Button>
              )}
            </div>
          ))}
        </div>
      ))}
      <MigrateDialog
        open={scope !== null}
        onClose={() => setScope(null)}
        methodKey={methodKey}
        scope={scope}
        onMigrated={handleMigrated}
      />
    </section>
  );
}
