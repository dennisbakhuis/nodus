import { useMemo, useState } from "react";
import type {
  MethodCheckpoint,
  MethodDefinition,
  MethodStep,
} from "../../funnel/methodTypes";
import { Chip } from "../../shared/Chip";
import { Select } from "../../shared/Select";
import { authorityLabel, RULE_NAMES } from "./describe";
import { phaseItems, startRun } from "./dryRun";
import { alwaysVisibleWords } from "./textLimits";
import styles from "./PhasePreview.module.css";

function fieldLabel(def: MethodDefinition, key: string): string {
  return def.fields?.find((f) => f.key === key)?.label ?? key;
}

function PreviewStep({
  def,
  step,
  index,
}: {
  def: MethodDefinition;
  step: MethodStep;
  index: number;
}) {
  const fields = step.fields ?? [];
  const deliverables = step.deliverables ?? [];
  return (
    <li className={styles.step} aria-label={`Step ${step.label}`}>
      <div className={styles.title}>
        <span className={styles.marker}>{index}</span>
        <strong>{step.label}</strong>
      </div>
      {step.description && <p className={styles.line}>{step.description}</p>}
      {fields.length > 0 && (
        <ul className={styles.slots} aria-label="Fields">
          {fields.map((key) => (
            <li key={key}>{fieldLabel(def, key)}</li>
          ))}
        </ul>
      )}
      {deliverables.length > 0 && (
        <ul className={styles.slots} aria-label="Documents">
          {deliverables.map((d) => (
            <li key={d.key}>{d.label}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

function deciders(def: MethodDefinition, cp: MethodCheckpoint): string {
  const names = (cp.authorities ?? []).map((k) => authorityLabel(def, k));
  return names.length > 0 ? names.join(", ") : RULE_NAMES[cp.rule];
}

function PreviewCheckpoint({
  def,
  checkpoint,
}: {
  def: MethodDefinition;
  checkpoint: MethodCheckpoint;
}) {
  const optional = checkpoint.required === false;
  return (
    <li
      className={styles.checkpoint}
      aria-label={`Checkpoint ${checkpoint.label}`}
    >
      <div className={styles.title}>
        <span className={styles.marker}>◆</span>
        <strong>{checkpoint.label}</strong>
        {optional && <Chip>Optional</Chip>}
      </div>
      {checkpoint.description && (
        <p className={styles.line}>{checkpoint.description}</p>
      )}
      <p className={styles.line}>Decided by {deciders(def, checkpoint)}</p>
    </li>
  );
}

/**
 * Read-only preview of the path a project meets in one phase of the draft.
 *
 * Steps and checkpoints are listed in project order with the short lines,
 * fields and document slots they carry, plus the always-visible word count
 * of the phase.
 */
export function PhasePreview({ def }: { def: MethodDefinition }) {
  const tracks = def.tracks ?? [];
  const [phaseKey, setPhaseKey] = useState(def.phases[0]?.key ?? "");
  const [track, setTrack] = useState(tracks[0]?.key ?? "");
  const phase = def.phases.find((p) => p.key === phaseKey) ?? def.phases[0];
  const items = useMemo(() => {
    if (!phase) return [];
    const state = { ...startRun(def, track || null), phaseKey: phase.key };
    return phaseItems(def, state).filter((i) => i.applies);
  }, [def, phase, track]);
  const words =
    alwaysVisibleWords(def).phases.find((p) => p.key === phase?.key)?.words ??
    0;
  let stepNumber = 0;

  if (!phase) return <p>Add a phase to see the preview.</p>;
  return (
    <div className={styles.preview}>
      <div className={styles.controls}>
        <Select
          label="Phase"
          value={phase.key}
          onChange={(e) => setPhaseKey(e.target.value)}
          options={def.phases.map((p) => ({ value: p.key, label: p.label }))}
        />
        {tracks.length > 0 && (
          <Select
            label="Track"
            value={track}
            onChange={(e) => setTrack(e.target.value)}
            options={tracks.map((t) => ({ value: t.key, label: t.label }))}
          />
        )}
        <span className={styles.words}>
          {words} always-visible {words === 1 ? "word" : "words"}
        </span>
      </div>
      {phase.description && <p className={styles.line}>{phase.description}</p>}
      {items.length === 0 ? (
        <p className={styles.line}>Nothing in this phase for this track.</p>
      ) : (
        <ol className={styles.path} aria-label="Project path">
          {items.map((item) =>
            item.kind === "step" ? (
              <PreviewStep
                key={`s-${item.step.key}`}
                def={def}
                step={item.step}
                index={++stepNumber}
              />
            ) : (
              <PreviewCheckpoint
                key={`c-${item.checkpoint.key}`}
                def={def}
                checkpoint={item.checkpoint}
              />
            ),
          )}
        </ol>
      )}
    </div>
  );
}
