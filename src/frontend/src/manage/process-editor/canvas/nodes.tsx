import { Handle, Position, type NodeProps } from "@xyflow/react";
import { memo } from "react";
import { RULE_NAMES } from "../describe";
import { Mark } from "../ui";
import { BACK_HANDLES, type CanvasNode } from "./model";
import styles from "./Canvas.module.css";

const SPREAD = Array.from({ length: BACK_HANDLES }, (_, n) => n);

function spreadLeft(n: number): string {
  return `${((n + 1) * 100) / (BACK_HANDLES + 1)}%`;
}

function PhaseNodeView({ data, selected }: NodeProps<CanvasNode>) {
  return (
    <div
      className={selected ? styles.phaseSelected : styles.phase}
      data-path={data.path}
    >
      <div className={styles.phaseHead}>
        <span className={styles.phaseNumber}>{(data.index ?? 0) + 1}</span>
        <span className={styles.phaseLabel}>{data.label}</span>
        <Mark path={data.path} />
      </div>
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="source" position={Position.Right} id="out" />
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

function StepNodeView({ data, selected }: NodeProps<CanvasNode>) {
  return (
    <div
      className={selected ? styles.stepSelected : styles.step}
      data-path={data.path}
      title={data.label}
    >
      <span className={styles.stepLabel}>{data.label}</span>
      {data.badge && <span className={styles.stepBadge}>{data.badge}</span>}
      <Mark path={data.path} />
      <Handle type="source" position={Position.Right} id="out" />
    </div>
  );
}

function CheckpointNodeView({ data, selected }: NodeProps<CanvasNode>) {
  const rule = data.rule ? RULE_NAMES[data.rule] : "";
  return (
    <div
      className={styles.checkpoint}
      data-path={data.path}
      title={`${data.label}${rule ? ` (${rule})` : ""}`}
    >
      <span
        className={`${selected ? styles.diamondSelected : styles.diamond} ${
          data.required === false ? styles.diamondOptional : ""
        }`}
      />
      <span className={styles.diamondNumber}>C{data.number ?? ""}</span>
      <span className={styles.checkpointCaption}>{data.label}</span>
      <span className={styles.checkpointMark}>
        <Mark path={data.path} />
      </span>
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="source" position={Position.Right} id="out" />
      <Handle type="source" position={Position.Bottom} id="down" />
    </div>
  );
}

function EndNodeView({ data, selected }: NodeProps<CanvasNode>) {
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
      </span>
      <span className={styles.endLabel}>{data.label}</span>
      <Mark path={data.path} />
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
