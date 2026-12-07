import { Button } from "../../../shared/Button";
import { Select } from "../../../shared/Select";
import { CheckpointForm, OutcomeRow } from "../CheckpointForm";
import { useEditor } from "../context";
import { PhaseForm, StepForm } from "../FlowForms";
import { blankToAbsent } from "../HelpInputs";
import { REFS, renameItem } from "../operations";
import { KeyNote, LabelInput } from "../ui";
import { parseNodeId, removalFor } from "./model";
import canvasStyles from "./Canvas.module.css";
import styles from "../ProcessEditor.module.css";

export type Selection = { type: "node" | "edge"; id: string };

function EndStateForm({ endKey }: { endKey: string }) {
  const { def, apply, update } = useEditor();
  const end = def.end_states?.find((e) => e.key === endKey);
  if (!end) return null;
  const ref = REFS.endStates;
  return (
    <>
      <div className={styles.formGrid}>
        <LabelInput
          label="End state label"
          value={end.label}
          onChange={(v) =>
            apply((d) => renameItem(d, ref, end.key, v), `l:${end.key}`)
          }
        />
        <KeyNote value={end.key} />
      </div>
      <LabelInput
        label="Description"
        value={end.description ?? ""}
        onChange={(v) =>
          update(
            ref,
            end.key,
            { description: blankToAbsent(v) },
            `d:${end.key}`,
          )
        }
      />
      <Select
        label="Kind"
        style={{ height: 32 }}
        value={end.kind}
        onChange={(e) => update(ref, end.key, { kind: e.target.value })}
        options={[
          { value: "stopped", label: "Stopped" },
          { value: "completed", label: "Completed" },
        ]}
      />
    </>
  );
}

function EdgeForm({ id }: { id: string }) {
  const { def } = useEditor();
  const [, cpKey, outcomeKey] = id.split(":");
  for (const phase of def.phases) {
    const cp = phase.checkpoints?.find((c) => c.key === cpKey);
    const index = cp?.outcomes?.findIndex((o) => o.key === outcomeKey) ?? -1;
    const outcome = cp?.outcomes?.[index];
    if (cp && outcome) {
      return (
        <>
          <p className={styles.hint}>
            An outcome of the checkpoint {cp.label}. Its effect and target
            decide where the arrow goes.
          </p>
          <ul className={styles.outcomeList}>
            <OutcomeRow
              phase={phase}
              cp={cp}
              outcome={outcome}
              index={index}
              count={cp.outcomes?.length ?? 1}
            />
          </ul>
        </>
      );
    }
  }
  return null;
}

function describe(
  def: ReturnType<typeof useEditor>["def"],
  selection: Selection,
): { kind: string; title: string } | null {
  if (selection.type === "edge") {
    const removal = removalFor(def, selection);
    return removal ? { kind: "Outcome", title: removal.name } : null;
  }
  const parsed = parseNodeId(selection.id);
  const removal = removalFor(def, selection);
  if (!parsed || !removal) return null;
  const kinds = {
    phase: "Phase",
    step: "Step",
    checkpoint: "Checkpoint",
    end: "End state",
  };
  return { kind: kinds[parsed.kind], title: removal.name };
}

/** The form for the selected canvas element, the same forms as the outline. */
export function Inspector({
  selection,
  onRemoved,
  onClose,
}: {
  selection: Selection | null;
  onRemoved: () => void;
  onClose: () => void;
}) {
  const { def, remove } = useEditor();
  const info = selection ? describe(def, selection) : null;

  if (!selection || !info) {
    return (
      <div className={canvasStyles.inspectorEmpty}>
        <p>
          <strong>Nothing selected.</strong>
        </p>
        <p>
          Select a phase, step, checkpoint, end state or arrow to edit it here.
          Drag blocks from the palette onto the canvas to add them, drag a step
          to reorder or move it, and drag from a checkpoint&apos;s dot onto a
          phase or end state to connect it.
        </p>
      </div>
    );
  }

  const removal = removalFor(def, selection);
  const parsed = selection.type === "node" ? parseNodeId(selection.id) : null;
  const phase =
    parsed?.kind === "step" || parsed?.kind === "checkpoint"
      ? def.phases.find((p) =>
          parsed.kind === "step"
            ? p.steps?.some((s) => s.key === parsed.key)
            : p.checkpoints?.some((c) => c.key === parsed.key),
        )
      : undefined;

  return (
    <div className={canvasStyles.inspectorBody}>
      <h3 className={canvasStyles.inspectorTitle}>
        <span className={canvasStyles.inspectorKind}>{info.kind}</span>
        {info.title}
        <Button
          variant="secondary"
          size="xs"
          style={{ marginLeft: "auto" }}
          onClick={onClose}
        >
          Close
        </Button>
      </h3>
      {parsed?.kind === "phase" &&
        def.phases
          .filter((p) => p.key === parsed.key)
          .map((p) => <PhaseForm key={p.key} phase={p} />)}
      {parsed?.kind === "step" &&
        phase?.steps
          ?.filter((s) => s.key === parsed.key)
          .map((s) => <StepForm key={s.key} phase={phase} step={s} />)}
      {parsed?.kind === "checkpoint" &&
        phase?.checkpoints
          ?.filter((c) => c.key === parsed.key)
          .map((c) => <CheckpointForm key={c.key} phase={phase} cp={c} />)}
      {parsed?.kind === "end" && <EndStateForm endKey={parsed.key} />}
      {selection.type === "edge" && <EdgeForm id={selection.id} />}
      {removal && (
        <div className={canvasStyles.inspectorActions}>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              void remove(removal.ref, removal.key, removal.name).then((ok) => {
                if (ok) onRemoved();
              })
            }
          >
            Remove {info.kind.toLowerCase()}
          </Button>
        </div>
      )}
    </div>
  );
}
