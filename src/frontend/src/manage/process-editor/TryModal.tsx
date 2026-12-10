import { useMemo, useState } from "react";
import type { MethodDefinition } from "../../funnel/methodTypes";
import { Button } from "../../shared/Button";
import { Chip } from "../../shared/Chip";
import { Modal } from "../../shared/Modal";
import { Select } from "../../shared/Select";
import { StatusBanner } from "../../shared/StatusBanner";
import {
  activePhaseEnd,
  advanceWithoutCheckpoint,
  applyOutcome,
  currentPhase,
  isFinished,
  passingOutcome,
  phaseItems,
  startRun,
  type RunState,
} from "./dryRun";
import { EFFECT_NAMES, RULE_NAMES } from "./describe";
import { PhasePreview } from "./PhasePreview";
import styles from "./ProcessEditor.module.css";
import previewStyles from "./PhasePreview.module.css";

type Props = { open: boolean; onClose: () => void; def: MethodDefinition };

function endText(def: MethodDefinition, run: RunState): string {
  const end = def.end_states?.find((e) => e.key === run.endState)?.label;
  switch (run.status) {
    case "stopped":
      return `The project is stopped${end ? ` (${end})` : ""}.`;
    case "completed":
      return `The project is completed${end ? ` (${end})` : ""}.`;
    case "hold":
      return "The project is on hold.";
    case "no-next":
      return "The project has reached the end of the flow: there is no next phase.";
    default:
      return "";
  }
}

/** A dry run of the draft as a pretend project lead. Nothing is saved. */
export function TryModal({ open, onClose, def }: Props) {
  const tracks = def.tracks ?? [];
  const [track, setTrack] = useState("");
  const [run, setRun] = useState<RunState | null>(null);
  const [tab, setTab] = useState<"dry-run" | "preview">("dry-run");

  const started = run ?? null;
  const items = useMemo(
    () => (started ? phaseItems(def, started) : []),
    [def, started],
  );
  const phase = started ? currentPhase(def, started) : undefined;
  const phaseEnd = started ? activePhaseEnd(def, started) : undefined;
  const pathNames = started
    ? Object.entries(started.paths).map(([g, p]) => {
        const group = def.path_groups?.find((x) => x.key === g);
        return `${group?.label ?? g}: ${group?.paths.find((x) => x.key === p)?.label ?? p}`;
      })
    : [];

  function close() {
    setRun(null);
    setTrack("");
    setTab("dry-run");
    onClose();
  }

  return (
    <Modal open={open} onClose={close} title="Try as project lead" size="full">
      <div className={styles.tryBody}>
        <div
          role="tablist"
          aria-label="Try the draft"
          className={previewStyles.tryTabs}
        >
          {(
            [
              ["dry-run", "Dry run"],
              ["preview", "Preview"],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              role="tab"
              size="sm"
              variant={tab === key ? "primary" : "secondary"}
              aria-selected={tab === key}
              onClick={() => setTab(key)}
            >
              {label}
            </Button>
          ))}
        </div>
        {tab === "preview" ? (
          <PhasePreview def={def} />
        ) : (
          <>
            <StatusBanner
              variant="info"
              message="This is a dry run of your draft. Nothing is saved and no project is created."
            />
            {def.phases.length === 0 ? (
              <p className={styles.empty}>
                Add a phase before you try the flow.
              </p>
            ) : !started ? (
              <div className={styles.tryStart}>
                {tracks.length > 0 && (
                  <Select
                    label="Track of the pretend project"
                    value={track}
                    onChange={(e) => setTrack(e.target.value)}
                    options={[
                      { value: "", label: "Pick a track" },
                      ...tracks.map((t) => ({ value: t.key, label: t.label })),
                    ]}
                  />
                )}
                <Button
                  disabled={tracks.length > 0 && track === ""}
                  onClick={() => setRun(startRun(def, track || null))}
                >
                  Start the dry run
                </Button>
              </div>
            ) : (
              <>
                <div className={styles.tryHead}>
                  <h3 className={styles.sectionTitle}>
                    {phase?.label ?? "No phase"}
                    {phase && (
                      <span className={styles.muted}>
                        {" "}
                        (phase {def.phases.indexOf(phase) + 1} of{" "}
                        {def.phases.length})
                      </span>
                    )}
                  </h3>
                  {started.track && (
                    <Chip>
                      Track:{" "}
                      {tracks.find((t) => t.key === started.track)?.label}
                    </Chip>
                  )}
                  {pathNames.map((p) => (
                    <Chip key={p}>{p}</Chip>
                  ))}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setRun(startRun(def, started.track))}
                  >
                    Restart
                  </Button>
                </div>
                {isFinished(started) && (
                  <StatusBanner
                    variant={
                      started.status === "completed" ? "success" : "warning"
                    }
                    message={endText(def, started)}
                  />
                )}
                <ol className={styles.tryList}>
                  {items.map((item) =>
                    item.kind === "step" ? (
                      <li
                        key={`s-${item.step.key}`}
                        className={
                          item.applies ? styles.tryStep : styles.trySkipped
                        }
                      >
                        <span className={styles.tryKind}>Step:</span>
                        {item.step.label}
                        {!item.applies &&
                          " (does not apply to this track or path)"}
                        {item.applies &&
                          (item.step.deliverables ?? []).length > 0 &&
                          ` Deliverables: ${item.step.deliverables?.map((d) => d.label).join(", ")}.`}
                      </li>
                    ) : (
                      <li
                        key={`c-${item.checkpoint.key}`}
                        className={
                          item.applies
                            ? styles.tryCheckpoint
                            : styles.trySkipped
                        }
                      >
                        <div>
                          <span className={styles.tryKind}>Checkpoint:</span>
                          {item.checkpoint.label}{" "}
                          <Chip>{RULE_NAMES[item.checkpoint.rule]}</Chip>
                          {!item.applies &&
                            " (does not apply to this track or path)"}
                        </div>
                        {item.applies && (
                          <div className={styles.tryOutcomes}>
                            {(item.checkpoint.outcomes ?? []).map((o) => (
                              <Button
                                key={o.key}
                                size="sm"
                                variant="secondary"
                                disabled={isFinished(started)}
                                title={EFFECT_NAMES[o.effect]}
                                onClick={() =>
                                  setRun(
                                    applyOutcome(
                                      def,
                                      started,
                                      item.checkpoint,
                                      o,
                                    ),
                                  )
                                }
                              >
                                {o.label}
                              </Button>
                            ))}
                            {(item.checkpoint.rule === "auto_if_safe" ||
                              item.checkpoint.rule === "objection_window") &&
                              passingOutcome(item.checkpoint) && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={isFinished(started)}
                                  onClick={() => {
                                    const o = passingOutcome(item.checkpoint);
                                    if (o)
                                      setRun(
                                        applyOutcome(
                                          def,
                                          started,
                                          item.checkpoint,
                                          o,
                                        ),
                                      );
                                  }}
                                >
                                  {item.checkpoint.rule === "auto_if_safe"
                                    ? "All answers safe: passes by itself"
                                    : "Nobody objects: passes"}
                                </Button>
                              )}
                            {(item.checkpoint.outcomes ?? []).length === 0 && (
                              <span className={styles.muted}>No outcomes.</span>
                            )}
                          </div>
                        )}
                      </li>
                    ),
                  )}
                </ol>
                {!phaseEnd && !isFinished(started) && (
                  <div className={styles.tryOutcomes}>
                    <span className={styles.muted}>
                      No checkpoint at the end of this phase applies, so editors
                      advance it.
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setRun(advanceWithoutCheckpoint(def, started))
                      }
                    >
                      Editors advance the phase
                    </Button>
                  </div>
                )}
                <h4 className={styles.subLabel}>What happened</h4>
                <ul className={styles.tryLog} aria-label="Dry run log">
                  {started.log.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
