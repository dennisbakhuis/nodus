import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { HelpMarkdown } from "../help/HelpMarkdown";
import { Icon } from "../shared/Icon";
import { CheckpointGlyph } from "./CheckpointGlyph";
import { formatDate } from "./ProjectCommonSection";
import type { MethodDefinition } from "./methodTypes";
import { deciderText } from "./projectNextStep";
import {
  pluralise,
  type CheckpointBrief,
  type ProjectPhaseInfo,
  type ProjectStatus,
} from "./projectTypes";
import styles from "./JourneyStepper.module.css";

export type JourneyStepperProps = {
  phases: ProjectPhaseInfo[];
  currentKey: string;
  definition?: MethodDefinition | null;
  status?: ProjectStatus;
  steps?: { done: number; total: number };
  nextCheckpoint?: CheckpointBrief | null;
  /** Show the one-line summary under the strip; off where the page says it already. */
  summary?: boolean;
};

type PhaseState = "done" | "current" | "upcoming";

const CURRENT_TEXT: Record<ProjectStatus, string> = {
  planned: "Current",
  active: "Current",
  on_hold: "On hold",
  stopped: "Stopped",
  completed: "Completed",
};

/**
 * Who acts on the next checkpoint, for the summary line.
 *
 * @param checkpoint - The next checkpoint of the project.
 */
export function nextWho(checkpoint: CheckpointBrief): string {
  if (checkpoint.rule === "team_records") return "your team";
  if (checkpoint.rule === "auto_if_safe") return "self-assessment";
  return deciderText(checkpoint.deciders);
}

/**
 * Who decides the checkpoint that closes a phase, for the line between phases.
 *
 * @param checkpoint - The phase-end checkpoint.
 */
export function gateWho(checkpoint: CheckpointBrief): string {
  if (checkpoint.rule === "team_records") return "Your team";
  if (checkpoint.rule === "auto_if_safe") return "Self-assessment";
  return deciderText(checkpoint.deciders);
}

type JourneyFacts = {
  position: number;
  total: number;
  status?: ProjectStatus;
  steps?: { done: number; total: number };
  nextCheckpoint?: CheckpointBrief | null;
};

function journeyParts({
  position,
  total,
  status,
  steps,
  nextCheckpoint,
}: JourneyFacts): string[] {
  if (status === "completed")
    return ["Completed", `all ${pluralise(total, "phase")} done`];
  if (status === "stopped") return [`Stopped in phase ${position} of ${total}`];
  const parts = [`Phase ${position} of ${total}`];
  if (status === "on_hold") parts.push("on hold");
  if (steps && steps.total > 0) {
    parts.push(`${steps.done} of ${pluralise(steps.total, "step")} done`);
  }
  if (nextCheckpoint) {
    parts.push(`next: ${nextCheckpoint.label} (${nextWho(nextCheckpoint)})`);
  }
  return parts;
}

/**
 * The one-line summary under the stepper.
 *
 * @returns For example "Phase 2 of 5, 0 of 5 steps done, next: Pilot review (your team)".
 */
export function journeySummary(facts: JourneyFacts): string {
  return journeyParts(facts).join(", ");
}

function sentenceStart(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The project's journey through the phases: numbered circles on a line, the
 * checkpoint that closes each phase between them, and an optional summary line.
 */
export function JourneyStepper({
  phases,
  currentKey,
  definition,
  status,
  steps,
  nextCheckpoint,
  summary: showSummary = true,
}: JourneyStepperProps) {
  const uid = useId().replace(/:/g, "");
  const scrollerRef = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [openKey, setOpenKey] = useState<string | null>(null);
  const currentIndex = phases.find((p) => p.key === currentKey)?.index ?? 0;
  const completed = status === "completed";
  const panelId = `${uid}-phase-panel`;

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const item = buttons.current.get(currentKey);
    if (!scroller || !item || scroller.scrollWidth <= scroller.clientWidth) {
      return;
    }
    const left =
      item.offsetLeft - (scroller.clientWidth - item.offsetWidth) / 2;
    scroller.scrollLeft = Math.max(0, left);
  }, [currentKey]);

  useEffect(() => {
    if (openKey === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      buttons.current.get(openKey)?.focus();
      setOpenKey(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openKey]);

  const stateOf = (phase: ProjectPhaseInfo): PhaseState => {
    if (phase.index < currentIndex) return "done";
    if (phase.index === currentIndex) return completed ? "done" : "current";
    return "upcoming";
  };

  const summaryParts = journeyParts({
    position: currentIndex + 1,
    total: phases.length,
    status,
    steps,
    nextCheckpoint,
  });
  const summary = summaryParts.join(", ");
  const open = phases.find((p) => p.key === openKey) ?? null;
  const openDefinition = definition?.phases.find((p) => p.key === openKey);
  const openGate = open?.end_checkpoint ?? null;

  return (
    <div className={styles.root}>
      <div className={styles.scroller} ref={scrollerRef}>
        <ol className={styles.track} aria-label="Phases">
          {phases.map((phase, i) => {
            const state = stateOf(phase);
            const isCurrent = phase.key === currentKey;
            const date = state === "done" && !isCurrent ? phase.left_at : null;
            const gate = i < phases.length - 1 ? phase.end_checkpoint : null;
            const sub =
              state === "done"
                ? isCurrent
                  ? CURRENT_TEXT.completed
                  : date
                    ? `Done ${formatDate(date)}`
                    : "Done"
                : isCurrent
                  ? CURRENT_TEXT[status ?? "active"]
                  : "";
            const lineDone = i < currentIndex || completed;
            return (
              <li
                key={phase.key}
                className={styles.item}
                data-state={state}
                data-status={isCurrent ? status : undefined}
                aria-current={isCurrent ? "step" : undefined}
              >
                <button
                  type="button"
                  className={styles.phase}
                  aria-expanded={openKey === phase.key}
                  aria-controls={openKey === phase.key ? panelId : undefined}
                  ref={(el) => {
                    if (el) buttons.current.set(phase.key, el);
                    else buttons.current.delete(phase.key);
                  }}
                  onClick={() =>
                    setOpenKey((k) => (k === phase.key ? null : phase.key))
                  }
                >
                  {i > 0 && (
                    <span
                      className={`${styles.line} ${styles.lineIn}`}
                      data-done={i <= currentIndex || completed}
                    />
                  )}
                  {i < phases.length - 1 && (
                    <span
                      className={`${styles.line} ${styles.lineOut}`}
                      data-done={lineDone}
                    />
                  )}
                  <span className={styles.circle} aria-hidden="true">
                    {state === "done" ? <Icon name="check" size={14} /> : i + 1}
                  </span>
                  <span className={styles.label}>
                    <span className={styles.srOnly}>
                      Phase {i + 1} of {phases.length}:{" "}
                    </span>
                    {phase.label}
                  </span>
                  <span className={styles.sub}>{sub}</span>
                </button>
                {i < phases.length - 1 && (
                  <div className={styles.gate} data-done={lineDone}>
                    <span className={styles.gateLine} />
                    {gate && (
                      <>
                        <span className={styles.gateGlyph}>
                          <CheckpointGlyph rule={gate.rule} size={16} />
                        </span>
                        <span className={styles.gateWho}>
                          <span className={styles.srOnly}>
                            {gate.label}, decided by{" "}
                          </span>
                          {gateWho(gate)}
                        </span>
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
      {open && (
        <div
          id={panelId}
          className={styles.popover}
          role="region"
          aria-label={`About ${open.label}`}
        >
          <div className={styles.popoverHead}>
            <strong>
              Phase {open.index + 1} of {phases.length}: {open.label}
            </strong>
            <button
              type="button"
              className={styles.close}
              aria-label="Close"
              onClick={() => {
                buttons.current.get(open.key)?.focus();
                setOpenKey(null);
              }}
            >
              <Icon name="close" />
            </button>
          </div>
          {openDefinition?.description && (
            <p className={styles.popoverText}>{openDefinition.description}</p>
          )}
          {openDefinition?.help && (
            <HelpMarkdown source={openDefinition.help} variant="compact" />
          )}
          {openGate && (
            <p className={styles.popoverGate}>
              <CheckpointGlyph rule={openGate.rule} size={16} />
              Ends with {openGate.label}: {gateWho(openGate)}.
            </p>
          )}
          {!openDefinition?.description &&
            !openDefinition?.help &&
            !openGate && (
              <p className={styles.popoverText}>
                No description for this phase yet.
              </p>
            )}
        </div>
      )}
      {showSummary && (
        <p className={styles.summary}>
          <span className={styles.srOnly}>{summary}</span>
          {summaryParts.map((part) => (
            <span key={part} className={styles.summaryPart} aria-hidden="true">
              {sentenceStart(part)}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
