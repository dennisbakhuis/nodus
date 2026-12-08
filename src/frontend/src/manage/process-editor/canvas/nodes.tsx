import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { CheckpointGlyph } from "../../../funnel/CheckpointGlyph";
import { Icon } from "../../../shared/Icon";
import { RULE_NAMES } from "../describe";
import { PRESET_LABELS, type CheckpointPreset } from "../templates";
import { useCanvasActions } from "./actions";
import { issueWords, type ChangeMark, type IssueCount } from "./annotate";
import type { InsertBlock } from "./edits";
import { DIAMOND, HEADER_MIDDLE } from "./layout";
import { BACK_HANDLES, FAN_OFFSETS, type CanvasNode } from "./model";
import styles from "./Canvas.module.css";

const SPREAD = Array.from({ length: BACK_HANDLES }, (_, n) => n);

const INSERT_BLOCKS: { id: InsertBlock; label: string }[] = [
  { id: "step", label: "Step" },
  ...(Object.keys(PRESET_LABELS) as CheckpointPreset[]).map((p) => ({
    id: p,
    label: `Checkpoint: ${PRESET_LABELS[p].label.toLowerCase()}`,
  })),
];

function spreadLeft(n: number): string {
  return `${((n + 1) * 100) / (BACK_HANDLES + 1)}%`;
}

function IssueBadge({ count }: { count?: IssueCount }) {
  if (!count) return null;
  const total = count.errors + count.warnings;
  if (total === 0) return null;
  const words = issueWords(count);
  return (
    <span
      className={count.errors > 0 ? styles.issueError : styles.issueWarning}
      role="img"
      aria-label={words}
      title={words}
    >
      {total}
    </span>
  );
}

function ChangeTag({ change }: { change?: ChangeMark }) {
  if (!change) return null;
  return (
    <span
      className={change === "new" ? styles.changeNew : styles.changeChanged}
      title={
        change === "new"
          ? "New since the published version"
          : "Changed since the published version"
      }
    >
      {change === "new" ? "New" : "Changed"}
    </span>
  );
}

function EditableLabel({
  id,
  label,
  className,
}: {
  id: string;
  label: string;
  className?: string;
}) {
  const { renaming, startRename, finishRename } = useCanvasActions();
  const done = useRef(false);
  useEffect(() => {
    if (renaming === id) done.current = false;
  }, [renaming, id]);
  if (renaming !== id) {
    return (
      <span
        className={className}
        onDoubleClick={(event) => {
          event.stopPropagation();
          startRename(id);
        }}
      >
        {label}
      </span>
    );
  }
  function finish(value: string | null, refocus: boolean) {
    if (done.current) return;
    done.current = true;
    finishRename(id, value, refocus);
  }
  return (
    <input
      className={`nodrag nopan ${styles.renameInput}`}
      aria-label={`New name for ${label}`}
      defaultValue={label}
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          finish(event.currentTarget.value, true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(null, true);
        }
      }}
      onBlur={(event) => finish(event.currentTarget.value, false)}
    />
  );
}

function AddMenu({
  phaseKey,
  afterStep,
  where,
  tabbable,
  className,
}: {
  phaseKey: string;
  afterStep: string | null;
  where: string;
  tabbable: boolean;
  className?: string;
}) {
  const { insert } = useCanvasActions();
  const [open, setOpen] = useState(false);
  const firstRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) firstRef.current?.focus();
  }, [open]);

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setOpen(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div
      className={`nodrag nopan ${className ?? ""}`}
      data-menu-open={open || undefined}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    >
      <button
        type="button"
        className={styles.plus}
        aria-label={`Add ${where}`}
        title={`Add ${where}`}
        aria-expanded={open}
        tabIndex={tabbable || open ? 0 : -1}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <Icon name="plus" size={12} />
      </button>
      {open && (
        <div
          className={styles.addMenu}
          role="group"
          aria-label={`Add ${where}`}
        >
          {INSERT_BLOCKS.map((block, n) => (
            <button
              key={block.id}
              ref={n === 0 ? firstRef : undefined}
              type="button"
              className={styles.addMenuItem}
              onClick={(event) => {
                event.stopPropagation();
                setOpen(false);
                insert(phaseKey, afterStep, block.id);
              }}
            >
              {block.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function DeliverableIcon() {
  return (
    <svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true">
      <path
        d="M1.5 1h5l3 3v7h-8z M6.5 1v3h3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>
  );
}

function FilterIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true">
      <path
        d="M1 1.5h9l-3.5 4v4l-2-1v-3z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>
  );
}

function AssessmentIcon() {
  return (
    <svg width="10" height="11" viewBox="0 0 10 11" aria-hidden="true">
      <rect
        x="1"
        y="1.5"
        width="8"
        height="9"
        rx="1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.1"
      />
      <path
        d="M2.8 5.6l1.4 1.4 3-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.1"
      />
    </svg>
  );
}

function PhaseNodeView({ id, data, selected }: NodeProps<CanvasNode>) {
  return (
    <div
      className={selected ? styles.phaseSelected : styles.phase}
      data-path={data.path}
    >
      <div className={styles.phaseHead}>
        <span className={styles.phaseNumber}>{(data.index ?? 0) + 1}</span>
        <EditableLabel
          id={id}
          label={data.label}
          className={styles.phaseLabel}
        />
        <ChangeTag change={data.change} />
        <IssueBadge count={data.issues} />
      </div>
      <AddMenu
        phaseKey={data.key}
        afterStep={null}
        where={`at the end of ${data.label}`}
        tabbable={selected}
        className={styles.phaseAdd}
      />
      <Handle
        type="target"
        position={Position.Left}
        id="in"
        style={{ top: HEADER_MIDDLE }}
      />
      {FAN_OFFSETS.map((off) => (
        <Handle
          key={off}
          type="target"
          position={Position.Left}
          id={`f${off}`}
          className={styles.quietHandle}
          style={{ top: HEADER_MIDDLE + off }}
        />
      ))}
      <Handle
        type="source"
        position={Position.Right}
        id="out"
        style={{ top: HEADER_MIDDLE }}
      />
      {SPREAD.map((n) => (
        <Handle
          key={n}
          type="target"
          position={Position.Bottom}
          id={`back-${n}`}
          style={{ left: spreadLeft(n) }}
        />
      ))}
    </div>
  );
}

function StepNodeView({ id, data, selected }: NodeProps<CanvasNode>) {
  const deliverables = data.deliverables ?? 0;
  return (
    <div
      className={selected ? styles.stepSelected : styles.step}
      data-path={data.path}
      title={data.label}
    >
      <ChangeTag change={data.change} />
      <EditableLabel id={id} label={data.label} className={styles.stepLabel} />
      {deliverables > 0 && (
        <span
          className={styles.marker}
          title={`${deliverables} deliverable${deliverables === 1 ? "" : "s"}`}
        >
          <DeliverableIcon />
          {deliverables}
        </span>
      )}
      {data.restricted && (
        <span className={styles.marker} title={data.restricted}>
          <FilterIcon />
        </span>
      )}
      {data.badge && <span className={styles.stepBadge}>{data.badge}</span>}
      <IssueBadge count={data.issues} />
      {data.phaseKey && (
        <AddMenu
          phaseKey={data.phaseKey}
          afterStep={data.key}
          where={`after ${data.label}`}
          tabbable={selected}
          className={styles.stepAdd}
        />
      )}
      <Handle type="source" position={Position.Right} id="out" />
      <Handle
        type="source"
        position={Position.Bottom}
        id="below"
        className={styles.quietHandle}
        style={{ left: DIAMOND / 2 + 2 }}
      />
    </div>
  );
}

const EXIT_NAMES: Record<string, string> = {
  stop: "Stop",
  hold: "Hold",
  return: "Return",
  stay: "Stay",
};

function ExitChips({ exits }: { exits: { effect: string; label: string }[] }) {
  const kinds = [...new Set(exits.map((e) => e.effect))];
  if (kinds.length === 0) return null;
  return (
    <span className={styles.exits}>
      {kinds.map((kind) => {
        const labels = exits
          .filter((e) => e.effect === kind)
          .map((e) => e.label);
        return (
          <span
            key={kind}
            className={kind === "stop" ? styles.exitStop : styles.exit}
            title={labels.join(", ")}
          >
            {EXIT_NAMES[kind] ?? kind}
            {labels.length > 1 ? ` ${labels.length}` : ""}
          </span>
        );
      })}
    </span>
  );
}

function CheckpointNodeView({ id, data, selected }: NodeProps<CanvasNode>) {
  const { showExits } = useCanvasActions();
  const rule = data.rule ? RULE_NAMES[data.rule] : "";
  const assessments = data.assessments ?? [];
  return (
    <div
      className={selected ? styles.checkpointSelected : styles.checkpoint}
      data-path={data.path}
      data-rule={data.rule}
      title={`${data.label}${rule ? ` (${rule})` : ""}`}
    >
      <span className={styles.glyph}>
        {data.rule && <CheckpointGlyph rule={data.rule} size={DIAMOND} />}
        <span
          className={
            data.rule === "authority_decides"
              ? styles.diamondNumberOnDark
              : styles.diamondNumber
          }
        >
          C{data.number ?? ""}
        </span>
      </span>
      <span className={styles.checkpointText}>
        <span className={styles.checkpointTop}>
          <EditableLabel
            id={id}
            label={data.label}
            className={styles.checkpointName}
          />
          <ChangeTag change={data.change} />
          <IssueBadge count={data.issues} />
        </span>
        <span className={styles.checkpointWho}>
          {assessments.length > 0 && (
            <span
              className={styles.assessmentMark}
              title={`Self-assessment: ${assessments.join(", ")}`}
            >
              <AssessmentIcon />
            </span>
          )}
          {data.restricted && (
            <span className={styles.marker} title={data.restricted}>
              <FilterIcon />
            </span>
          )}
          <span className={styles.checkpointWhoText}>
            {data.deciders}
            {data.required === false ? ". Optional" : ""}
          </span>
        </span>
        {!showExits && <ExitChips exits={data.exits ?? []} />}
      </span>
      <Handle type="target" position={Position.Left} id="in" />
      <Handle
        type="target"
        position={Position.Top}
        id="top"
        className={styles.quietHandle}
        style={{ left: DIAMOND / 2 + 6 }}
      />
      <Handle type="source" position={Position.Right} id="out" />
      {FAN_OFFSETS.map((off) => (
        <Handle
          key={off}
          type="source"
          position={Position.Right}
          id={`f${off}`}
          className={styles.quietHandle}
          style={{ top: `calc(50% + ${off}px)` }}
        />
      ))}
      <Handle
        type="source"
        position={Position.Bottom}
        id="down"
        style={{ left: DIAMOND / 2 + 6 }}
      />
    </div>
  );
}

function EndNodeView({ id, data, selected }: NodeProps<CanvasNode>) {
  const completed = data.endKind === "completed";
  const base = completed ? styles.endCompleted : styles.endStopped;
  return (
    <div
      className={`${base} ${selected ? styles.endSelected : ""}`}
      data-path={data.path}
      title={data.label}
    >
      <span className={styles.endKind}>
        {completed ? "Completed" : "Stopped"}
        <ChangeTag change={data.change} />
      </span>
      <EditableLabel id={id} label={data.label} className={styles.endLabel} />
      <span className={styles.endMark}>
        <IssueBadge count={data.issues} />
      </span>
      <Handle type="target" position={Position.Left} id="in" />
      {SPREAD.map((n) => (
        <Handle
          key={n}
          type="target"
          position={Position.Top}
          id={`top-${n}`}
          style={{ left: spreadLeft(n) }}
        />
      ))}
    </div>
  );
}

function LaneNodeView({ data }: NodeProps<CanvasNode>) {
  return (
    <div className={styles.lane}>
      <span className={styles.laneLabel}>{data.label}</span>
    </div>
  );
}

function BandNodeView({ data }: NodeProps<CanvasNode>) {
  return <div className={styles.band}>{data.label}</div>;
}

export const nodeTypes = {
  phase: memo(PhaseNodeView),
  step: memo(StepNodeView),
  checkpoint: memo(CheckpointNodeView),
  end: memo(EndNodeView),
  lane: memo(LaneNodeView),
  band: memo(BandNodeView),
};
