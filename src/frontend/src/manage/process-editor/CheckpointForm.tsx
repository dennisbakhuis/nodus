import type {
  CheckpointRule,
  MethodCheckpoint,
  MethodOutcome,
  MethodPhase,
  OutcomeEffect,
} from "../../funnel/methodTypes";
import { Select } from "../../shared/Select";
import { AddInline } from "./AddInline";
import { useEditor } from "./context";
import { EditorNote, HelpField, blankToAbsent } from "./HelpInputs";
import { SHORT_LINE_LABEL, ShortLine } from "./ShortLine";
import { TEXT_TARGETS } from "./textLimits";
import {
  EFFECT_EXPLAIN,
  EFFECT_NAMES,
  RULE_EXPLAIN,
  RULE_NAMES,
  authorityLabel,
  outcomeSummary,
} from "./describe";
import {
  REFS,
  addAuthority,
  addEndState,
  addField,
  addItem,
  addQuestionnaire,
  moveItem,
  renameItem,
  updateItem,
  type ListRef,
} from "./operations";
import {
  Check,
  EmptyHint,
  Fold,
  Hint,
  KeyNote,
  LabelInput,
  Mark,
  MultiPick,
  RowActions,
} from "./ui";
import styles from "./ProcessEditor.module.css";

type Filtered = { tracks?: string[] | null; paths?: string[] | null };

/** Track and path filters for a step or checkpoint. */
export function FilterFields({
  list,
  itemKey,
  element,
}: {
  list: ListRef;
  itemKey: string;
  element: Filtered;
}) {
  const { def, update } = useEditor();
  const tracks = def.tracks ?? [];
  const groups = (def.path_groups ?? []).filter((g) => g.paths.length > 0);
  if (tracks.length === 0 && groups.length === 0) return null;
  return (
    <div className={styles.filters}>
      {tracks.length > 0 && (
        <MultiPick
          legend="Only for these tracks (none ticked: all tracks)"
          options={tracks.map((t) => ({ value: t.key, label: t.label }))}
          selected={element.tracks ?? []}
          onChange={(next) =>
            update(list, itemKey, {
              tracks: next.length > 0 ? next : undefined,
            })
          }
        />
      )}
      {groups.length > 0 && (
        <MultiPick
          legend="Only on these paths (none ticked: all paths)"
          options={groups.flatMap((g) =>
            g.paths.map((p) => ({
              value: p.key,
              label: `${g.label}: ${p.label}`,
            })),
          )}
          selected={element.paths ?? []}
          onChange={(next) =>
            update(list, itemKey, { paths: next.length > 0 ? next : undefined })
          }
        />
      )}
    </div>
  );
}

function outcomeExtras(
  outcome: MethodOutcome,
  paths: { value: string; label: string }[],
): string {
  const set = [
    outcome.description ? "description" : null,
    outcome.requires_rationale ? "needs a rationale" : null,
    outcome.allows_conditions ? "allows conditions" : null,
    outcome.sets_path
      ? `sets path ${paths.find((p) => p.value === outcome.sets_path)?.label ?? outcome.sets_path}`
      : null,
  ].filter((part): part is string => part !== null);
  return set.length > 0 ? `More: ${set.join(", ")}` : "More options";
}

function count(n: number, one: string, many = `${one}s`): string {
  return n === 0 ? `no ${many}` : `${n} ${n === 1 ? one : many}`;
}

export function OutcomeRow({
  phase,
  cp,
  outcome,
  index,
  count,
}: {
  phase: MethodPhase;
  cp: MethodCheckpoint;
  outcome: MethodOutcome;
  index: number;
  count: number;
}) {
  const { def, apply, update, remove } = useEditor();
  const ref = REFS.outcomes(phase.key, cp.key);
  const phaseIndex = def.phases.findIndex((p) => p.key === phase.key);
  const earlier = def.phases.slice(0, phaseIndex);
  const ends = outcome.effect === "stop" || outcome.effect === "complete";
  const wantKind = outcome.effect === "stop" ? "stopped" : "completed";
  const pathOptions = (def.path_groups ?? []).flatMap((g) =>
    g.paths.map((p) => ({ value: p.key, label: `${g.label}: ${p.label}` })),
  );
  const path = `phases.${def.phases.indexOf(phase)}.checkpoints.${(phase.checkpoints ?? []).indexOf(cp)}.outcomes.${index}`;

  function changeEffect(effect: OutcomeEffect) {
    update(ref, outcome.key, {
      effect,
      target_phase: effect === "return" ? outcome.target_phase : null,
      end_state:
        effect === "stop" || effect === "complete" ? outcome.end_state : null,
      sets_path:
        effect === "stop" || effect === "complete" ? null : outcome.sets_path,
    });
  }

  return (
    <li className={styles.outcome} data-path={path}>
      <div className={styles.outcomeHead}>
        <Mark path={path} />
        <LabelInput
          label="Outcome label"
          value={outcome.label}
          onChange={(v) =>
            apply((d) => renameItem(d, ref, outcome.key, v), `o:${outcome.key}`)
          }
        />
        <Select
          label="Effect"
          style={{ height: 32 }}
          value={outcome.effect}
          onChange={(e) => changeEffect(e.target.value as OutcomeEffect)}
          options={(Object.keys(EFFECT_NAMES) as OutcomeEffect[]).map((k) => ({
            value: k,
            label: EFFECT_NAMES[k],
          }))}
        />
        {outcome.effect === "return" && (
          <Select
            label="Return to phase"
            style={{ height: 32 }}
            value={outcome.target_phase ?? ""}
            onChange={(e) =>
              update(ref, outcome.key, { target_phase: e.target.value || null })
            }
            options={[
              { value: "", label: "Pick an earlier phase" },
              ...earlier.map((p) => ({ value: p.key, label: p.label })),
            ]}
          />
        )}
        {ends && (
          <Select
            label="End state"
            style={{ height: 32 }}
            value={outcome.end_state ?? ""}
            onChange={(e) =>
              update(ref, outcome.key, { end_state: e.target.value || null })
            }
            options={[
              { value: "", label: "Pick an end state" },
              ...(def.end_states ?? [])
                .filter((s) => s.kind === wantKind)
                .map((s) => ({ value: s.key, label: s.label })),
            ]}
          />
        )}
        <RowActions
          what={`outcome ${outcome.label}`}
          onUp={() => apply((d) => moveItem(d, ref, outcome.key, -1))}
          onDown={() => apply((d) => moveItem(d, ref, outcome.key, 1))}
          upDisabled={index === 0}
          downDisabled={index === count - 1}
          onRemove={() => void remove(ref, outcome.key, outcome.label)}
        />
      </div>
      {ends && !outcome.end_state && (
        <div className={styles.pickCreate}>
          <AddInline
            label={`New ${wantKind} end state`}
            onAdd={(name) =>
              apply((d) => {
                const added = addEndState(d, name, wantKind);
                return updateItem(added.definition, ref, outcome.key, {
                  end_state: added.key,
                });
              })
            }
          />
        </div>
      )}
      <p className={styles.explain}>{EFFECT_EXPLAIN[outcome.effect]}</p>
      <details className={styles.outcomeMore}>
        <summary>{outcomeExtras(outcome, pathOptions)}</summary>
        <LabelInput
          label="Outcome description"
          value={outcome.description ?? ""}
          onChange={(v) =>
            update(
              ref,
              outcome.key,
              { description: blankToAbsent(v) },
              `od:${outcome.key}`,
            )
          }
        />
        <div className={styles.outcomeOptions}>
          <Check
            label="Needs a rationale"
            checked={outcome.requires_rationale ?? false}
            onChange={(v) =>
              update(ref, outcome.key, { requires_rationale: v })
            }
          />
          <Check
            label="Allows conditions"
            checked={outcome.allows_conditions ?? false}
            onChange={(v) => update(ref, outcome.key, { allows_conditions: v })}
          />
          {pathOptions.length > 0 && !ends && (
            <Select
              label="Sets path"
              style={{ height: 32 }}
              value={outcome.sets_path ?? ""}
              onChange={(e) =>
                update(ref, outcome.key, { sets_path: e.target.value || null })
              }
              options={[{ value: "", label: "No path" }, ...pathOptions]}
            />
          )}
          <KeyNote value={outcome.key} />
        </div>
      </details>
    </li>
  );
}

/** The one form behind every checkpoint, in five parts that fold away. */
export function CheckpointForm({
  phase,
  cp,
}: {
  phase: MethodPhase;
  cp: MethodCheckpoint;
}) {
  const { def, apply, update, unbound } = useEditor();
  const ref = REFS.checkpoints(phase.key);
  const form = cp.form ?? {};
  const outcomes = cp.outcomes ?? [];
  const position =
    typeof cp.position === "object"
      ? `step:${cp.position.after_step}`
      : "phase_end";
  const deliverables = (def.phases ?? []).flatMap((p) =>
    (p.steps ?? []).flatMap((s) =>
      (s.deliverables ?? []).map((d) => ({
        value: d.key,
        label: `${d.label} (${s.label})`,
      })),
    ),
  );
  const criteriaRef = REFS.criteria(phase.key, cp.key);
  const cpPath = `phases.${def.phases.indexOf(phase)}.checkpoints.${(phase.checkpoints ?? []).indexOf(cp)}`;

  function setForm(patch: Record<string, unknown>) {
    update(ref, cp.key, { form: { ...form, ...patch } });
  }

  function changeRule(rule: CheckpointRule) {
    update(ref, cp.key, {
      rule,
      wait_days: rule === "objection_window" ? (cp.wait_days ?? 5) : undefined,
    });
  }

  const deciders = (cp.authorities ?? []).map((k) => authorityLabel(def, k));
  const ruleSummary = [
    RULE_NAMES[cp.rule],
    cp.rule === "objection_window" && cp.wait_days != null
      ? `${cp.wait_days} working days`
      : null,
    deciders.length > 0 ? deciders.join(", ") : "no authority",
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
  const formSummary = [
    count((form.questionnaires ?? []).length, "self-assessment"),
    count((form.fields ?? []).length, "field"),
    count((form.deliverables ?? []).length, "deliverable"),
    count((form.criteria ?? []).length, "criterion", "criteria"),
  ].join(", ");
  const after =
    typeof cp.position === "object"
      ? (phase.steps ?? []).find(
          (st) => st.key === (cp.position as { after_step: string }).after_step,
        )?.label
      : null;
  const placeSummary = [
    after ? `After step ${after}` : "At the end of the phase",
    cp.required === false ? "may be skipped" : "required",
    (cp.tracks ?? []).length > 0 ? count(cp.tracks!.length, "track") : null,
    (cp.paths ?? []).length > 0 ? count(cp.paths!.length, "path") : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
  const textSummary =
    [
      cp.description ? "description" : null,
      cp.help ? "help" : null,
      cp.editor_note ? "note for editors" : null,
    ]
      .filter((part): part is string => part !== null)
      .join(", ") || "Nothing written yet";

  return (
    <div className={styles.cpForm}>
      <div className={styles.formGrid}>
        <LabelInput
          label="Checkpoint label"
          value={cp.label}
          onChange={(v) =>
            apply((d) => renameItem(d, ref, cp.key, v), `cp:${cp.key}`)
          }
        />
        <KeyNote value={cp.key} />
      </div>

      <Fold
        id="cp-rule"
        title="1. The rule and who decides"
        summary={ruleSummary}
        defaultOpen
        paths={[
          `${cpPath}.rule`,
          `${cpPath}.wait_days`,
          `${cpPath}.authorities`,
        ]}
      >
        <Select
          label="Rule"
          style={{ height: 32 }}
          value={cp.rule}
          onChange={(e) => changeRule(e.target.value as CheckpointRule)}
          options={(Object.keys(RULE_NAMES) as CheckpointRule[]).map((k) => ({
            value: k,
            label: RULE_NAMES[k],
          }))}
        />
        <Hint>{RULE_EXPLAIN[cp.rule]}</Hint>
        {cp.rule === "objection_window" ? (
          <LabelInput
            label="Waiting days (working days)"
            type="number"
            value={cp.wait_days == null ? "" : String(cp.wait_days)}
            onChange={(v) =>
              update(
                ref,
                cp.key,
                { wait_days: v === "" ? null : Number(v) },
                `wait:${cp.key}`,
              )
            }
          />
        ) : null}
        <MultiPick
          legend="Authorities (when several review, all must pass)"
          options={(def.authorities ?? []).map((a) => ({
            value: a.key,
            label: unbound.has(a.key) ? `${a.label} (no team bound)` : a.label,
          }))}
          selected={cp.authorities ?? []}
          empty="No authorities yet."
          createLabel="New authority"
          onCreate={(name) =>
            apply((d) => {
              const added = addAuthority(d, name);
              return updateItem(added.definition, ref, cp.key, {
                authorities: [...(cp.authorities ?? []), added.key],
              });
            })
          }
          onChange={(next) => update(ref, cp.key, { authorities: next })}
        />
      </Fold>

      <Fold
        id="cp-outcomes"
        title="2. The outcomes"
        summary={outcomeSummary(def, cp)}
        defaultOpen
        paths={[`${cpPath}.outcomes`]}
      >
        {outcomes.length === 0 ? (
          <EmptyHint>
            No outcomes yet. A checkpoint needs at least one, such as a way
            forward.
          </EmptyHint>
        ) : (
          <ul className={styles.outcomeList}>
            {outcomes.map((o, i) => (
              <OutcomeRow
                key={o.key}
                phase={phase}
                cp={cp}
                outcome={o}
                index={i}
                count={outcomes.length}
              />
            ))}
          </ul>
        )}
        <AddInline
          label="Add outcome"
          nameLabel="Outcome"
          defaultName=""
          onAdd={(name) =>
            apply(
              (d) =>
                addItem(d, REFS.outcomes(phase.key, cp.key), name, {
                  effect: "advance",
                }).definition,
            )
          }
        />
      </Fold>

      <Fold
        id="cp-form"
        title="3. What is filled in"
        summary={formSummary}
        paths={[`${cpPath}.form`]}
      >
        <MultiPick
          legend="Self-assessments"
          options={(def.questionnaires ?? []).map((q) => ({
            value: q.key,
            label: q.label,
          }))}
          selected={form.questionnaires ?? []}
          empty="No self-assessments yet."
          createLabel="New self-assessment"
          onCreate={(name) =>
            apply((d) => {
              const added = addQuestionnaire(d, name);
              return updateItem(added.definition, ref, cp.key, {
                form: {
                  ...form,
                  questionnaires: [...(form.questionnaires ?? []), added.key],
                },
              });
            })
          }
          onChange={(next) => setForm({ questionnaires: next })}
        />
        <MultiPick
          legend="Fields"
          options={(def.fields ?? []).map((f) => ({
            value: f.key,
            label: f.label,
          }))}
          selected={form.fields ?? []}
          empty="No fields yet."
          createLabel="New field"
          onCreate={(name) =>
            apply((d) => {
              const added = addField(d, name);
              return updateItem(added.definition, ref, cp.key, {
                form: { ...form, fields: [...(form.fields ?? []), added.key] },
              });
            })
          }
          onChange={(next) => setForm({ fields: next })}
        />
        <MultiPick
          legend="Deliverables"
          options={deliverables}
          selected={form.deliverables ?? []}
          empty="No deliverables yet. Add them to a step."
          onChange={(next) => setForm({ deliverables: next })}
        />
        <div>
          <span className={styles.subLabel}>Criteria the team ticks</span>
          {(form.criteria ?? []).length === 0 && (
            <EmptyHint>No criteria.</EmptyHint>
          )}
          {(form.criteria ?? []).map((c, i, all) => (
            <div key={c.key} className={styles.inlineRow}>
              <LabelInput
                label={`Criterion ${i + 1}`}
                value={c.label}
                onChange={(v) =>
                  apply(
                    (d) => renameItem(d, criteriaRef, c.key, v),
                    `crit:${c.key}`,
                  )
                }
              />
              <LabelInput
                label="Criterion description"
                value={c.description ?? ""}
                onChange={(v) =>
                  apply(
                    (d) =>
                      updateItem(d, criteriaRef, c.key, {
                        description: blankToAbsent(v),
                      }),
                    `critd:${c.key}`,
                  )
                }
              />
              <RowActions
                what={`criterion ${c.label}`}
                onUp={() => apply((d) => moveItem(d, criteriaRef, c.key, -1))}
                onDown={() => apply((d) => moveItem(d, criteriaRef, c.key, 1))}
                upDisabled={i === 0}
                downDisabled={i === all.length - 1}
                onRemove={() =>
                  apply((d) => {
                    const next = (form.criteria ?? []).filter(
                      (x) => x.key !== c.key,
                    );
                    return updateItem(d, ref, cp.key, {
                      form: { ...form, criteria: next },
                    });
                  })
                }
              />
            </div>
          ))}
          <AddInline
            label="Add criterion"
            nameLabel="Criterion"
            onAdd={(name) =>
              apply((d) => addItem(d, criteriaRef, name).definition)
            }
          />
        </div>
      </Fold>

      <Fold
        id="cp-place"
        title="4. Where it sits"
        summary={placeSummary}
        paths={[
          `${cpPath}.position`,
          `${cpPath}.required`,
          `${cpPath}.tracks`,
          `${cpPath}.paths`,
        ]}
      >
        <Select
          label="Position"
          style={{ height: 32 }}
          value={position}
          onChange={(e) =>
            update(ref, cp.key, {
              position:
                e.target.value === "phase_end"
                  ? "phase_end"
                  : { after_step: e.target.value.slice(5) },
            })
          }
          options={[
            { value: "phase_end", label: "At the end of the phase" },
            ...(phase.steps ?? []).map((s) => ({
              value: `step:${s.key}`,
              label: `After step: ${s.label}`,
            })),
          ]}
        />
        <Hint>
          Only a checkpoint at the end of the phase moves the project to another
          phase.
        </Hint>
        <Check
          label="Required (a project may not skip it)"
          checked={cp.required !== false}
          onChange={(v) => update(ref, cp.key, { required: v })}
        />
        <FilterFields list={ref} itemKey={cp.key} element={cp} />
      </Fold>

      <Fold
        id="cp-text"
        title="5. Short line and explanation"
        summary={textSummary}
        paths={[`${cpPath}.description`, `${cpPath}.help`]}
      >
        <ShortLine
          label={SHORT_LINE_LABEL}
          value={cp.description ?? ""}
          target={TEXT_TARGETS.checkpoint}
          path={cpPath}
          help={cp.help}
          onChange={(description) =>
            update(ref, cp.key, { description }, `cpd:${cp.key}`)
          }
          onMove={(description, help) =>
            update(ref, cp.key, { description, help }, `mv:${cp.key}`)
          }
        />
        <HelpField
          itemKey={cp.key}
          path={cpPath}
          value={cp.help}
          onChange={(help) => update(ref, cp.key, { help }, `help:${cp.key}`)}
        />
        <EditorNote
          value={cp.editor_note}
          onChange={(editor_note) =>
            update(ref, cp.key, { editor_note }, `note:${cp.key}`)
          }
        />
      </Fold>
    </div>
  );
}
