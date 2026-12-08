import {
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from "react";
import { usePanZoom } from "../tree/usePanZoom";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { CheckpointDiamond } from "./CheckpointGlyph";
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
  currentPhaseKey?: string;
  compact?: boolean;
  paths?: Record<string, string>;
  track?: string | null;
};

const EDGE_STYLE: Record<
  EdgeKind,
  { stroke: string; dash?: string; width: number }
> = {
  advance: { stroke: "var(--data-process-line)", width: 1.5 },
  return: { stroke: "var(--data-process-return)", dash: "6 4", width: 1.5 },
  stop: { stroke: "var(--data-process-stop)", dash: "3 4", width: 1.25 },
  complete: { stroke: "var(--data-process-complete)", width: 1.5 },
};

const RULE_ORDER: CheckpointRule[] = [
  "authority_decides",
  "team_records",
  "auto_if_safe",
  "objection_window",
];

const MIN_READABLE_SCALE = 0.92;
const MAX_FIT_SCALE = 1.25;
const FIT_PADDING = 48;
const CHAR_WIDTH = 6.4;
const ZOOM_STEP = 1.25;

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
 * currentPhaseKey
 *     Phase the project is in: its header is filled with the brand colour,
 *     and earlier phases are marked as done.
 * compact
 *     Hide the details panel, for embedding.
 * paths
 *     Chosen path per path group; hides the path pickers and dims the
 *     branches of the other paths.
 * track
 *     Track to preselect in the track picker, for example the project's
 *     track; the reader can still pick another one.
 */
export function MethodViewer({
  definition,
  bindings,
  selectedPath,
  onSelect,
  highlightPhaseKey,
  currentPhaseKey,
  compact = false,
  paths,
  track: initialTrack,
}: MethodViewerProps) {
  const uid = useId().replace(/:/g, "");
  const layout = useMemo(() => layoutMethod(definition), [definition]);
  const pathMap = useMemo(() => pathIndex(definition), [definition]);
  const [ownSelected, setOwnSelected] = useState<string | null>(null);
  const [track, setTrack] = useState(
    initialTrack &&
      (definition.tracks ?? []).some((t) => t.key === initialTrack)
      ? initialTrack
      : "",
  );
  const [pickedPaths, setPickedPaths] = useState<Record<string, string>>({});
  const [showRaci, setShowRaci] = useState(false);
  const [showExits, setShowExits] = useState(false);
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
    usePanZoom({ fitKey, wheelNeedsModifier: true });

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

  const currentIndex = currentPhaseKey
    ? definition.phases.findIndex((p) => p.key === currentPhaseKey)
    : -1;

  const markerId = (kind: EdgeKind) => `${uid}-arrow-${kind}`;
  const cpByPath = new Map(layout.checkpoints.map((c) => [c.path, c]));
  const visibleEdges = layout.edges.filter(
    (edge) => showExits || (edge.kind !== "stop" && edge.kind !== "return"),
  );
  const edgeDim = (edge: LayoutEdge): boolean => {
    const source = cpByPath.get(edge.from);
    if (edge.setsPath) return !pathActive(edge.setsPath);
    return source ? !applies(source.path) : false;
  };

  const cpAria = (c: LayoutCheckpoint) =>
    `Checkpoint ${c.label}, ${RULE_LABELS[c.rule]}${c.badge ? `, route ${c.badge}` : ""}`;

  const selectStyle = {
    width: "auto",
    minWidth: 160,
    height: "var(--control-sm)",
    fontSize: "var(--font-size-sm)",
  } as const;
  const rail = "var(--data-process-line)";
  const selectedStroke = "var(--brand-link)";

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
                { value: "", label: "All routes" },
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
        {!compact && (
          <label className={styles.checkbox}>
            <input
              type="checkbox"
              checked={showExits}
              onChange={(e) => setShowExits(e.target.checked)}
            />
            Show exits and returns
          </label>
        )}
        <div className={styles.spacer} />
        <div className={styles.zoomGroup} role="group" aria-label="Zoom">
          <button
            type="button"
            className="nd-icon-btn"
            aria-label="Zoom out"
            onClick={() => controls.zoomBy(1 / ZOOM_STEP)}
          >
            <Icon name="minus" />
          </button>
          <button
            type="button"
            className="nd-icon-btn"
            aria-label="Zoom in"
            onClick={() => controls.zoomBy(ZOOM_STEP)}
          >
            <Icon name="plus" />
          </button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => controls.reset()}
          >
            Fit to view
          </Button>
        </div>
      </div>

      <div className={styles.main}>
        <div className={styles.stage}>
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
                  fill="var(--neutral-page)"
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
                        fill="var(--neutral-tint)"
                      />
                      <text
                        x={g.x + g.width / 2}
                        y={g.y + g.height / 2 + 4.5}
                        textAnchor="middle"
                        fontSize={13}
                        fontWeight={500}
                        fill="var(--neutral-ink-muted)"
                      >
                        {g.label}
                      </text>
                    </g>
                  ))}

                  {visibleEdges.map((edge) => (
                    <g key={edge.id} opacity={edgeDim(edge) ? 0.25 : 1}>
                      <path
                        d={edgePath(edge)}
                        fill="none"
                        stroke={EDGE_STYLE[edge.kind].stroke}
                        strokeWidth={EDGE_STYLE[edge.kind].width}
                        strokeDasharray={EDGE_STYLE[edge.kind].dash}
                        markerEnd={`url(#${markerId(edge.kind)})`}
                      />
                    </g>
                  ))}
                  {visibleEdges.map((edge) => {
                    if (!edge.label) return null;
                    const above =
                      edge.kind === "advance" || edge.kind === "complete";
                    const lines = wrapLines(edge.label, above ? 14 : 24, 2);
                    const widest = Math.max(...lines.map((l) => l.length));
                    const boxWidth = widest * 6.6 + 10;
                    const boxHeight = lines.length * 14 + 4;
                    const centreY = above
                      ? edge.labelAt.y - 5 - boxHeight / 2 + 2
                      : edge.labelAt.y;
                    const firstBaseline = centreY - boxHeight / 2 + 14 - 1;
                    return (
                      <g
                        key={`${edge.id}-label`}
                        opacity={edgeDim(edge) ? 0.25 : 1}
                      >
                        <rect
                          x={edge.labelAt.x - boxWidth / 2}
                          y={centreY - boxHeight / 2}
                          width={boxWidth}
                          height={boxHeight}
                          rx={4}
                          fill="var(--neutral-page)"
                          data-testid="edge-label-backing"
                        />
                        <text
                          x={edge.labelAt.x}
                          textAnchor="middle"
                          fontSize={12}
                          fontWeight={edge.kind === "advance" ? 600 : 400}
                          fill="var(--neutral-ink)"
                        >
                          {lines.map((line, n) => (
                            <tspan
                              key={`${line}-${n}`}
                              x={edge.labelAt.x}
                              y={firstBaseline + n * 14}
                            >
                              {line}
                            </tspan>
                          ))}
                        </text>
                      </g>
                    );
                  })}

                  {layout.phases.map((phase) => {
                    const def = definition.phases[phase.index];
                    const isSelected = selected === phase.path;
                    const highlighted = highlightPhaseKey === phase.key;
                    const isCurrent = currentIndex === phase.index;
                    const isDone = currentIndex > phase.index;
                    const phaseLabelLines = showRaci
                      ? [trunc(phase.label, fitChars(phase.width, 40))]
                      : wrapLines(phase.label, fitChars(phase.width, 40), 2);
                    const raci = Object.entries(def?.raci ?? {})
                      .map(
                        ([role, letter]) =>
                          `${definition.roles?.find((r) => r.key === role)?.label ?? role} ${letter}`,
                      )
                      .join(", ");
                    return (
                      <g key={phase.path}>
                        <g
                          className={styles.node}
                          role="button"
                          tabIndex={0}
                          data-topic-id={phase.path}
                          data-path={phase.path}
                          aria-label={`Phase ${phase.index + 1}: ${phase.label}${isCurrent ? " (current)" : isDone ? " (done)" : ""}`}
                          aria-current={isCurrent ? "step" : undefined}
                          data-state={
                            isCurrent ? "current" : isDone ? "done" : undefined
                          }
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
                            rx={6}
                            fill="var(--neutral-page)"
                            stroke={
                              isSelected || highlighted
                                ? selectedStroke
                                : isCurrent
                                  ? "var(--brand-primary)"
                                  : isDone
                                    ? "var(--neutral-ink)"
                                    : "var(--data-process-frame)"
                            }
                            strokeWidth={
                              isSelected || highlighted
                                ? 3
                                : isCurrent
                                  ? 2
                                  : isDone
                                    ? 1.5
                                    : 1
                            }
                          />
                          <path
                            d={`M ${phase.x} ${phase.y + phase.headerHeight} V ${phase.y + 6} Q ${phase.x} ${phase.y} ${phase.x + 6} ${phase.y} H ${phase.x + phase.width - 6} Q ${phase.x + phase.width} ${phase.y} ${phase.x + phase.width} ${phase.y + 6} V ${phase.y + phase.headerHeight} Z`}
                            fill={
                              isCurrent
                                ? "var(--brand-primary)"
                                : "var(--neutral-tint)"
                            }
                          />
                          {isDone && (
                            <path
                              d={`M ${phase.x + 12} ${phase.y + (showRaci || phaseLabelLines.length > 1 ? 16.5 : 25.5)} l 3.5 3.5 l 6 -7`}
                              fill="none"
                              stroke="var(--neutral-ink)"
                              strokeWidth={1.75}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          )}
                          <text
                            fontSize={15}
                            fontWeight={600}
                            fill={
                              isCurrent
                                ? "var(--brand-on-primary)"
                                : "var(--neutral-ink)"
                            }
                          >
                            {phaseLabelLines.map((line, n) => (
                              <tspan
                                key={`${line}-${n}`}
                                x={phase.x + (isDone && n === 0 ? 28 : 12)}
                                y={
                                  phase.y +
                                  (showRaci
                                    ? 21
                                    : phaseLabelLines.length > 1
                                      ? 21 + n * 17
                                      : 30)
                                }
                              >
                                {n === 0 ? `${phase.index + 1}. ${line}` : line}
                              </tspan>
                            ))}
                          </text>
                          {showRaci && (
                            <text
                              x={phase.x + 12}
                              y={phase.y + 38}
                              fontSize={12}
                              fill={
                                isCurrent
                                  ? "var(--brand-on-primary)"
                                  : "var(--neutral-ink-muted)"
                              }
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
                                strokeWidth={1.25}
                                fill="none"
                              />
                              {branch.lanes.map((lane) => {
                                const cx = lane.x + lane.width / 2;
                                return (
                                  <g
                                    key={lane.pathKey}
                                    opacity={pathActive(lane.pathKey) ? 1 : 0.3}
                                    role="group"
                                    aria-label={`Route ${lane.label}`}
                                  >
                                    <path
                                      d={`M ${cx} ${branch.forkY} V ${lane.y} M ${cx} ${lane.y + lane.height} V ${branch.joinY}`}
                                      stroke={rail}
                                      strokeWidth={1.25}
                                      fill="none"
                                    />
                                    <rect
                                      x={lane.x - 2}
                                      y={lane.y}
                                      width={lane.width + 4}
                                      height={lane.height}
                                      rx={4}
                                      fill="var(--neutral-tint)"
                                      stroke="var(--data-process-frame)"
                                      strokeDasharray="4 3"
                                    />
                                    <text
                                      x={cx}
                                      y={lane.y + 15}
                                      textAnchor="middle"
                                      fontSize={12}
                                      fontWeight={600}
                                      fill="var(--neutral-ink-muted)"
                                    >
                                      {trunc(
                                        lane.label,
                                        fitChars(lane.width, 8),
                                      )}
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
                          const stepLines = wrapLines(
                            step.label,
                            fitChars(step.width),
                            2,
                          );
                          return (
                            <g
                              key={step.path}
                              className={styles.node}
                              role="button"
                              tabIndex={0}
                              data-topic-id={step.path}
                              data-path={step.path}
                              aria-label={`Step ${k + 1} of ${phase.label}: ${step.label}${step.badge ? `, route ${step.badge}` : ""}`}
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
                                    ? "var(--brand-primary-soft)"
                                    : "var(--neutral-page)"
                                }
                                stroke={
                                  stepSelected
                                    ? selectedStroke
                                    : "var(--neutral-hairline)"
                                }
                                strokeWidth={stepSelected ? 2 : 1}
                              />
                              <text fontSize={12.5} fill="var(--neutral-ink)">
                                {stepLines.map((line, n) => (
                                  <tspan
                                    key={`${line}-${n}`}
                                    x={step.x + 8}
                                    y={
                                      (chip
                                        ? step.y + 18
                                        : step.y +
                                          step.height / 2 +
                                          4.5 -
                                          (stepLines.length - 1) * 7) +
                                      n * 14
                                    }
                                  >
                                    {line}
                                  </tspan>
                                ))}
                              </text>
                              {chip && step.badge && (
                                <g>
                                  <rect
                                    x={step.x + 8}
                                    y={step.y + step.height - 22}
                                    width={Math.min(
                                      step.width - 16,
                                      30 + step.badge.length * 5.6,
                                    )}
                                    height={15}
                                    rx={3}
                                    fill="var(--neutral-tint)"
                                  />
                                  <text
                                    x={step.x + 14}
                                    y={step.y + step.height - 10}
                                    fontSize={12}
                                    fill="var(--neutral-ink-muted)"
                                  >
                                    Route:{" "}
                                    {trunc(
                                      step.badge,
                                      fitChars(step.width, 56),
                                    )}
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
                      ? `Route: ${trunc(c.badge, 12)}`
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
                            stroke={selectedStroke}
                            strokeWidth={3}
                          />
                        )}
                        <CheckpointDiamond
                          className={styles.focusRing}
                          rule={c.rule}
                          x={c.x}
                          y={c.y}
                          size={c.size}
                        />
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
                              fontSize={12}
                              fontWeight={chipLine && n === 0 ? 400 : 600}
                              fill="var(--neutral-ink)"
                            >
                              {line}
                            </text>
                          ))}
                        {c.placement === "after_step" && chipLine && (
                          <text
                            x={c.x}
                            y={c.y - c.size / 2 - 4}
                            textAnchor="middle"
                            fontSize={12}
                            fill="var(--neutral-ink-muted)"
                            stroke="var(--neutral-page)"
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
                    const endLines = wrapLines(
                      e.label,
                      fitChars(e.width, 16),
                      2,
                    );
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
                          rx={6}
                          fill="var(--neutral-page)"
                          stroke={
                            isSelected
                              ? selectedStroke
                              : done
                                ? "var(--data-process-complete)"
                                : "var(--data-process-stop)"
                          }
                          strokeWidth={isSelected ? 3 : 1.5}
                          strokeDasharray={done ? undefined : "5 3"}
                        />
                        <text
                          textAnchor="middle"
                          fontSize={endLines.length > 1 ? 12 : 14}
                          fontWeight={600}
                          fill="var(--neutral-ink)"
                        >
                          {endLines.map((line, n) => (
                            <tspan
                              key={`${line}-${n}`}
                              x={e.x + e.width / 2}
                              y={
                                e.y +
                                e.height / 2 +
                                (endLines.length > 1 ? 4 - 7 + n * 14 : 5)
                              }
                            >
                              {line}
                            </tspan>
                          ))}
                        </text>
                      </g>
                    );
                  })}
                </g>
              </g>
            </svg>
          </div>
          <p className={styles.hint}>Hold Ctrl or Cmd to zoom</p>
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
              <CheckpointDiamond rule={rule} x={11} y={11} size={18} />
            </svg>
            {RULE_LABELS[rule]}
          </li>
        ))}
        {currentIndex >= 0 && (
          <li>
            <svg width={18} height={14} aria-hidden="true">
              <rect
                x={1}
                y={1}
                width={16}
                height={12}
                rx={2}
                fill="var(--brand-primary)"
              />
            </svg>
            Current phase
          </li>
        )}
        {currentIndex > 0 && (
          <li>
            <svg width={18} height={14} aria-hidden="true">
              <rect
                x={1}
                y={1}
                width={16}
                height={12}
                rx={2}
                fill="var(--neutral-page)"
                stroke="var(--neutral-ink)"
                strokeWidth={1.5}
              />
              <path
                d="M 5.5 7 l 2.5 2.5 l 4.5 -5"
                fill="none"
                stroke="var(--neutral-ink)"
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Phase done
          </li>
        )}
        {showExits && (
          <li>
            <svg width={30} height={10} aria-hidden="true">
              <path
                d="M 0 5 H 28"
                stroke="var(--data-process-return)"
                strokeDasharray="6 4"
                strokeWidth={1.5}
              />
            </svg>
            Return to an earlier phase
          </li>
        )}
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
                      {named ? ` (route: ${named})` : ""}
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
                      {named ? ` (route: ${named})` : ""}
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
