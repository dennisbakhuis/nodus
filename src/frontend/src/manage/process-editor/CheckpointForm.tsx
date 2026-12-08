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
import {
  EFFECT_EXPLAIN,
  EFFECT_NAMES,
  RULE_EXPLAIN,
  RULE_NAMES,
} from "./describe";
import {
  REFS,
  addItem,
  moveItem,
  renameItem,
  updateItem,
  type ListRef,
} from "./operations";
import {
  Check,
  EmptyHint,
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
      <p className={styles.explain}>{EFFECT_EXPLAIN[outcome.effect]}</p>
      <div className={styles.outcomeOptions}>
        <Check
          label="Needs a rationale"
          checked={outcome.requires_rationale ?? false}
          onChange={(v) => update(ref, outcome.key, { requires_rationale: v })}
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
    </li>
  );
}

/** The one form behind every checkpoint, in five parts. */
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
      <LabelInput
        label="Description"
        value={cp.description ?? ""}
        onChange={(v) =>
          update(ref, cp.key, { description: v }, `cpd:${cp.key}`)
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

      <fieldset className={styles.part}>
        <legend>1. Where it sits</legend>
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
      </fieldset>

      <fieldset className={styles.part}>
        <legend>2. What is filled in</legend>
        <MultiPick
          legend="Self-assessments"
          options={(def.questionnaires ?? []).map((q) => ({
            value: q.key,
            label: q.label,
          }))}
          selected={form.questionnaires ?? []}
          empty="No self-assessments yet. Add them on the Self-assessments tab."
          onChange={(next) => setForm({ questionnaires: next })}
        />
        <MultiPick
          legend="Fields"
          options={(def.fields ?? []).map((f) => ({
            value: f.key,
            label: f.label,
          }))}
          selected={form.fields ?? []}
          empty="No fields yet. Add them on the Fields tab."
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
      </fieldset>

      <fieldset className={styles.part}>
        <legend>3. The rule</legend>
        <Select
          label="Rule"
          style={{ height: 32 }}
          value={cp.rule}
          onChange={(e) => update(ref, cp.key, { rule: e.target.value })}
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
      </fieldset>

      <fieldset className={styles.part}>
        <legend>4. Who decides</legend>
        <MultiPick
          legend="Authorities (when several review, all must pass)"
          options={(def.authorities ?? []).map((a) => ({
            value: a.key,
            label: unbound.has(a.key) ? `${a.label} (no team bound)` : a.label,
          }))}
          selected={cp.authorities ?? []}
          empty="No authorities yet. Add them on the Authorities tab."
          onChange={(next) => update(ref, cp.key, { authorities: next })}
        />
      </fieldset>

      <fieldset className={styles.part}>
        <legend>5. The outcomes</legend>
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
      </fieldset>
    </div>
  );
}
