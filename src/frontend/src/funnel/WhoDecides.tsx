import { CheckpointGlyph } from "./CheckpointGlyph";
import type {
  CheckpointRule,
  MethodCheckpoint,
  MethodDefinition,
} from "./methodTypes";
import styles from "./WhoDecides.module.css";

export type DecisionParty = { key: string; label: string };

export const TEAM_PARTY: DecisionParty = {
  key: "__team__",
  label: "Your team",
};
export const UNNAMED_PARTY: DecisionParty = {
  key: "__unnamed__",
  label: "The decision-maker",
};

export const RULE_LEGEND: Record<CheckpointRule, string> = {
  authority_decides: "Decides",
  team_records: "Your team checks this itself",
  auto_if_safe: "Self-assessment: passes when no answer needs review",
  objection_window: "Objection window: passes unless someone objects",
};

const RULE_ORDER = Object.keys(RULE_LEGEND) as CheckpointRule[];

function authorityParty(
  definition: MethodDefinition,
  key: string,
): DecisionParty {
  const authority = (definition.authorities ?? []).find((a) => a.key === key);
  if (authority) return { key, label: authority.label };
  const role = (definition.roles ?? []).find((r) => r.key === key);
  return { key, label: role?.label ?? key };
}

function reviewerKeys(
  definition: MethodDefinition,
  checkpoint: MethodCheckpoint,
): string[] {
  const wanted = new Set(checkpoint.form?.questionnaires ?? []);
  const keys: string[] = [];
  for (const questionnaire of definition.questionnaires ?? []) {
    if (!wanted.has(questionnaire.key)) continue;
    if (questionnaire.authority) keys.push(questionnaire.authority);
    for (const question of questionnaire.questions ?? []) {
      if (question.authority) keys.push(question.authority);
    }
  }
  return [...new Set(keys)];
}

/**
 * The parties that decide a checkpoint of the method.
 *
 * Parameters
 * ----------
 * definition
 *     The method definition, for authority and role labels.
 * checkpoint
 *     The checkpoint as the definition describes it.
 *
 * Returns
 * -------
 * DecisionParty[]
 *     The project team for checks it does itself, the reviewers of a
 *     self-assessment, or the named authorities; a generic party when the
 *     definition names nobody.
 */
export function checkpointParties(
  definition: MethodDefinition,
  checkpoint: MethodCheckpoint,
): DecisionParty[] {
  if (checkpoint.rule === "team_records") return [TEAM_PARTY];
  const keys =
    checkpoint.rule === "auto_if_safe"
      ? reviewerKeys(definition, checkpoint)
      : (checkpoint.authorities ?? []);
  if (keys.length === 0) {
    return checkpoint.rule === "auto_if_safe" ? [TEAM_PARTY] : [UNNAMED_PARTY];
  }
  return keys.map((key) => authorityParty(definition, key));
}

type Cell = { key: string; label: string; rule: CheckpointRule };

type Row = { party: DecisionParty; cells: Map<string, Cell[]> };

/**
 * One row per party that decides somewhere, with its checkpoints per phase.
 *
 * Parameters
 * ----------
 * definition
 *     The method definition.
 *
 * Returns
 * -------
 * Row[]
 *     The project team first, then authorities in definition order.
 */
export function decisionRows(definition: MethodDefinition): Row[] {
  const rows = new Map<string, Row>();
  for (const phase of definition.phases) {
    for (const checkpoint of phase.checkpoints ?? []) {
      for (const party of checkpointParties(definition, checkpoint)) {
        const row = rows.get(party.key) ?? { party, cells: new Map() };
        const cells = row.cells.get(phase.key) ?? [];
        cells.push({
          key: checkpoint.key,
          label: checkpoint.label,
          rule: checkpoint.rule,
        });
        row.cells.set(phase.key, cells);
        rows.set(party.key, row);
      }
    }
  }
  const order = [
    TEAM_PARTY.key,
    ...(definition.authorities ?? []).map((a) => a.key),
  ];
  const rank = (key: string) => {
    const i = order.indexOf(key);
    return i === -1 ? order.length : i;
  };
  return [...rows.values()].sort(
    (a, b) => rank(a.party.key) - rank(b.party.key),
  );
}

type Props = {
  definition: MethodDefinition;
  currentPhaseKey?: string;
  caption?: string;
};

/**
 * Swimlane of who decides in which phase: a row per party, a column per phase.
 *
 * Parameters
 * ----------
 * definition
 *     The method definition to draw.
 * currentPhaseKey
 *     Phase to highlight, for example the phase a project is in.
 * caption
 *     Table caption; defaults to "Who decides in each phase".
 */
export function WhoDecides({
  definition,
  currentPhaseKey,
  caption = "Who decides in each phase",
}: Props) {
  const rows = decisionRows(definition);
  const phases = definition.phases;
  const rules = new Set<CheckpointRule>();
  for (const row of rows) {
    for (const cells of row.cells.values()) {
      for (const cell of cells) rules.add(cell.rule);
    }
  }
  const currentClass = (key: string) =>
    key === currentPhaseKey ? styles.current : undefined;

  return (
    <div className={styles.root}>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <caption className={styles.caption}>{caption}</caption>
          <thead>
            <tr>
              <th scope="col" className={styles.partyHead}>
                Decision-maker
              </th>
              {phases.map((phase, i) => (
                <th
                  key={phase.key}
                  scope="col"
                  className={currentClass(phase.key)}
                  aria-current={
                    phase.key === currentPhaseKey ? "step" : undefined
                  }
                >
                  <span className={styles.phaseNo}>{i + 1}</span>
                  {phase.label}
                  {phase.key === currentPhaseKey && (
                    <span className={styles.srOnly}> (current phase)</span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={phases.length + 1} className={styles.empty}>
                  No checkpoints in this process.
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.party.key}>
                <th scope="row" className={styles.party}>
                  {row.party.label}
                </th>
                {phases.map((phase) => (
                  <td key={phase.key} className={currentClass(phase.key)}>
                    {(row.cells.get(phase.key) ?? []).map((cell) => (
                      <span key={cell.key} className={styles.mark}>
                        <CheckpointGlyph rule={cell.rule} size={14} />
                        <span>{cell.label}</span>
                      </span>
                    ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rules.size > 0 && (
        <ul className={styles.legend} aria-label="Legend">
          {RULE_ORDER.filter((rule) => rules.has(rule)).map((rule) => (
            <li key={rule}>
              <CheckpointGlyph rule={rule} size={14} />
              {RULE_LEGEND[rule]}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
