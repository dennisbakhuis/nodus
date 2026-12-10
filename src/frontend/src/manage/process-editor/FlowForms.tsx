import type { MethodPhase, MethodStep } from "../../funnel/methodTypes";
import { Select } from "../../shared/Select";
import { AddInline } from "./AddInline";
import { FilterFields } from "./CheckpointForm";
import { useEditor } from "./context";
import { EditorNote, HelpField, blankToAbsent } from "./HelpInputs";
import {
  REFS,
  addField,
  addItem,
  moveItem,
  renameItem,
  updateItem,
} from "./operations";
import { SHORT_LINE_LABEL, ShortLine } from "./ShortLine";
import { TEXT_TARGETS } from "./textLimits";
import {
  EmptyHint,
  KeyNote,
  LabelInput,
  Mark,
  MultiPick,
  RowActions,
} from "./ui";
import styles from "./ProcessEditor.module.css";

/** The fields of one step: label, description, deliverables, fields, filters. */
export function StepForm({
  phase,
  step,
}: {
  phase: MethodPhase;
  step: MethodStep;
}) {
  const { def, apply, update, remove } = useEditor();
  const ref = REFS.steps(phase.key);
  const delRef = REFS.deliverables(phase.key, step.key);
  const stepPath = `phases.${def.phases.indexOf(phase)}.steps.${(phase.steps ?? []).indexOf(step)}`;
  return (
    <>
      <div className={styles.formGrid}>
        <LabelInput
          label="Step label"
          value={step.label}
          onChange={(v) =>
            apply((d) => renameItem(d, ref, step.key, v), `l:${step.key}`)
          }
        />
        <KeyNote value={step.key} />
      </div>
      <ShortLine
        label={SHORT_LINE_LABEL}
        value={step.description ?? ""}
        target={TEXT_TARGETS.step}
        path={stepPath}
        multiline
        help={step.help}
        onChange={(description) =>
          update(ref, step.key, { description }, `d:${step.key}`)
        }
        onMove={(description, help) =>
          update(ref, step.key, { description, help }, `mv:${step.key}`)
        }
      />
      <HelpField
        itemKey={step.key}
        path={stepPath}
        value={step.help}
        onChange={(help) => update(ref, step.key, { help }, `help:${step.key}`)}
      />
      <EditorNote
        value={step.editor_note}
        onChange={(editor_note) =>
          update(ref, step.key, { editor_note }, `note:${step.key}`)
        }
      />
      <div>
        <span className={styles.subLabel}>Deliverable slots</span>
        {(step.deliverables ?? []).length === 0 && (
          <EmptyHint>
            No deliverables. A step may ask for a link or a text.
          </EmptyHint>
        )}
        {(step.deliverables ?? []).map((dl, i, all) => (
          <div
            key={dl.key}
            className={styles.inlineRow}
            data-path={`${stepPath}.deliverables.${i}`}
          >
            <LabelInput
              label={`Deliverable ${i + 1}`}
              value={dl.label}
              onChange={(v) =>
                apply((d) => renameItem(d, delRef, dl.key, v), `dl:${dl.key}`)
              }
            />
            <LabelInput
              label="Deliverable description"
              value={dl.description ?? ""}
              onChange={(v) =>
                update(
                  delRef,
                  dl.key,
                  { description: blankToAbsent(v) },
                  `dd:${dl.key}`,
                )
              }
            />
            <div data-path={`${stepPath}.deliverables.${i}.template_url`}>
              <LabelInput
                label="Template link (optional)"
                value={dl.template_url ?? ""}
                placeholder="https://"
                onChange={(v) =>
                  update(
                    delRef,
                    dl.key,
                    { template_url: blankToAbsent(v.trim()) },
                    `dt:${dl.key}`,
                  )
                }
              />
              <Mark path={`${stepPath}.deliverables.${i}.template_url`} />
            </div>
            <Select
              label="Kind"
              style={{ height: 32 }}
              value={dl.kind ?? "link"}
              onChange={(e) => update(delRef, dl.key, { kind: e.target.value })}
              options={[
                { value: "link", label: "Link" },
                { value: "text", label: "Text" },
              ]}
            />
            <RowActions
              what={`deliverable ${dl.label}`}
              onUp={() => apply((d) => moveItem(d, delRef, dl.key, -1))}
              onDown={() => apply((d) => moveItem(d, delRef, dl.key, 1))}
              upDisabled={i === 0}
              downDisabled={i === all.length - 1}
              onRemove={() => void remove(delRef, dl.key, dl.label)}
            />
          </div>
        ))}
        <AddInline
          label="Add deliverable"
          nameLabel="Deliverable"
          onAdd={(name) => apply((d) => addItem(d, delRef, name).definition)}
        />
      </div>
      <MultiPick
        legend="Fields asked in this step"
        options={(def.fields ?? []).map((f) => ({
          value: f.key,
          label: f.label,
        }))}
        selected={step.fields ?? []}
        empty="No fields yet."
        createLabel="New field"
        onCreate={(name) =>
          apply((d) => {
            const added = addField(d, name);
            return updateItem(added.definition, ref, step.key, {
              fields: [...(step.fields ?? []), added.key],
            });
          })
        }
        onChange={(next) => update(ref, step.key, { fields: next })}
      />
      <FilterFields list={ref} itemKey={step.key} element={step} />
    </>
  );
}

/** The fields of one phase: label, group, description. */
export function PhaseForm({ phase }: { phase: MethodPhase }) {
  const { def, apply, update } = useEditor();
  const ref = REFS.phases;
  const groups = [
    ...new Set(def.phases.map((p) => p.group).filter((g): g is string => !!g)),
  ];
  const listId = `groups-${phase.key}`;
  const phasePath = `phases.${def.phases.indexOf(phase)}`;
  return (
    <>
      <div className={styles.formGrid}>
        <LabelInput
          label="Phase label"
          value={phase.label}
          onChange={(v) =>
            apply((d) => renameItem(d, ref, phase.key, v), `l:${phase.key}`)
          }
        />
        <LabelInput
          label="Group (shown over consecutive phases)"
          value={phase.group ?? ""}
          list={listId}
          onChange={(v) =>
            update(
              ref,
              phase.key,
              { group: v === "" ? null : v },
              `g:${phase.key}`,
            )
          }
        />
        <datalist id={listId}>
          {groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
        <KeyNote value={phase.key} />
      </div>
      <ShortLine
        label={SHORT_LINE_LABEL}
        value={phase.description ?? ""}
        target={TEXT_TARGETS.phase}
        path={phasePath}
        multiline
        help={phase.help}
        onChange={(description) =>
          update(ref, phase.key, { description }, `d:${phase.key}`)
        }
        onMove={(description, help) =>
          update(ref, phase.key, { description, help }, `mv:${phase.key}`)
        }
      />
      <HelpField
        itemKey={phase.key}
        path={phasePath}
        value={phase.help}
        onChange={(help) =>
          update(ref, phase.key, { help }, `help:${phase.key}`)
        }
      />
      <EditorNote
        value={phase.editor_note}
        onChange={(editor_note) =>
          update(ref, phase.key, { editor_note }, `note:${phase.key}`)
        }
      />
    </>
  );
}
