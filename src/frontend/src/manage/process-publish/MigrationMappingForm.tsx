import type {
  MethodDefinition,
  MigrationMapping,
  MigrationNeed,
  MigrationNeeds,
  MigrationPreview,
} from "../../funnel/methodTypes";
import {
  CLEAR_VALUE,
  type NeedKind,
  isMapped,
  requiredNeeds,
  summaryLine,
} from "./mapping";
import { ProjectLinks } from "./ProjectLinks";
import styles from "./ProcessPublish.module.css";

type Option = { value: string; label: string };

type Props = {
  preview: MigrationPreview;
  target: MethodDefinition | null;
  value: MigrationMapping;
  onChange: (next: MigrationMapping) => void;
  missing: MigrationNeeds;
  serverInvalid?: string[];
};

function optionsFor(
  kind: NeedKind,
  need: MigrationNeed,
  target: MethodDefinition | null,
): Option[] {
  if (!target) return [];
  if (kind === "phases") {
    return target.phases.map((p) => ({ value: p.key, label: p.label }));
  }
  if (kind === "tracks") {
    return [
      ...(target.tracks ?? []).map((t) => ({ value: t.key, label: t.label })),
      { value: CLEAR_VALUE, label: "No track" },
    ];
  }
  const groups = target.path_groups ?? [];
  const scoped = groups.filter(
    (g) => !need.group_key || g.key === need.group_key,
  );
  const pool = scoped.length > 0 ? scoped : groups;
  return [
    ...pool.flatMap((g) =>
      g.paths.map((p) => ({ value: p.key, label: p.label })),
    ),
    { value: CLEAR_VALUE, label: "Clear path" },
  ];
}

const KIND_TITLE: Record<NeedKind, string> = {
  phases: "Phases",
  tracks: "Tracks",
  paths: "Paths",
};

const KIND_NOUN: Record<NeedKind, string> = {
  phases: "phase",
  tracks: "track",
  paths: "path",
};

/** Lets an admin choose where projects of removed phases, tracks and paths go. */
export function MigrationMappingForm({
  preview,
  target,
  value,
  onChange,
  missing,
  serverInvalid = [],
}: Props) {
  const required = requiredNeeds(preview);
  const kinds = (["phases", "tracks", "paths"] as NeedKind[]).filter(
    (k) => required[k].length > 0,
  );

  function select(kind: NeedKind, need: MigrationNeed, raw: string) {
    const table = { ...(value[kind] ?? {}) } as Record<string, string | null>;
    if (raw === "") delete table[need.key];
    else table[need.key] = raw === CLEAR_VALUE ? null : raw;
    onChange({ ...value, [kind]: table });
  }

  function current(kind: NeedKind, need: MigrationNeed): string {
    if (!isMapped(kind, need, value)) return "";
    const v = (value[kind] as Record<string, string | null>)[need.key];
    return v === null ? CLEAR_VALUE : (v ?? "");
  }

  const missingCount =
    missing.phases.length + missing.tracks.length + missing.paths.length;

  return (
    <div className={styles.mapping} aria-label="Migration mapping">
      {kinds.length === 0 && (
        <p className={styles.meta}>
          Every phase, track and path these projects use still exists. No
          mapping is needed.
        </p>
      )}
      {kinds.map((kind) => (
        <fieldset key={kind} className={styles.group}>
          <legend>{KIND_TITLE[kind]}</legend>
          {required[kind].map((need) => {
            const id = `map-${kind}-${need.group_key ?? ""}-${need.key}`;
            const label = `New ${KIND_NOUN[kind]} for ${need.label}`;
            return (
              <div key={id} className={styles.mapRow}>
                <label htmlFor={id}>
                  <strong>{need.label}</strong>
                  <span className={styles.meta}>
                    {" "}
                    {need.projects.length === 1
                      ? "1 project: "
                      : `${need.projects.length} projects: `}
                    <ProjectLinks identifiers={need.projects} />
                  </span>
                </label>
                <select
                  id={id}
                  className={styles.select}
                  aria-label={label}
                  value={current(kind, need)}
                  onChange={(e) => select(kind, need, e.target.value)}
                >
                  <option value="">Choose a {KIND_NOUN[kind]}…</option>
                  {optionsFor(kind, need, target).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </fieldset>
      ))}
      {missingCount > 0 && (
        <ul className={styles.problems} aria-label="Still to choose">
          {(["phases", "tracks", "paths"] as NeedKind[]).flatMap((kind) =>
            missing[kind].map((need) => (
              <li key={`${kind}-${need.key}`}>
                Choose a new {KIND_NOUN[kind]} for {need.label}
                {need.projects.length > 0 && ` (${need.projects.join(", ")})`}.
              </li>
            )),
          )}
        </ul>
      )}
      {serverInvalid.length > 0 && (
        <ul className={styles.problems} aria-label="Invalid choices">
          {serverInvalid.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <p className={styles.summary}>{summaryLine(preview)}</p>
    </div>
  );
}
