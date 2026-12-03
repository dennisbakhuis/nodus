import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { usePanZoom } from "../tree/usePanZoom";
import { MethodDetailPanel, resolvePath } from "./MethodDetailPanel";
import {
  RULE_LABELS,
  elementApplies,
  layoutMethod,
  pathIndex,
  type EdgeKind,
  type LayoutCheckpoint,
  type LayoutEdge,
} from "./methodLayout";
import type { Binding, CheckpointRule, MethodDefinition } from "./methodTypes";
import styles from "./MethodViewer.module.css";

export type MethodViewerProps = {
  definition: MethodDefinition;
  bindings?: Binding[];
  selectedPath?: string | null;
  onSelect?: (path: string | null) => void;
  highlightPhaseKey?: string;
  compact?: boolean;
  paths?: Record<string, string>;
};

const EDGE_STYLE: Record<
  EdgeKind,
  { stroke: string; dash?: string; width: number }
> = {
  advance: { stroke: "var(--color-brand-dark-blue)", width: 1.8 },
  return: { stroke: "var(--color-brand-orange)", dash: "6 4", width: 1.6 },
  stop: { stroke: "var(--color-status-backlog)", dash: "3 4", width: 1.2 },
  complete: { stroke: "var(--color-brand-green)", width: 1.8 },
};

const RULE_ORDER: CheckpointRule[] = [
  "authority_decides",
  "team_records",
  "auto_if_safe",
  "objection_window",
];

function trunc(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function edgePath(edge: LayoutEdge): string {
  const p = edge.points;
  const first = p[0];
  if (!first) return "";
  if (edge.curve && p.length === 4) {
    const [, b, c, d] = p as [
      (typeof p)[0],
      (typeof p)[0],
      (typeof p)[0],
      (typeof p)[0],
    ];
    return `M ${first.x} ${first.y} C ${b.x} ${b.y} ${c.x} ${c.y} ${d.x} ${d.y}`;
  }
  return `M ${first.x} ${first.y} ${p
    .slice(1)
    .map((q) => `L ${q.x} ${q.y}`)
    .join(" ")}`;
}

function Diamond({
  rule,
  x,
  y,
  size,
}: {
  rule: CheckpointRule;
  x: number;
  y: number;
  size: number;
}) {
  const h = size / 2;
  const pts = (k: number) =>
    `${x},${y - h * k} ${x + h * k},${y} ${x},${y + h * k} ${x - h * k},${y}`;
  const base = { className: styles.focusRing };
  switch (rule) {
    case "authority_decides":
      return (
        <polygon
          {...base}
          points={pts(1)}
          fill="var(--color-brand-dark-blue)"
          stroke="var(--color-brand-dark-blue)"
          strokeWidth={2}
        />
      );
    case "team_records":
      return (
        <polygon
          {...base}
          points={pts(1)}
          fill="var(--color-white)"
          stroke="var(--color-brand-bright-blue)"
          strokeWidth={3}
        />
      );
    case "auto_if_safe":
      return (
        <polygon
          {...base}
          points={pts(1)}
          fill="var(--color-white)"
          stroke="var(--color-brand-green)"
          strokeWidth={2.5}
          strokeDasharray="4 3"
        />
      );
    case "objection_window":
      return (
        <>
          <polygon
            {...base}
            points={pts(1)}
            fill="var(--color-white)"
            stroke="var(--color-brand-orange)"
            strokeWidth={2.5}
          />
          <polygon
            points={pts(0.5)}
            fill="none"
            stroke="var(--color-brand-orange)"
            strokeWidth={1.5}
          />
        </>
      );
  }
}

/**
 * Read-only flow diagram of a method definition, drawn as plain SVG.
 *
 * Parameters
 * ----------
 * definition
 *     The method to draw.
 * bindings
 *     Team bindings of the authorities, shown in the details panel.
 * selectedPath
 *     Controlled selection (`phases.1`, `phases.1.steps.0`,
 *     `phases.1.checkpoints.0`, `end_states.0`).
 * onSelect
 *     Called with the path of the clicked element.
 * highlightPhaseKey
 *     Phase to emphasise, for example the phase a project is in.
 * compact
 *     Hide the details panel, for embedding.
 * paths
 *     Chosen path per path group; hides the path pickers.
 */
export function MethodViewer({
  definition,
  bindings,
  selectedPath,
  onSelect,
  highlightPhaseKey,
  compact = false,
  paths,
}: MethodViewerProps) {
  const uid = useId().replace(/:/g, "");
  const layout = useMemo(() => layoutMethod(definition), [definition]);
  const pathMap = useMemo(() => pathIndex(definition), [definition]);
  const [ownSelected, setOwnSelected] = useState<string | null>(null);
  const [track, setTrack] = useState("");
  const [pickedPaths, setPickedPaths] = useState<Record<string, string>>({});
  const [showRaci, setShowRaci] = useState(false);
  const selected = selectedPath !== undefined ? selectedPath : ownSelected;
  const activePaths = paths ?? pickedPaths;
  const selection = { track: track || null, paths: activePaths };

  const fitKey = `${definition.meta.key}:${layout.width}:${layout.height}:${layout.phases.length}`;
  const { wrapperRef, rootGRef, contentGRef, isDragging, controls } =
    usePanZoom({ fitKey });

  const select = (path: string) => {
    setOwnSelected(path);
    onSelect?.(path);
  };
  const keyHandler = (path: string) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      select(path);
    }
  };

  const resolved = resolvePath(definition, selected);
  const selectedApplies = !resolved
    ? true
    : resolved.kind === "step"
      ? elementApplies(resolved.step, definition, selection)
      : resolved.kind === "checkpoint"
        ? elementApplies(resolved.checkpoint, definition, selection)
        : true;

  const applies = (path: string): boolean => {
    const r = resolvePath(definition, path);
    if (r?.kind === "step")
      return elementApplies(r.step, definition, selection);
    if (r?.kind === "checkpoint")
      return elementApplies(r.checkpoint, definition, selection);
    return true;
  };

  const groups = definition.path_groups ?? [];
  const tracks = definition.tracks ?? [];
  const padding = 400;
  const bounds = {
    x: -padding,
    y: -padding,
    width: layout.width + padding * 2,
    height: layout.height + padding * 2 + 400,
  };

  const markerId = (kind: EdgeKind) => `${uid}-arrow-${kind}`;
  const cpByPath = new Map(layout.checkpoints.map((c) => [c.path, c]));

  const cpAria = (c: LayoutCheckpoint) =>
    `Checkpoint ${c.label}, ${RULE_LABELS[c.rule]}${c.badge ? `, path ${c.badge}` : ""}`;

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        {tracks.length > 0 && (
          <label>
            Track
            <select value={track} onChange={(e) => setTrack(e.target.value)}>
              <option value="">All tracks</option>
              {tracks.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {paths === undefined &&
          groups.map((group) => (
            <label key={group.key}>
              {group.label}
              <select
                value={pickedPaths[group.key] ?? ""}
                onChange={(e) => {
                  const next = { ...pickedPaths };
                  if (e.target.value) next[group.key] = e.target.value;
                  else delete next[group.key];
                  setPickedPaths(next);
                }}
              >
                <option value="">All paths</option>
                {group.paths.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={showRaci}
            onChange={(e) => setShowRaci(e.target.checked)}
          />
          Show RACI
        </label>
        <button type="button" onClick={() => controls.reset()}>
          Fit to view
        </button>
      </div>

      <div className={styles.main}>
        <div
          ref={wrapperRef}
          className={styles.canvas}
          style={{
            height: compact ? 360 : 460,
            cursor: isDragging ? "grabbing" : "grab",
          }}
        >
          <svg
            width="100%"
            height="100%"
            role="group"
            aria-label={`Process diagram: ${definition.meta.name}`}
            style={{ display: "block", fontFamily: "var(--font-family)" }}
          >
            <defs>
              {(Object.keys(EDGE_STYLE) as EdgeKind[]).map((kind) => (
                <marker
                  key={kind}
                  id={markerId(kind)}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path
                    d="M 0 0 L 10 5 L 0 10 z"
                    fill={EDGE_STYLE[kind].stroke}
                  />
                </marker>
              ))}
            </defs>
            <g ref={rootGRef}>
              <rect
                x={bounds.x}
                y={bounds.y}
                width={bounds.width}
                height={bounds.height}
                fill="var(--color-page-background)"
              />
              <g ref={contentGRef}>
                {layout.groups.map((g) => (
                  <g key={`${g.label}-${g.x}`}>
                    <rect
                      x={g.x}
                      y={g.y}
                      width={g.width}
                      height={g.height}
                      rx={4}
                      fill="color-mix(in srgb, var(--color-brand-dark-blue) 8%, var(--color-white))"
                      stroke="var(--color-border-strong)"
                    />
                    <text
                      x={g.x + g.width / 2}
                      y={g.y + g.height / 2 + 4}
                      textAnchor="middle"
                      fontSize={12}
                      fontWeight={700}
                      fill="var(--color-brand-dark-blue)"
                    >
                      {g.label}
                    </text>
                  </g>
                ))}

                {layout.edges.map((edge) => {
                  const style = EDGE_STYLE[edge.kind];
                  const source = cpByPath.get(edge.from);
                  const dim = source ? !applies(source.path) : false;
                  return (
                    <g key={edge.id} opacity={dim ? 0.25 : 1}>
                      <path
                        d={edgePath(edge)}
                        fill="none"
                        stroke={style.stroke}
                        strokeWidth={style.width}
                        strokeDasharray={style.dash}
                        markerEnd={`url(#${markerId(edge.kind)})`}
                      />
                      {edge.label && (
                        <text
                          x={edge.labelAt.x}
                          y={edge.labelAt.y - 4}
                          textAnchor="middle"
                          fontSize={10}
                          fill="var(--color-muted-text)"
                          stroke="var(--color-page-background)"
                          strokeWidth={3}
                          paintOrder="stroke"
                        >
                          {trunc(edge.label, edge.kind === "advance" ? 14 : 34)}
                        </text>
                      )}
                    </g>
                  );
                })}

                {layout.phases.map((phase) => {
                  const def = definition.phases[phase.index];
                  const isSelected = selected === phase.path;
                  const highlighted = highlightPhaseKey === phase.key;
                  const raci = Object.entries(def?.raci ?? {})
                    .map(
                      ([role, letter]) =>
                        `${definition.roles?.find((r) => r.key === role)?.label ?? role} ${letter}`,
                    )
                    .join(" · ");
                  return (
                    <g key={phase.path}>
                      <g
                        className={styles.node}
                        role="button"
                        tabIndex={0}
                        data-topic-id={phase.path}
                        data-path={phase.path}
                        aria-label={`Phase ${phase.index + 1}: ${phase.label}`}
                        aria-pressed={isSelected}
                        onClick={() => select(phase.path)}
                        onKeyDown={keyHandler(phase.path)}
                      >
                        <rect
                          className={styles.focusRing}
                          x={phase.x}
                          y={phase.y}
                          width={phase.width}
                          height={phase.height}
                          rx={8}
                          fill="var(--color-white)"
                          stroke={
                            isSelected || highlighted
                              ? "var(--color-brand-orange)"
                              : "var(--color-brand-dark-blue)"
                          }
                          strokeWidth={isSelected || highlighted ? 3 : 1.5}
                        />
                        <path
                          d={`M ${phase.x} ${phase.y + phase.headerHeight} V ${phase.y + 8} Q ${phase.x} ${phase.y} ${phase.x + 8} ${phase.y} H ${phase.x + phase.width - 8} Q ${phase.x + phase.width} ${phase.y} ${phase.x + phase.width} ${phase.y + 8} V ${phase.y + phase.headerHeight} Z`}
                          fill="color-mix(in srgb, var(--color-brand-dark-blue) 12%, var(--color-white))"
                        />
                        <text
                          x={phase.x + 12}
                          y={phase.y + (showRaci ? 20 : 29)}
                          fontSize={14}
                          fontWeight={700}
                          fill="var(--color-brand-dark-blue)"
                        >
                          {phase.index + 1}. {trunc(phase.label, 24)}
                        </text>
                        {showRaci && (
                          <text
                            x={phase.x + 12}
                            y={phase.y + 38}
                            fontSize={10}
                            fill="var(--color-muted-text)"
                          >
                            {raci ? trunc(raci, 40) : "No RACI"}
                          </text>
                        )}
                      </g>
                      {phase.steps.map((step, k) => {
                        const stepDef = def?.steps?.[k];
                        const stepSelected = selected === step.path;
                        const ok = applies(step.path);
                        return (
                          <g
                            key={step.path}
                            className={styles.node}
                            role="button"
                            tabIndex={0}
                            data-topic-id={step.path}
                            data-path={step.path}
                            aria-label={`Step ${k + 1} of ${phase.label}: ${step.label}${step.badge ? `, path ${step.badge}` : ""}`}
                            aria-pressed={stepSelected}
                            opacity={ok ? 1 : 0.3}
                            onClick={() => select(step.path)}
                            onKeyDown={keyHandler(step.path)}
                          >
                            <rect
                              className={styles.focusRing}
                              x={step.x}
                              y={step.y + 2}
                              width={step.width - 14}
                              height={step.height - 4}
                              rx={4}
                              fill={
                                stepSelected
                                  ? "color-mix(in srgb, var(--color-brand-orange) 18%, var(--color-white))"
                                  : "var(--color-page-background)"
                              }
                              stroke="var(--color-border)"
                            />
                            <text
                              x={step.x + 8}
                              y={step.y + 20}
                              fontSize={12}
                              fill="var(--color-dark-text)"
                            >
                              {trunc(step.label, 28)}
                            </text>
                            {step.badge && stepDef && (
                              <g>
                                <rect
                                  x={step.x + 8}
                                  y={step.y + 25}
                                  width={Math.min(
                                    190,
                                    30 + step.badge.length * 5.4,
                                  )}
                                  height={14}
                                  rx={7}
                                  fill="color-mix(in srgb, var(--color-brand-bright-blue) 20%, var(--color-white))"
                                />
                                <text
                                  x={step.x + 14}
                                  y={step.y + 35}
                                  fontSize={10}
                                  fill="var(--color-brand-dark-blue)"
                                >
                                  Path: {trunc(step.badge, 26)}
                                </text>
                              </g>
                            )}
                          </g>
                        );
                      })}
                    </g>
                  );
                })}

                {layout.checkpoints.map((c) => {
                  const ok = applies(c.path);
                  const isSelected = selected === c.path;
                  return (
                    <g
                      key={c.path}
                      className={styles.node}
                      role="button"
                      tabIndex={0}
                      data-topic-id={c.path}
                      data-path={c.path}
                      aria-label={cpAria(c)}
                      aria-pressed={isSelected}
                      opacity={ok ? 1 : 0.3}
                      onClick={() => select(c.path)}
                      onKeyDown={keyHandler(c.path)}
                    >
                      <title>{c.label}</title>
                      {isSelected && (
                        <circle
                          cx={c.x}
                          cy={c.y}
                          r={c.size * 0.8}
                          fill="none"
                          stroke="var(--color-brand-orange)"
                          strokeWidth={3}
                        />
                      )}
                      <Diamond rule={c.rule} x={c.x} y={c.y} size={c.size} />
                      {c.placement === "phase_end" && (
                        <text
                          x={c.x}
                          y={c.y - c.size / 2 - 6}
                          textAnchor="middle"
                          fontSize={10}
                          fill="var(--color-dark-text)"
                        >
                          {trunc(c.label, 22)}
                        </text>
                      )}
                      {c.badge && (
                        <text
                          x={
                            c.placement === "after_step"
                              ? c.x + c.size / 2 + 4
                              : c.x
                          }
                          y={
                            c.placement === "after_step"
                              ? c.y + 3
                              : c.y + c.size / 2 + 12
                          }
                          textAnchor={
                            c.placement === "after_step" ? "start" : "middle"
                          }
                          fontSize={10}
                          fill="var(--color-brand-dark-blue)"
                        >
                          Path: {trunc(c.badge, 18)}
                        </text>
                      )}
                    </g>
                  );
                })}

                {layout.endStates.map((e) => {
                  const isSelected = selected === e.path;
                  const done = e.kind === "completed";
                  return (
                    <g
                      key={e.path}
                      className={styles.node}
                      role="button"
                      tabIndex={0}
                      data-topic-id={e.path}
                      data-path={e.path}
                      aria-label={`End state ${e.label}, ${e.kind}`}
                      aria-pressed={isSelected}
                      onClick={() => select(e.path)}
                      onKeyDown={keyHandler(e.path)}
                    >
                      <rect
                        className={styles.focusRing}
                        x={e.x}
                        y={e.y}
                        width={e.width}
                        height={e.height}
                        rx={e.height / 2}
                        fill="var(--color-white)"
                        stroke={
                          isSelected
                            ? "var(--color-brand-orange)"
                            : done
                              ? "var(--color-brand-green)"
                              : "var(--color-status-backlog)"
                        }
                        strokeWidth={isSelected ? 3 : 2}
                        strokeDasharray={done ? undefined : "5 3"}
                      />
                      <text
                        x={e.x + e.width / 2}
                        y={e.y + e.height / 2 + 4}
                        textAnchor="middle"
                        fontSize={13}
                        fontWeight={700}
                        fill="var(--color-dark-text)"
                      >
                        {trunc(e.label, 20)}
                      </text>
                    </g>
                  );
                })}
              </g>
            </g>
          </svg>
        </div>
        {!compact && (
          <MethodDetailPanel
            definition={definition}
            resolved={resolved}
            bindings={bindings}
            applies={selectedApplies}
          />
        )}
      </div>

      <ul className={styles.legend} aria-label="Legend">
        {RULE_ORDER.map((rule) => (
          <li key={rule}>
            <svg width={22} height={22} aria-hidden="true">
              <Diamond rule={rule} x={11} y={11} size={18} />
            </svg>
            {RULE_LABELS[rule]}
          </li>
        ))}
        <li>
          <svg width={30} height={10} aria-hidden="true">
            <path
              d="M 0 5 H 28"
              stroke="var(--color-brand-orange)"
              strokeDasharray="6 4"
              strokeWidth={2}
            />
          </svg>
          Return to an earlier phase
        </li>
      </ul>

      <details className={styles.outline}>
        <summary>Outline of the process</summary>
        <ol>
          {definition.phases.map((phase) => (
            <li key={phase.key}>
              {phase.label}
              <ul>
                {(phase.steps ?? []).map((step) => {
                  const named = step.paths
                    ?.map((p) => pathMap.get(p)?.label ?? p)
                    .join(", ");
                  return (
                    <li key={step.key}>
                      Step: {step.label}
                      {named ? ` (path: ${named})` : ""}
                    </li>
                  );
                })}
                {(phase.checkpoints ?? []).map((c) => {
                  const named = c.paths
                    ?.map((p) => pathMap.get(p)?.label ?? p)
                    .join(", ");
                  const where =
                    typeof c.position === "object"
                      ? `after step ${phase.steps?.find((s) => s.key === (c.position as { after_step: string }).after_step)?.label ?? ""}`
                      : "end of phase";
                  return (
                    <li key={c.key}>
                      Checkpoint: {c.label} ({RULE_LABELS[c.rule]}, {where})
                      {named ? ` (path: ${named})` : ""}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
