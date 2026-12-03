import { slugifyHeading } from "../help/HelpMarkdown";
import { MethodViewer } from "./MethodViewer";
import { EFFECT_LABELS, RULE_LABELS, pathIndex } from "./methodLayout";
import type {
  MethodCheckpoint,
  MethodDefinition,
  MethodPhase,
  VersionDetail,
} from "./methodTypes";

export const PROCESS_SECTION_TITLE = "How the process works here";

const h2 = {
  fontSize: "var(--font-size-xl)",
  color: "var(--color-brand-dark-blue)",
  margin: "var(--space-8) 0 var(--space-3)",
} as const;
const h3 = {
  fontSize: "var(--font-size-lg)",
  color: "var(--color-brand-dark-blue)",
  margin: "var(--space-6) 0 var(--space-2)",
} as const;
const h4 = {
  fontSize: "var(--font-size-md)",
  color: "var(--color-dark-text)",
  margin: "var(--space-5) 0 var(--space-2)",
} as const;
const small = { fontSize: "var(--font-size-sm)", margin: "var(--space-1) 0" };

function PhaseSection({
  definition,
  phase,
  index,
}: {
  definition: MethodDefinition;
  phase: MethodPhase;
  index: number;
}) {
  const paths = pathIndex(definition);
  const pathNames = (keys?: string[] | null) =>
    keys && keys.length > 0
      ? keys.map((k) => paths.get(k)?.label ?? k).join(", ")
      : null;
  const authorityLabel = (key: string) =>
    definition.authorities?.find((a) => a.key === key)?.label ?? key;
  const roleLabel = (key: string) =>
    definition.roles?.find((r) => r.key === key)?.label ?? key;
  const phaseLabel = (key?: string | null) =>
    definition.phases.find((p) => p.key === key)?.label ?? key ?? "";
  const endLabel = (key?: string | null) =>
    definition.end_states?.find((e) => e.key === key)?.label ?? key ?? "";

  const deliverables = (phase.steps ?? []).flatMap((s) => s.deliverables ?? []);
  const raci = Object.entries(phase.raci ?? {});

  function outcomeText(c: MethodCheckpoint): string[] {
    return (c.outcomes ?? []).map((o) => {
      let text = `${o.label} (${EFFECT_LABELS[o.effect].toLowerCase()}`;
      if (o.effect === "return") text += ` to ${phaseLabel(o.target_phase)}`;
      if (o.effect === "stop" || o.effect === "complete")
        text += `: ${endLabel(o.end_state)}`;
      if (o.sets_path)
        text += `; path ${paths.get(o.sets_path)?.label ?? o.sets_path}`;
      return `${text})`;
    });
  }

  return (
    <div>
      <h4 style={h4}>
        {index + 1}. {phase.label}
      </h4>
      {phase.description && <p style={small}>{phase.description}</p>}
      {(phase.steps ?? []).length > 0 && (
        <>
          <p style={{ ...small, fontWeight: 700 }}>Steps</p>
          <ol style={{ ...small, paddingLeft: "var(--space-5)" }}>
            {(phase.steps ?? []).map((s) => {
              const named = pathNames(s.paths);
              return (
                <li key={s.key}>
                  {s.label}
                  {named ? ` (path: ${named})` : ""}
                  {s.description ? `: ${s.description}` : ""}
                </li>
              );
            })}
          </ol>
        </>
      )}
      {deliverables.length > 0 && (
        <>
          <p style={{ ...small, fontWeight: 700 }}>Deliverables</p>
          <ul style={{ ...small, paddingLeft: "var(--space-5)" }}>
            {deliverables.map((d) => (
              <li key={d.key}>{d.label}</li>
            ))}
          </ul>
        </>
      )}
      {(phase.checkpoints ?? []).length > 0 && (
        <>
          <p style={{ ...small, fontWeight: 700 }}>Checkpoints</p>
          <ul style={{ ...small, paddingLeft: "var(--space-5)" }}>
            {(phase.checkpoints ?? []).map((c) => {
              const named = pathNames(c.paths);
              return (
                <li key={c.key}>
                  <strong>{c.label}</strong> ({RULE_LABELS[c.rule]})
                  {named ? ` (path: ${named})` : ""}
                  {c.description ? `. ${c.description}` : ""}
                  <br />
                  Who decides:{" "}
                  {(c.authorities ?? []).length > 0
                    ? (c.authorities ?? []).map(authorityLabel).join(", ")
                    : "the team"}
                  <br />
                  Possible outcomes: {outcomeText(c).join("; ")}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {raci.length > 0 && (
        <table
          style={{
            ...small,
            borderCollapse: "collapse",
            marginTop: "var(--space-2)",
          }}
        >
          <caption style={{ textAlign: "left", fontWeight: 700 }}>
            Responsibilities in {phase.label}
          </caption>
          <thead>
            <tr>
              <th style={{ textAlign: "left", padding: "2px 12px 2px 0" }}>
                Role
              </th>
              <th style={{ textAlign: "left" }}>RACI</th>
            </tr>
          </thead>
          <tbody>
            {raci.map(([role, letter]) => (
              <tr key={role}>
                <td style={{ padding: "2px 12px 2px 0" }}>{roleLabel(role)}</td>
                <td>{letter}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Generated Guide section: one block per published method, read from its definition. */
export function MethodGuideSection({
  versions,
}: {
  versions: VersionDetail[];
}) {
  if (versions.length === 0) return null;
  return (
    <section aria-label={PROCESS_SECTION_TITLE}>
      <h2 id={slugifyHeading(PROCESS_SECTION_TITLE)} style={h2}>
        {PROCESS_SECTION_TITLE}
      </h2>
      {versions.map((v) => (
        <div key={v.method_key}>
          <h3 id={slugifyHeading(v.method_name)} style={h3}>
            {v.method_name}
          </h3>
          {v.definition.meta.description && (
            <p style={small}>{v.definition.meta.description}</p>
          )}
          <div style={{ margin: "var(--space-3) 0 var(--space-4)" }}>
            <MethodViewer definition={v.definition} compact />
          </div>
          {v.definition.phases.map((phase, i) => (
            <PhaseSection
              key={phase.key}
              definition={v.definition}
              phase={phase}
              index={i}
            />
          ))}
        </div>
      ))}
    </section>
  );
}
