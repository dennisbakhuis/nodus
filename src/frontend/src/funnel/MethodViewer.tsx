import {
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from "react";
import { usePanZoom } from "../tree/usePanZoom";
import { Button } from "../shared/Button";
import { Select } from "../shared/Select";
import { MethodDetailPanel, resolvePath } from "./MethodDetailPanel";
import {
  RULE_LABELS,
  elementApplies,
  layoutMethod,
  pathIndex,
  type EdgeKind,
  type LayoutCheckpoint,
  type LayoutEdge,
  type MethodLayout,
  type Point,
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

const MIN_READABLE_SCALE = 0.55;
const MAX_FIT_SCALE = 1.25;
const FIT_PADDING = 48;
const CHAR_WIDTH = 6.4;

const layoutIds = new WeakMap<MethodLayout, number>();
let nextLayoutId = 1;

function layoutId(layout: MethodLayout): number {
  let id = layoutIds.get(layout);
  if (id === undefined) {
    id = nextLayoutId++;
    layoutIds.set(layout, id);
  }
  return id;
}

function trunc(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function fitChars(width: number, padding = 16): number {
  return Math.max(6, Math.floor((width - padding) / CHAR_WIDTH));
}

function wrapLines(text: string, max: number, maxLines: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/)) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= max || !current) current = next;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  const kept = lines.slice(0, maxLines);
  if (lines.length > maxLines) {
    kept[maxLines - 1] = trunc(`${kept[maxLines - 1]} ${lines[maxLines]}`, max);
  }
  return kept.map((line) => trunc(line, max));
}

function edgePath(edge: LayoutEdge): string {
  const p = edge.points.filter(
    (q, i, all) => i === 0 || q.x !== all[i - 1]?.x || q.y !== all[i - 1]?.y,
  );
  const first = p[0];
  if (!first) return "";
  const radius = 8;
  let d = `M ${first.x} ${first.y}`;
  for (let i = 1; i < p.length; i += 1) {
    const prev = p[i - 1] as Point;
    const here = p[i] as Point;
    const next = p[i + 1];
    if (!next) {
      d += ` L ${here.x} ${here.y}`;
      break;
    }
    const lenIn = Math.hypot(here.x - prev.x, here.y - prev.y);
    const lenOut = Math.hypot(next.x - here.x, next.y - here.y);
    const r = Math.min(radius, lenIn / 2, lenOut / 2);
    const ax = here.x - ((here.x - prev.x) / lenIn) * r;
    const ay = here.y - ((here.y - prev.y) / lenIn) * r;
    const bx = here.x + ((next.x - here.x) / lenOut) * r;
    const by = here.y + ((next.y - here.y) / lenOut) * r;
    d += ` L ${ax} ${ay} Q ${here.x} ${here.y} ${bx} ${by}`;
  }
  return d;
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
 *     Chosen path per path group; hides the path pickers and dims the
 *     branches of the other paths.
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
  const [size, setSize] = useState({ width: 0, height: 0 });
  const selected = selectedPath !== undefined ? selectedPath : ownSelected;
  const activePaths = paths ?? pickedPaths;
  const selection = { track: track || null, paths: activePaths };

  const canvasHeight = compact
    ? Math.min(460, Math.max(320, Math.round(layout.height * 0.62) + 90))
    : Math.min(560, Math.max(420, Math.round(layout.height * 0.7) + 100));

  const fit = useMemo(() => {
    const { width, height } = size;
    if (!width || !height) {
      return {
        x: 0,
        y: layout.top,
        width: layout.width,
        height: layout.height,
      };
    }
    const natural = Math.min(
      (width - FIT_PADDING * 2) / layout.width,
      (height - FIT_PADDING * 2) / layout.height,
    );
    const scale = Math.min(
      MAX_FIT_SCALE,
      Math.max(MIN_READABLE_SCALE, natural),
    );
    const w = (width - FIT_PADDING * 2) / scale;
    const h = (height - FIT_PADDING * 2) / scale;
    return {
      x: w >= layout.width ? (layout.width - w) / 2 : 0,
      y: h >= layout.height ? layout.top + (layout.height - h) / 2 : layout.top,
      width: w,
      height: h,
    };
  }, [size, layout]);

  const fitKey = `${definition.meta.key}:${layoutId(layout)}:${size.width}x${size.height}`;
  const { wrapperRef, rootGRef, contentGRef, isDragging, controls } =
    usePanZoom({ fitKey });

  useLayoutEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const next = {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      setSize((prev) =>
        prev.width === next.width && prev.height === next.height ? prev : next,
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [wrapperRef]);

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
  const pathActive = (pathKey: string): boolean => {
    const info = pathMap.get(pathKey);
    const pick = info ? activePaths[info.groupKey] : undefined;
    return !pick || pick === pathKey;
  };

  const groups = definition.path_groups ?? [];
  const tracks = definition.tracks ?? [];
  const padding = 400;
  const bounds = {
    x: -padding,
    y: layout.top - padding,
    width: layout.width + padding * 2,
    height: layout.height + padding * 2,
  };

  const markerId = (kind: EdgeKind) => `${uid}-arrow-${kind}`;
  const cpByPath = new Map(layout.checkpoints.map((c) => [c.path, c]));

  const cpAria = (c: LayoutCheckpoint) =>
    `Checkpoint ${c.label}, ${RULE_LABELS[c.rule]}${c.badge ? `, path ${c.badge}` : ""}`;

  const selectStyle = { width: "auto", minWidth: 160 } as const;
  const rail = "var(--color-brand-bright-blue)";

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        {tracks.length > 0 && (
          <Select
            label="Track"
            value={track}
            style={selectStyle}
            onChange={(e) => setTrack(e.target.value)}
            options={[
              { value: "", label: "All tracks" },
              ...tracks.map((t) => ({ value: t.key, label: t.label })),
            ]}
          />
        )}
        {paths === undefined &&
          groups.map((group) => (
            <Select
              key={group.key}
              label={group.label}
              value={pickedPaths[group.key] ?? ""}
              style={selectStyle}
              onChange={(e) => {
                const next = { ...pickedPaths };
                if (e.target.value) next[group.key] = e.target.value;
                else delete next[group.key];
                setPickedPaths(next);
              }}
              options={[
                { value: "", label: "All paths" },
                ...group.paths.map((p) => ({ value: p.key, label: p.label })),
              ]}
            />
          ))}
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={showRaci}
            onChange={(e) => setShowRaci(e.target.checked)}
          />
          Show RACI
        </label>
        <div className={styles.spacer} />
        <Button variant="secondary" size="sm" onClick={() => controls.reset()}>
          Fit to view
        </Button>
      </div>

      <div className={styles.main}>
        <div
          ref={wrapperRef}
          className={styles.canvas}
          style={{
            height: canvasHeight,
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
              <g ref={contentGRef} aria-hidden="true" pointerEvents="none">
                <rect
                  x={fit.x}
                  y={fit.y}
                  width={fit.width}
                  height={fit.height}
                  fill="none"
                />
              </g>
              <g>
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
                      y={g.y + g.height / 2 + 5}
                      textAnchor="middle"
                      fontSize={14}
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
                  const dim = edge.setsPath
                    ? !pathActive(edge.setsPath)
                    : source
                      ? !applies(source.path)
                      : false;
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
                          y={
                            edge.kind === "advance" || edge.kind === "complete"
                              ? edge.labelAt.y - 5
                              : edge.labelAt.y + 4
                          }
                          textAnchor="middle"
                          fontSize={11}
                          fontWeight={edge.kind === "advance" ? 600 : 400}
                          fill="var(--color-dark-text)"
                          stroke="var(--color-page-background)"
                          strokeWidth={5}
                          paintOrder="stroke"
                        >
                          {trunc(edge.label, edge.kind === "advance" ? 12 : 40)}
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
                          y={phase.y + (showRaci ? 21 : 30)}
                          fontSize={15}
                          fontWeight={700}
                          fill="var(--color-brand-dark-blue)"
                        >
                          {phase.index + 1}.{" "}
                          {trunc(phase.label, fitChars(phase.width, 24) - 2)}
                        </text>
                        {showRaci && (
                          <text
                            x={phase.x + 12}
                            y={phase.y + 38}
                            fontSize={11}
                            fill="var(--color-muted-text)"
                          >
                            {raci
                              ? trunc(raci, fitChars(phase.width, 24) + 4)
                              : "No RACI"}
                          </text>
                        )}
                      </g>

                      {phase.branches.map((branch) => {
                        const first = branch.lanes[0];
                        const last = branch.lanes[branch.lanes.length - 1];
                        if (!first || !last) return null;
                        const left = first.x + first.width / 2;
                        const right = last.x + last.width / 2;
                        const mid = (left + right) / 2;
                        return (
                          <g
                            key={`${branch.groupKey}-${branch.y}`}
                            role="group"
                            aria-label={`Branches by ${branch.groupLabel}`}
                          >
                            <path
                              d={`M ${mid} ${branch.y} V ${branch.forkY} M ${left} ${branch.forkY} H ${right} M ${mid} ${branch.joinY} V ${branch.y + branch.height} M ${left} ${branch.joinY} H ${right}`}
                              stroke={rail}
                              strokeWidth={1.6}
                              fill="none"
                            />
                            {branch.lanes.map((lane) => {
                              const cx = lane.x + lane.width / 2;
                              return (
                                <g
                                  key={lane.pathKey}
                                  opacity={pathActive(lane.pathKey) ? 1 : 0.3}
                                  role="group"
                                  aria-label={`Path ${lane.label}`}
                                >
                                  <path
                                    d={`M ${cx} ${branch.forkY} V ${lane.y} M ${cx} ${lane.y + lane.height} V ${branch.joinY}`}
                                    stroke={rail}
                                    strokeWidth={1.6}
                                    fill="none"
                                  />
                                  <rect
                                    x={lane.x - 2}
                                    y={lane.y}
                                    width={lane.width + 4}
                                    height={lane.height}
                                    rx={6}
                                    fill="color-mix(in srgb, var(--color-brand-bright-blue) 7%, var(--color-white))"
                                    stroke={rail}
                                    strokeDasharray="4 3"
                                  />
                                  <text
                                    x={cx}
                                    y={lane.y + 15}
                                    textAnchor="middle"
                                    fontSize={12}
                                    fontWeight={700}
                                    fill="var(--color-brand-dark-blue)"
                                  >
                                    {trunc(lane.label, fitChars(lane.width, 8))}
                                  </text>
                                </g>
                              );
                            })}
                          </g>
                        );
                      })}

                      {phase.steps.map((step, k) => {
                        const stepDef = def?.steps?.[k];
                        const stepSelected = selected === step.path;
                        const ok = applies(step.path);
                        const chip = Boolean(
                          step.badge && stepDef && !step.lane,
                        );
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
                            <title>{step.label}</title>
                            <rect
                              className={styles.focusRing}
                              x={step.x}
                              y={step.y + 2}
                              width={step.width}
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
                              y={
                                chip
                                  ? step.y + 20
                                  : step.y + step.height / 2 + 4.5
                              }
                              fontSize={12.5}
                              fill="var(--color-dark-text)"
                            >
                              {trunc(step.label, fitChars(step.width))}
                            </text>
                            {chip && step.badge && (
                              <g>
                                <rect
                                  x={step.x + 8}
                                  y={step.y + 26}
                                  width={Math.min(
                                    step.width - 16,
                                    30 + step.badge.length * 5.6,
                                  )}
                                  height={15}
                                  rx={7.5}
                                  fill="color-mix(in srgb, var(--color-brand-bright-blue) 20%, var(--color-white))"
                                />
                                <text
                                  x={step.x + 14}
                                  y={step.y + 37}
                                  fontSize={11}
                                  fill="var(--color-brand-dark-blue)"
                                >
                                  Path:{" "}
                                  {trunc(step.badge, fitChars(step.width, 56))}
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
                  const lines =
                    c.placement === "phase_end"
                      ? wrapLines(c.label, 14, 2)
                      : [];
                  const chipLine = c.badge
                    ? `Path: ${trunc(c.badge, 12)}`
                    : null;
                  const allLines = chipLine ? [chipLine, ...lines] : lines;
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
                      {c.placement === "phase_end" &&
                        allLines.map((line, n) => (
                          <text
                            key={`${line}-${n}`}
                            x={c.x}
                            y={
                              c.y -
                              c.size / 2 -
                              7 -
                              (allLines.length - 1 - n) * 13
                            }
                            textAnchor="middle"
                            fontSize={11}
                            fontWeight={chipLine && n === 0 ? 400 : 600}
                            fill="var(--color-dark-text)"
                          >
                            {line}
                          </text>
                        ))}
                      {c.placement === "after_step" && chipLine && (
                        <text
                          x={c.x}
                          y={c.y - c.size / 2 - 4}
                          textAnchor="middle"
                          fontSize={11}
                          fill="var(--color-brand-dark-blue)"
                          stroke="var(--color-white)"
                          strokeWidth={4}
                          paintOrder="stroke"
                        >
                          {chipLine}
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
                        y={e.y + e.height / 2 + 5}
                        textAnchor="middle"
                        fontSize={14}
                        fontWeight={700}
                        fill="var(--color-dark-text)"
                      >
                        {trunc(e.label, fitChars(e.width, 16))}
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
            className={styles.panel}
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
