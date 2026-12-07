import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { HelpMarkdown } from "../help/HelpMarkdown";
import { readPreference, writePreference } from "../shared/prefsStore";
import { CheckpointGlyph } from "./CheckpointGlyph";
import { formatDate } from "./ProjectCommonSection";
import { checkpointParties } from "./WhoDecides";
import { elementApplies } from "./methodLayout";
import type { MethodCheckpoint, MethodDefinition } from "./methodTypes";
import { methodOverviewPath } from "./paths";
import type {
  CheckpointAttempt,
  CheckpointView,
  ProjectPhaseInfo,
  ProjectStatus,
} from "./projectTypes";
import styles from "./JourneyStepper.module.css";

export type JourneyStepperProps = {
  phases: ProjectPhaseInfo[];
  currentKey: string;
  decisions: CheckpointAttempt[];
  definition?: MethodDefinition | null;
  status?: ProjectStatus;
  trackKey?: string | null;
  paths?: Record<string, string>;
  steps?: { done: number; total: number };
  nextCheckpoint?: CheckpointView | null;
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
 * Count with a properly pluralised noun.
 *
 * @param count - The number.
 * @param noun - The singular noun.
 */
export function plural(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

/**
 * Join names for a sentence: "A", "A and B", "A, B and C".
 *
 * @param names - The names to join.
 */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The checkpoint that closes a phase for the project's track and routes.
 *
 * @param definition - The pinned method definition.
 * @param phaseKey - The phase.
 * @param trackKey - The project's track, if any.
 * @param paths - The project's chosen route per group.
 */
export function phaseEndCheckpoint(
  definition: MethodDefinition,
  phaseKey: string,
  trackKey: string | null = null,
  paths: Record<string, string> = {},
): MethodCheckpoint | null {
  const phase = definition.phases.find((p) => p.key === phaseKey);
  const selection = { track: trackKey, paths };
  return (
    (phase?.checkpoints ?? []).find(
      (c) =>
        (c.position === undefined || c.position === "phase_end") &&
        elementApplies(c, definition, selection),
    ) ?? null
  );
}

/**
 * Who decides a checkpoint of the definition, in a few words.
 *
 * @param definition - The method definition.
 * @param checkpoint - The checkpoint.
 */
export function gateWho(
  definition: MethodDefinition,
  checkpoint: MethodCheckpoint,
): string {
  return joinNames(
    checkpointParties(definition, checkpoint).map((p) => p.label),
  );
}

/**
 * Who acts on the next checkpoint, for the summary line.
 *
 * @param checkpoint - The checkpoint view from the project detail.
 */
export function nextWho(checkpoint: CheckpointView): string {
  if (checkpoint.rule === "team_records") return "your team";
  if (checkpoint.rule === "auto_if_safe") return "self-assessment";
  const names = checkpoint.authorities.map((a) => a.label);
  return names.length > 0 ? joinNames(names) : "the decision-maker";
}

/**
 * Date the project left a phase by a decision, if it did.
 *
 * @param phaseKey - The phase.
 * @param decisions - All decisions of the project, newest first.
 */
export function leftDate(
  phaseKey: string,
  decisions: CheckpointAttempt[],
): string | null {
  const found = decisions.find(
    (d) =>
      d.phase_before === phaseKey &&
      d.phase_after !== phaseKey &&
      !d.superseded_by_id &&
      (d.kind === "advance" || d.effect === "advance"),
  );
  return found ? found.decision_date : null;
}

/**
 * The one-line summary under the stepper.
 *
 * @returns For example "Phase 2 of 5 · 0 of 5 steps done · next: Pilot review (your team)".
 */
export function journeySummary({
  position,
  total,
  status,
  steps,
  nextCheckpoint,
}: {
  position: number;
  total: number;
  status?: ProjectStatus;
  steps?: { done: number; total: number };
  nextCheckpoint?: CheckpointView | null;
}): string {
  if (status === "completed")
    return `Completed · all ${plural(total, "phase")} done`;
  const parts = [`Phase ${position} of ${total}`];
  if (status === "stopped") return `Stopped in phase ${position} of ${total}`;
  if (status === "on_hold") parts.push("on hold");
  if (steps && steps.total > 0) {
    parts.push(`${steps.done} of ${plural(steps.total, "step")} done`);
  }
  if (nextCheckpoint) {
    parts.push(`next: ${nextCheckpoint.label} (${nextWho(nextCheckpoint)})`);
  }
  return parts.join(" · ");
}

/**
 * The project's journey through the phases: numbered circles on a line, the
 * checkpoint that closes each phase between them, and a summary line.
 */
export function JourneyStepper({
  phases,
  currentKey,
  decisions,
  definition,
  status,
  trackKey = null,
  paths = {},
  steps,
  nextCheckpoint,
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
  const gateOf = (phaseKey: string) =>
    definition
      ? phaseEndCheckpoint(definition, phaseKey, trackKey, paths)
      : null;

  const open = phases.find((p) => p.key === openKey) ?? null;
  const openDefinition = definition?.phases.find((p) => p.key === openKey);
  const openGate = open ? gateOf(open.key) : null;

  return (
    <div className={styles.root}>
      <div className={styles.scroller} ref={scrollerRef}>
        <ol className={styles.track} aria-label="Phases">
          {phases.map((phase, i) => {
            const state = stateOf(phase);
            const isCurrent = phase.key === currentKey;
            const date =
              state === "done" && !isCurrent
                ? leftDate(phase.key, decisions)
                : null;
            const gate = i < phases.length - 1 ? gateOf(phase.key) : null;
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
                    {state === "done" ? "✓" : i + 1}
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
                    {gate && definition && (
                      <>
                        <span className={styles.gateGlyph}>
                          <CheckpointGlyph rule={gate.rule} size={16} />
                        </span>
                        <span className={styles.gateWho}>
                          <span className={styles.srOnly}>
                            {gate.label}, decided by{" "}
                          </span>
                          {gateWho(definition, gate)}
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
              ×
            </button>
          </div>
          {openDefinition?.description && (
            <p className={styles.popoverText}>{openDefinition.description}</p>
          )}
          {openDefinition?.help && (
            <HelpMarkdown source={openDefinition.help} variant="compact" />
          )}
          {openGate && definition && (
            <p className={styles.popoverGate}>
              <CheckpointGlyph rule={openGate.rule} size={16} />
              Ends with {openGate.label}: {gateWho(definition, openGate)}.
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
      <p className={styles.summary}>
        {journeySummary({
          position: currentIndex + 1,
          total: phases.length,
          status,
          steps,
          nextCheckpoint,
        })}
      </p>
    </div>
  );
}

const HOW_KEY = "funnel.howThisWorks.hidden";

function Item({
  icon,
  term,
  children,
}: {
  icon: ReactNode;
  term: string;
  children: ReactNode;
}) {
  return (
    <li className={styles.howItem}>
      <span className={styles.howIcon} aria-hidden="true">
        {icon}
      </span>
      <span>
        <strong>{term}</strong> {children}
      </span>
    </li>
  );
}

/** A dismissible strip that explains the five core ideas in one line each. */
export function HowThisWorks() {
  const [hidden, setHidden] = useState(() =>
    readPreference<boolean>(HOW_KEY, false),
  );
  if (hidden) return null;
  return (
    <aside className={styles.how} aria-label="How this works">
      <div className={styles.howHead}>
        <strong>How this works</strong>
        <Link to={methodOverviewPath()} className={styles.howLink}>
          Read how the process works
        </Link>
        <button
          type="button"
          className={styles.howHide}
          onClick={() => {
            writePreference(HOW_KEY, true);
            setHidden(true);
          }}
        >
          Hide
        </button>
      </div>
      <ul className={styles.howList}>
        <Item icon={<span className={styles.iconPhase}>1</span>} term="Phase">
          a stage of the project, from first idea to running service.
        </Item>
        <Item icon={<span className={styles.iconStep}>✓</span>} term="Step">
          a piece of work your team does and ticks off.
        </Item>
        <Item
          icon={<CheckpointGlyph rule="authority_decides" size={16} />}
          term="Checkpoint"
        >
          a moment where the project is checked before it moves on.
        </Item>
        <Item
          icon={<CheckpointGlyph rule="auto_if_safe" size={16} />}
          term="Self-assessment"
        >
          questions your team answers; only answers that need review go to a
          reviewer.
        </Item>
        <Item
          icon={<span className={styles.iconDecision}>✓</span>}
          term="Decision"
        >
          the result of a checkpoint, with who decided and when.
        </Item>
      </ul>
    </aside>
  );
}
