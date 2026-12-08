import type { ReactNode } from "react";
import { EFFECT_LABELS, RULE_LABELS, pathIndex } from "./methodLayout";
import type {
  Binding,
  MethodCheckpoint,
  MethodDefinition,
  MethodEndState,
  MethodPhase,
  MethodStep,
} from "./methodTypes";

export type Resolved =
  | { kind: "phase"; phase: MethodPhase }
  | { kind: "step"; phase: MethodPhase; step: MethodStep }
  | { kind: "checkpoint"; phase: MethodPhase; checkpoint: MethodCheckpoint }
  | { kind: "end"; endState: MethodEndState };

/**
 * Resolve a dotted path such as `phases.1.steps.0` to the element it names.
 *
 * Returns null when the path does not point at anything in the definition.
 */
export function resolvePath(
  definition: MethodDefinition,
  path: string | null | undefined,
): Resolved | null {
  if (!path) return null;
  const parts = path.split(".");
  if (parts[0] === "end_states" && parts.length === 2) {
    const endState = definition.end_states?.[Number(parts[1])];
    return endState ? { kind: "end", endState } : null;
  }
  if (parts[0] !== "phases") return null;
  const phase = definition.phases[Number(parts[1])];
  if (!phase) return null;
  if (parts.length === 2) return { kind: "phase", phase };
  if (parts.length === 4 && parts[2] === "steps") {
    const step = phase.steps?.[Number(parts[3])];
    return step ? { kind: "step", phase, step } : null;
  }
  if (parts.length === 4 && parts[2] === "checkpoints") {
    const checkpoint = phase.checkpoints?.[Number(parts[3])];
    return checkpoint ? { kind: "checkpoint", phase, checkpoint } : null;
  }
  return null;
}

const sectionTitle = {
  margin: "var(--space-3) 0 var(--space-1)",
  fontSize: "var(--type-label)",
  fontWeight: "var(--font-weight-medium)",
  color: "var(--neutral-ink-muted)",
} as const;

const list = {
  margin: 0,
  paddingLeft: "var(--space-4)",
  fontSize: "var(--font-size-sm)",
  lineHeight: "var(--line-height-body)",
  listStyle: "disc",
} as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 style={sectionTitle}>{title}</h4>
      {children}
    </div>
  );
}

type Props = {
  definition: MethodDefinition;
  resolved: Resolved | null;
  bindings?: Binding[];
  applies: boolean;
  className?: string;
};

/** Side panel with the details of the selected phase, step, checkpoint or end state. */
export function MethodDetailPanel({
  definition,
  resolved,
  bindings,
  applies,
  className,
}: Props) {
  const paths = pathIndex(definition);
  const fieldLabel = (key: string) =>
    definition.fields?.find((f) => f.key === key)?.label ?? key;
  const roleLabel = (key: string) =>
    definition.roles?.find((r) => r.key === key)?.label ?? key;
  const questionnaireLabel = (key: string) =>
    definition.questionnaires?.find((q) => q.key === key)?.label ?? key;
  const phaseLabel = (key: string | null | undefined) =>
    definition.phases.find((p) => p.key === key)?.label ?? key ?? "";
  const endLabel = (key: string | null | undefined) =>
    definition.end_states?.find((e) => e.key === key)?.label ?? key ?? "";
  const trackLabel = (key: string) =>
    definition.tracks?.find((t) => t.key === key)?.label ?? key;
  const pathLabel = (key: string) => paths.get(key)?.label ?? key;
  const deliverableLabel = (key: string) => {
    for (const phase of definition.phases)
      for (const step of phase.steps ?? [])
        for (const d of step.deliverables ?? [])
          if (d.key === key) return d.label;
    return key;
  };

  function authorityText(key: string): string {
    const authority = definition.authorities?.find((a) => a.key === key);
    const label = authority?.label ?? key;
    if (authority?.kind === "role") return `${label} (filled per project)`;
    const binding = bindings?.find((b) => b.authority_key === key);
    if (!bindings) return label;
    return binding?.team_name
      ? `${label} (${binding.team_name})`
      : `${label} (not bound to a team)`;
  }

  const description = (text: string | undefined) =>
    text ? (
      <p
        style={{ margin: "var(--space-2) 0", fontSize: "var(--font-size-sm)" }}
      >
        {text}
      </p>
    ) : null;

  const filters = (
    tracks: string[] | null | undefined,
    pathKeys: string[] | null | undefined,
  ) =>
    (tracks && tracks.length > 0) || (pathKeys && pathKeys.length > 0) ? (
      <Section title="Applies to">
        <ul style={list}>
          {tracks && tracks.length > 0 && (
            <li>Tracks: {tracks.map(trackLabel).join(", ")}</li>
          )}
          {pathKeys && pathKeys.length > 0 && (
            <li>Paths: {pathKeys.map(pathLabel).join(", ")}</li>
          )}
        </ul>
      </Section>
    ) : null;

  let body: ReactNode;
  let title = "Details";
  if (!resolved) {
    body = (
      <p
        style={{
          margin: "var(--space-2) 0 0",
          fontSize: "var(--font-size-sm)",
          color: "var(--neutral-ink-muted)",
        }}
      >
        Select a phase, step or checkpoint to see its details.
      </p>
    );
  } else if (resolved.kind === "phase") {
    const { phase } = resolved;
    title = phase.label;
    const raci = Object.entries(phase.raci ?? {});
    body = (
      <>
        {description(phase.description)}
        {phase.group && (
          <p style={{ margin: 0, fontSize: "var(--font-size-sm)" }}>
            Group: {phase.group}
          </p>
        )}
        {raci.length > 0 && (
          <Section title="Responsibilities (RACI)">
            <ul style={list}>
              {raci.map(([role, letter]) => (
                <li key={role}>
                  {roleLabel(role)}: {letter}
                </li>
              ))}
            </ul>
          </Section>
        )}
        <Section title="Steps">
          <ol style={{ ...list, listStyle: "decimal" }}>
            {(phase.steps ?? []).map((s) => (
              <li key={s.key}>{s.label}</li>
            ))}
          </ol>
        </Section>
        {(phase.checkpoints ?? []).length > 0 && (
          <Section title="Checkpoints">
            <ul style={list}>
              {(phase.checkpoints ?? []).map((c) => (
                <li key={c.key}>{c.label}</li>
              ))}
            </ul>
          </Section>
        )}
      </>
    );
  } else if (resolved.kind === "step") {
    const { step } = resolved;
    title = step.label;
    body = (
      <>
        {description(step.description)}
        {filters(step.tracks, step.paths)}
        {(step.deliverables ?? []).length > 0 && (
          <Section title="Deliverables">
            <ul style={list}>
              {(step.deliverables ?? []).map((d) => (
                <li key={d.key}>
                  {d.label} ({d.kind ?? "link"})
                </li>
              ))}
            </ul>
          </Section>
        )}
        {(step.fields ?? []).length > 0 && (
          <Section title="Fields">
            <ul style={list}>
              {(step.fields ?? []).map((f) => (
                <li key={f}>{fieldLabel(f)}</li>
              ))}
            </ul>
          </Section>
        )}
      </>
    );
  } else if (resolved.kind === "checkpoint") {
    const { checkpoint: c } = resolved;
    title = c.label;
    const form = c.form ?? {};
    body = (
      <>
        {description(c.description)}
        <p style={{ margin: 0, fontSize: "var(--font-size-sm)" }}>
          Rule: {RULE_LABELS[c.rule]}
          {c.rule === "objection_window" && c.wait_days
            ? ` (${c.wait_days} working days)`
            : ""}
          {c.required === false ? ", can be skipped" : ""}
        </p>
        {filters(c.tracks, c.paths)}
        {(c.authorities ?? []).length > 0 && (
          <Section title="Who decides">
            <ul style={list}>
              {(c.authorities ?? []).map((a) => (
                <li key={a}>{authorityText(a)}</li>
              ))}
            </ul>
          </Section>
        )}
        {(form.questionnaires ?? []).length > 0 && (
          <Section title="Self-assessments">
            <ul style={list}>
              {(form.questionnaires ?? []).map((q) => (
                <li key={q}>{questionnaireLabel(q)}</li>
              ))}
            </ul>
          </Section>
        )}
        {(form.criteria ?? []).length > 0 && (
          <Section title="Criteria">
            <ul style={list}>
              {(form.criteria ?? []).map((cr) => (
                <li key={cr.key}>{cr.label}</li>
              ))}
            </ul>
          </Section>
        )}
        {(form.fields ?? []).length > 0 && (
          <Section title="Fields">
            <ul style={list}>
              {(form.fields ?? []).map((f) => (
                <li key={f}>{fieldLabel(f)}</li>
              ))}
            </ul>
          </Section>
        )}
        {(form.deliverables ?? []).length > 0 && (
          <Section title="Deliverables">
            <ul style={list}>
              {(form.deliverables ?? []).map((d) => (
                <li key={d}>{deliverableLabel(d)}</li>
              ))}
            </ul>
          </Section>
        )}
        <Section title="Outcomes">
          <ul style={list}>
            {(c.outcomes ?? []).map((o) => (
              <li key={o.key}>
                <strong>{o.label}</strong>: {EFFECT_LABELS[o.effect]}
                {o.effect === "return" && o.target_phase
                  ? ` to ${phaseLabel(o.target_phase)}`
                  : ""}
                {(o.effect === "stop" || o.effect === "complete") && o.end_state
                  ? ` (${endLabel(o.end_state)})`
                  : ""}
                {o.sets_path ? `; sets route ${pathLabel(o.sets_path)}` : ""}
                {o.requires_rationale ? "; needs a reason" : ""}
              </li>
            ))}
          </ul>
        </Section>
      </>
    );
  } else {
    const { endState } = resolved;
    title = endState.label;
    body = (
      <>
        {description(endState.description)}
        <p style={{ margin: 0, fontSize: "var(--font-size-sm)" }}>
          {endState.kind === "completed" ? "Completed" : "Stopped"}
        </p>
      </>
    );
  }

  return (
    <aside aria-label="Details" className={className}>
      <h3
        style={{
          margin: 0,
          fontSize: "var(--type-section)",
          fontWeight: "var(--font-weight-semibold)",
          lineHeight: "var(--line-height-tight)",
          color: "var(--neutral-ink)",
        }}
      >
        {title}
      </h3>
      {!applies && (
        <p
          style={{
            margin: "var(--space-2) 0",
            fontSize: "var(--font-size-sm)",
            color: "var(--neutral-ink-muted)",
          }}
        >
          This does not apply to the selected track or route.
        </p>
      )}
      {body}
    </aside>
  );
}
