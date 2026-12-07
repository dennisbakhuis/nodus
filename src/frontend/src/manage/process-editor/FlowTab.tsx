import { Suspense, lazy, useDeferredValue, useState } from "react";
import type {
  MethodCheckpoint,
  MethodPhase,
  MethodStep,
} from "../../funnel/methodTypes";
import { MethodViewer } from "../../funnel/MethodViewer";
import { LoadingState } from "../../shared/LoadingState";
import { Button } from "../../shared/Button";
import { Chip } from "../../shared/Chip";
import { Select } from "../../shared/Select";
import { CheckpointForm } from "./CheckpointForm";
import { useEditor } from "./context";
import {
  RULE_NAMES,
  assessmentLine,
  authorityLabel,
  checkpointNumbers,
  outcomeSummary,
} from "./describe";
import { PhaseForm, StepForm } from "./FlowForms";
import { blankToAbsent } from "./HelpInputs";
import { openId } from "./issues";
import {
  REFS,
  addItem,
  addPhase,
  addStep,
  moveCheckpointPlace,
  moveItem,
  moveItemTo,
  phaseSequence,
  renameItem,
} from "./operations";
import { Palette, type PaletteItem } from "./Palette";
import {
  PRESET_LABELS,
  addCheckpointPreset,
  type CheckpointPreset,
} from "./templates";
import {
  Card,
  DragHandle,
  EmptyHint,
  Hint,
  KeyNote,
  LabelInput,
  RowActions,
  Section,
  useDragReorder,
} from "./ui";
import styles from "./ProcessEditor.module.css";

function StepCard({
  phase,
  phaseIndex,
  step,
  index,
  count,
}: {
  phase: MethodPhase;
  phaseIndex: number;
  step: MethodStep;
  index: number;
  count: number;
}) {
  const { apply, remove } = useEditor();
  const ref = REFS.steps(phase.key);
  const drag = useDragReorder({
    list: `steps:${phase.key}`,
    itemKey: step.key,
    index,
    onMoveTo: (key, to) => apply((d) => moveItemTo(d, ref, key, to)),
  });
  const parts = [
    (step.deliverables ?? []).length > 0 &&
      `${step.deliverables?.length} deliverable${step.deliverables?.length === 1 ? "" : "s"}`,
    (step.fields ?? []).length > 0 &&
      `${step.fields?.length} field${step.fields?.length === 1 ? "" : "s"}`,
    step.tracks && step.tracks.length > 0 && "track filter",
    step.paths && step.paths.length > 0 && "path filter",
  ].filter(Boolean);

  return (
    <Card
      id={openId.step(step.key)}
      path={`phases.${phaseIndex}.steps.${index}`}
      level="step"
      dragRef={drag.ref}
      dragTarget={drag.target}
      lead={<DragHandle props={drag.handle} what={`step ${step.label}`} />}
      title={<>Step: {step.label}</>}
      summary={parts.length > 0 ? parts.join(", ") : undefined}
      actions={
        <RowActions
          what={`step ${step.label}`}
          onUp={() => apply((d) => moveItem(d, ref, step.key, -1))}
          onDown={() => apply((d) => moveItem(d, ref, step.key, 1))}
          upDisabled={index === 0}
          downDisabled={index === count - 1}
          onRemove={() => void remove(ref, step.key, step.label)}
        />
      }
    >
      <StepForm phase={phase} step={step} />
    </Card>
  );
}

function CheckpointCard({
  phase,
  phaseIndex,
  cp,
  number,
}: {
  phase: MethodPhase;
  phaseIndex: number;
  cp: MethodCheckpoint;
  number: number;
}) {
  const { def, apply, remove, unbound } = useEditor();
  const index = (phase.checkpoints ?? []).indexOf(cp);
  const ref = REFS.checkpoints(phase.key);
  const assessment = assessmentLine(def, cp);
  const authorities = cp.authorities ?? [];
  const unboundHere = authorities.filter((a) => unbound.has(a));
  const position = cp.position ?? "phase_end";
  const places = [...(phase.steps ?? []).map((s) => s.key), "phase_end"];
  const place =
    typeof position === "object"
      ? places.indexOf(position.after_step)
      : places.length - 1;

  return (
    <Card
      id={openId.checkpoint(cp.key)}
      path={`phases.${phaseIndex}.checkpoints.${index}`}
      level="checkpoint"
      title={
        <>
          <span className={styles.number}>C{number}</span> {cp.label}
        </>
      }
      badges={
        <>
          <Chip>{RULE_NAMES[cp.rule]}</Chip>
          {authorities.length > 0 && (
            <Chip>
              Decided by{" "}
              {authorities.map((a) => authorityLabel(def, a)).join(", ")}
            </Chip>
          )}
          {unboundHere.length > 0 && (
            <span className={styles.unbound}>no team bound</span>
          )}
        </>
      }
      summary={
        <>
          <span>
            {typeof position === "object"
              ? "After a step. "
              : "At the phase end. "}
            Outcomes: {outcomeSummary(def, cp)}
          </span>
          {assessment && <span className={styles.block}>{assessment}</span>}
        </>
      }
      actions={
        <RowActions
          what={`checkpoint ${cp.label}`}
          onUp={() =>
            apply((d) => moveCheckpointPlace(d, phase.key, cp.key, -1))
          }
          onDown={() =>
            apply((d) => moveCheckpointPlace(d, phase.key, cp.key, 1))
          }
          upDisabled={place <= 0}
          downDisabled={place < 0 || place >= places.length - 1}
          onRemove={() => void remove(ref, cp.key, cp.label)}
        />
      }
    >
      <CheckpointForm phase={phase} cp={cp} />
    </Card>
  );
}

function phasePalette(): PaletteItem[] {
  const presets = Object.keys(PRESET_LABELS) as CheckpointPreset[];
  return [
    {
      id: "step",
      label: "Step",
      hint: "Something the team does in this phase.",
      defaultName: "",
    },
    ...presets.map((p) => ({
      id: p,
      label: PRESET_LABELS[p].label,
      hint: PRESET_LABELS[p].hint,
      defaultName: PRESET_LABELS[p].name,
    })),
  ];
}

function PhaseCard({
  phase,
  index,
  count,
  numbers,
}: {
  phase: MethodPhase;
  index: number;
  count: number;
  numbers: Map<string, number>;
}) {
  const { def, apply, remove, openAfterAdd } = useEditor();
  const ref = REFS.phases;
  const drag = useDragReorder({
    list: "phases",
    itemKey: phase.key,
    index,
    onMoveTo: (key, to) => apply((d) => moveItemTo(d, ref, key, to)),
  });
  const steps = phase.steps ?? [];
  const cps = phase.checkpoints ?? [];

  return (
    <Card
      id={openId.phase(phase.key)}
      path={`phases.${index}`}
      level="phase"
      dragRef={drag.ref}
      dragTarget={drag.target}
      lead={<DragHandle props={drag.handle} what={`phase ${phase.label}`} />}
      title={
        <>
          <span className={styles.number}>{index + 1}</span> {phase.label}
        </>
      }
      badges={phase.group ? <Chip>{phase.group}</Chip> : undefined}
      summary={`${steps.length} step${steps.length === 1 ? "" : "s"}, ${cps.length} checkpoint${cps.length === 1 ? "" : "s"}${phase.description ? `. ${phase.description}` : ""}`}
      actions={
        <RowActions
          what={`phase ${phase.label}`}
          onUp={() => apply((d) => moveItem(d, ref, phase.key, -1))}
          onDown={() => apply((d) => moveItem(d, ref, phase.key, 1))}
          upDisabled={index === 0}
          downDisabled={index === count - 1}
          onRemove={() => void remove(ref, phase.key, phase.label)}
        />
      }
    >
      <PhaseForm phase={phase} />
      {steps.length + cps.length === 0 && (
        <EmptyHint>
          This phase is empty. Add a step first, then a checkpoint where someone
          decides.
        </EmptyHint>
      )}
      <div className={styles.sequence}>
        {phaseSequence(phase).map((item) => {
          if (item.kind === "step") {
            const si = steps.findIndex((s) => s.key === item.key);
            const step = steps[si];
            return step ? (
              <StepCard
                key={`s-${item.key}`}
                phase={phase}
                phaseIndex={index}
                step={step}
                index={si}
                count={steps.length}
              />
            ) : null;
          }
          const cp = cps.find((c) => c.key === item.key);
          return cp ? (
            <CheckpointCard
              key={`c-${item.key}`}
              phase={phase}
              phaseIndex={index}
              cp={cp}
              number={numbers.get(cp.key) ?? 0}
            />
          ) : null;
        })}
      </div>
      <Palette
        title="Add to this phase"
        items={phasePalette()}
        onAdd={(id, name) => {
          const result =
            id === "step"
              ? addStep(def, phase.key, name)
              : addCheckpointPreset(
                  def,
                  phase.key,
                  id as CheckpointPreset,
                  name,
                );
          apply(() => result.definition);
          openAfterAdd(
            id === "step"
              ? openId.step(result.key)
              : openId.checkpoint(result.key),
          );
        }}
      />
    </Card>
  );
}

function EndStates() {
  const { def, apply, update, remove } = useEditor();
  const ref = REFS.endStates;
  const states = def.end_states ?? [];
  return (
    <Section
      title="End states"
      note="Where a project ends up when it is stopped or completed. A stop outcome needs a stopped end state; a complete outcome needs a completed one."
    >
      {states.length === 0 && (
        <EmptyHint>
          No end states yet. Add one stopped and one completed end state.
        </EmptyHint>
      )}
      {states.map((s, i) => (
        <div
          key={s.key}
          className={`${styles.gridRow} ${styles.gridRowKind}`}
          data-path={`end_states.${i}`}
        >
          <LabelInput
            label={`End state ${i + 1}`}
            value={s.label}
            onChange={(v) =>
              apply((d) => renameItem(d, ref, s.key, v), `l:${s.key}`)
            }
          />
          <Select
            label="Kind"
            style={{ height: 32 }}
            value={s.kind}
            onChange={(e) => update(ref, s.key, { kind: e.target.value })}
            options={[
              { value: "stopped", label: "Stopped" },
              { value: "completed", label: "Completed" },
            ]}
          />
          <LabelInput
            label="Description"
            value={s.description ?? ""}
            onChange={(v) =>
              update(
                ref,
                s.key,
                { description: blankToAbsent(v) },
                `d:${s.key}`,
              )
            }
          />
          <RowActions
            what={`end state ${s.label}`}
            onUp={() => apply((d) => moveItem(d, ref, s.key, -1))}
            onDown={() => apply((d) => moveItem(d, ref, s.key, 1))}
            upDisabled={i === 0}
            downDisabled={i === states.length - 1}
            onRemove={() => void remove(ref, s.key, s.label)}
          />
          <KeyNote value={s.key} />
        </div>
      ))}
      <Palette
        title="Add"
        items={[
          {
            id: "stopped",
            label: "Stopped end state",
            hint: "For projects that are stopped",
            defaultName: "Stopped",
          },
          {
            id: "completed",
            label: "Completed end state",
            hint: "For projects that are completed",
            defaultName: "Completed",
          },
        ]}
        onAdd={(id, name) =>
          apply(
            (d) =>
              addItem(d, ref, name, {
                kind: id as "stopped" | "completed",
              }).definition,
          )
        }
      />
    </Section>
  );
}

const CanvasEditor = lazy(() => import("./canvas/CanvasEditor"));

type FlowView = "outline" | "canvas";
const VIEW_STORAGE_KEY = "nodus.processEditor.flowView";

function storedView(): FlowView {
  try {
    return sessionStorage.getItem(VIEW_STORAGE_KEY) === "canvas"
      ? "canvas"
      : "outline";
  } catch {
    return "outline";
  }
}

function OutlineFlow() {
  const { def, apply, openAfterAdd } = useEditor();
  const [showPreview, setShowPreview] = useState(true);
  const deferred = useDeferredValue(def);
  const numbers = checkpointNumbers(def);
  const [expandAll, setExpandAll] = useState(false);
  const { toggle } = useEditor();

  function setAll(open: boolean) {
    setExpandAll(open);
    for (const p of def.phases) toggle(openId.phase(p.key), open);
  }

  return (
    <div>
      <section className={styles.previewBox}>
        <div className={styles.sectionHead}>
          <h3 className={styles.sectionTitle}>Preview</h3>
          <Button
            variant="secondary"
            size="xs"
            aria-expanded={showPreview}
            onClick={() => setShowPreview((v) => !v)}
          >
            {showPreview ? "Hide preview" : "Show preview"}
          </Button>
        </div>
        {showPreview && (
          <div className={styles.preview} aria-label="Flow preview">
            {deferred.phases.length > 0 ? (
              <MethodViewer definition={deferred} compact />
            ) : (
              <EmptyHint>The preview appears when there is a phase.</EmptyHint>
            )}
          </div>
        )}
      </section>

      <Section
        title="Phases"
        actions={
          def.phases.length > 1 ? (
            <Button
              variant="secondary"
              size="xs"
              onClick={() => setAll(!expandAll)}
            >
              {expandAll ? "Collapse all" : "Expand all"}
            </Button>
          ) : undefined
        }
        note={
          <Hint>
            Phases run in this order. Drag the handle or use the arrow buttons
            to reorder. A project starts in the first phase.
          </Hint>
        }
      >
        {def.phases.length === 0 && (
          <EmptyHint>
            This method has no phases. Add the first one to start the flow.
          </EmptyHint>
        )}
        {def.phases.map((phase, i) => (
          <PhaseCard
            key={phase.key}
            phase={phase}
            index={i}
            count={def.phases.length}
            numbers={numbers}
          />
        ))}
        <Palette
          title="Add"
          items={[
            {
              id: "phase",
              label: "Phase",
              hint: "A stage of the funnel",
              defaultName: "",
            },
          ]}
          onAdd={(_id, name) => {
            const result = addPhase(def, name);
            apply(() => result.definition);
            openAfterAdd(openId.phase(result.key));
          }}
        />
      </Section>
      <EndStates />
    </div>
  );
}

export function FlowTab() {
  const [view, setView] = useState<FlowView>(storedView);

  function choose(next: FlowView) {
    setView(next);
    try {
      sessionStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // storage unavailable: the choice only lasts for this visit
    }
  }

  return (
    <div>
      <div
        className={styles.viewSwitch}
        role="group"
        aria-label="Edit the flow as"
      >
        {(["outline", "canvas"] as const).map((v) => (
          <button
            key={v}
            type="button"
            className={view === v ? styles.viewActive : styles.viewButton}
            aria-pressed={view === v}
            onClick={() => choose(v)}
          >
            {v === "outline" ? "Outline" : "Canvas"}
          </button>
        ))}
      </div>
      {view === "canvas" ? (
        <Suspense
          fallback={<LoadingState block>Loading the canvas…</LoadingState>}
        >
          <CanvasEditor />
        </Suspense>
      ) : (
        <OutlineFlow />
      )}
    </div>
  );
}
