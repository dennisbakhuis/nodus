/**
 * SVG renderer for both tree modes and both layout shapes.
 *
 * The renderer knows nothing about hierarchy: it draws a `TreeLayout`, whose
 * nodes carry plain coordinates and whose links carry finished path strings.
 * That is what lets the columnar and radial layouts share every behaviour
 * around them — pan, zoom, fit, selection, the detail panel.
 *
 * The column caption rail is HTML positioned outside the zoom group, not
 * `<text>` inside it: captions must stay pinned and legible while a tall
 * column is panned, and in-SVG text at minimum zoom is unreadable. It tracks
 * the canvas by projecting each column's x through the same zoom/translate
 * state that drives the group transform. Ring captions have no such problem —
 * they sit on the rings themselves and scale with them.
 */

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { RELATION_STROKES } from "../radar/encodings";
import { themeByKey, type SegmentTheme } from "../radar/segmentThemes";
import type { RadarData } from "../radar/types";
import {
  COLUMN_W,
  MAX_COLUMN_W,
  MIN_COLUMN_W,
  RING_STEP,
  columnWidth,
  type ColumnWidths,
  type PositionedNode,
  type TreeLayout,
} from "./layout";
import { NODE_MARKS, columnAccent, groupDepthColor } from "./treeEncodings";
import { usePanZoom, type TreeViewControls } from "./usePanZoom";

type Props = {
  layout: TreeLayout;
  data: RadarData;
  /** Column widths the reader dragged; the view reads them, the page owns them. */
  columnWidths?: ColumnWidths;
  /** `null` width restores the default for that level. */
  onColumnWidthChange?: (level: number, width: number | null) => void;
  selectedTopicId: string | null;
  anchorTopicId: string | null;
  onSelect: (node: PositionedNode) => void;
  onAnchor: (node: PositionedNode) => void;
  onFocus: (node: PositionedNode) => void;
  onToggleBranch: (node: PositionedNode) => void;
  /** Arms the canvas so the next plain click focuses instead of selecting. */
  picking?: boolean;
  onPickingChange?: (picking: boolean) => void;
  onZoomChange?: (zoom: number, fitZoom: number) => void;
  controlsRef?: Ref<TreeViewControls | null>;
  /** Handed out so the page can publish this canvas to the export menu. */
  svgRef?: Ref<SVGSVGElement | null>;
};

/** How long a single click waits to see whether it is really a double click. */
const DOUBLE_CLICK_GRACE_MS = 220;

/**
 * How long a press has to be held before it counts as "focus on this".
 *
 * Alt-click is the fast route but it is invisible and needs a keyboard. A held
 * press is neither: it is the gesture a touch user already reaches for, and it
 * is the same gesture with a mouse.
 */
const LONG_PRESS_MS = 500;

/** Movement that turns a held press back into a drag of the canvas. */
const LONG_PRESS_SLOP_PX = 6;

const STROKE_BY_KIND = {
  drives: RELATION_STROKES.drives,
  hinders: RELATION_STROKES.hinders,
  relates: RELATION_STROKES.relates_to,
};

/** Caption characters that fit a column of the default width. */
const MAX_LABEL_CHARS = 26;

/** Half-width of a node's clickable area, sized to cover a truncated caption. */
const HIT_HALF_W = 95;

/** Width of the drag handle on a column's right edge, in screen pixels. */
const RESIZE_HANDLE_W = 10;

/** Length of the clickable strip that follows a radial caption outwards. */
const RADIAL_HIT_W = 170;

/** Below this zoom a leaf caption is unreadable texture, so it is dropped. */
const LEAF_LABEL_MIN_ZOOM = 0.45;

const CANVAS_CSS = `
.tree-node { cursor: pointer; }
.tree-node__halo { opacity: 0; }
.tree-node:hover .tree-node__halo,
.tree-node:focus-visible .tree-node__halo { opacity: 0.2; }
.tree-node:hover .tree-node__label,
.tree-node[data-selected="true"] .tree-node__label { font-weight: 600; }
.tree-node__disclosure:hover circle { fill: var(--neutral-tint); }
/* Chrome paints its 5px UA outline on a focusable SVG group for plain :focus,
   not :focus-visible, so a click leaves a slab around the node. Suppress that
   and put a real indicator back for keyboard focus only. */
.tree-node:focus { outline: none; }
.tree-node:focus-visible {
  outline: 2px solid var(--brand-link);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: no-preference) {
  .tree-node, .tree-link, .tree-node__halo { transition: opacity 160ms ease; }
}
[data-emphasis="dim"] { opacity: 0.18; }
svg[data-zoom-band="far"] .tree-node[data-kind="technology"] .tree-node__label {
  display: none;
}
`;

/**
 * Keep a caption inside its column so neighbouring labels cannot collide. The
 * budget scales with the column, so widening a column is how a reader gets a
 * cut-off caption back in full.
 */
function truncateLabel(name: string, laneWidth: number = COLUMN_W): string {
  const budget = Math.max(
    8,
    Math.round((MAX_LABEL_CHARS * laneWidth) / COLUMN_W),
  );
  return name.length > budget ? `${name.slice(0, budget - 1)}…` : name;
}

/**
 * Opaque ground for the composited pan/zoom layer.
 *
 * Padded far past the content so the layer stays covered at any pan offset the
 * fit clamp allows; it is excluded from fit-to-content by living outside the
 * measured group.
 */
function backdropBox(layout: TreeLayout) {
  const xs = layout.nodes.map((n) => n.x);
  const ys = layout.nodes.map((n) => n.y);
  const minX = xs.length ? Math.min(...xs) : 0;
  const maxX = xs.length ? Math.max(...xs) : 0;
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxY = ys.length ? Math.max(...ys) : 0;
  const pad = COLUMN_W * 12;
  return {
    x: minX - pad,
    y: minY - pad,
    width: maxX - minX + pad * 2,
    height: maxY - minY + pad * 2,
  };
}

function nodeTheme(node: PositionedNode, data: RadarData): SegmentTheme {
  const segment = data.segments.find((s) => s.id === node.entry?.segment_id);
  return themeByKey(segment?.theme_key);
}

/**
 * Selected node, its immediate neighbours, and everything else.
 *
 * Returning `null` when nothing is selected keeps the whole graph at full
 * strength rather than paying for a map on every render.
 */
function emphasisFor(
  layout: TreeLayout,
  selectedTopicId: string | null,
): { near: Set<string>; links: Set<string> } | null {
  if (!selectedTopicId) return null;
  if (!layout.nodes.some((n) => n.topicId === selectedTopicId)) return null;
  const near = new Set<string>([selectedTopicId]);
  const links = new Set<string>();
  for (const edge of layout.links) {
    if (edge.from !== selectedTopicId && edge.to !== selectedTopicId) continue;
    near.add(edge.from);
    near.add(edge.to);
    links.add(`${edge.from}-${edge.to}-${edge.kind}`);
  }
  return { near, links };
}

export function TreeView({
  layout,
  data,
  columnWidths,
  onColumnWidthChange,
  selectedTopicId,
  anchorTopicId,
  onSelect,
  onAnchor,
  onFocus,
  onToggleBranch,
  picking = false,
  onPickingChange,
  onZoomChange,
  controlsRef,
  svgRef,
}: Props) {
  // Width is left out on purpose: dragging a column wider changes it, and a
  // refit on every pointer move would yank the canvas under the drag.
  const fitKey = `${layout.shape}:${layout.nodes.length}:${layout.height}:${layout.columns.length}`;
  const {
    wrapperRef,
    rootGRef,
    contentGRef,
    zoom,
    translate,
    isDragging,
    controls,
  } = usePanZoom({ fitKey, onZoomChange });
  const backdrop = backdropBox(layout);
  const emphasis = useMemo(
    () => emphasisFor(layout, selectedTopicId),
    [layout, selectedTopicId],
  );

  useImperativeHandle(controlsRef, () => controls, [controls]);

  // Selecting opens a panel with a full-screen overlay, which would swallow the
  // second half of a double-click and make re-anchoring impossible. Hold the
  // single-click action back long enough to see whether a double-click follows.
  const clickTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (clickTimer.current !== null) window.clearTimeout(clickTimer.current);
    },
    [],
  );

  // A press that has already focused must not also select on release.
  const longPressFired = useRef(false);

  const focusNow = useCallback(
    (node: PositionedNode) => {
      // Focusing is immediate: it has no double-click counterpart to wait for,
      // and holding it back would make the gesture feel broken.
      if (clickTimer.current !== null) {
        window.clearTimeout(clickTimer.current);
        clickTimer.current = null;
      }
      onFocus(node);
      onPickingChange?.(false);
    },
    [onFocus, onPickingChange],
  );

  const handleClick = useCallback(
    (node: PositionedNode, altKey: boolean) => {
      if (longPressFired.current) {
        longPressFired.current = false;
        return;
      }
      if (altKey || picking) {
        focusNow(node);
        return;
      }
      if (clickTimer.current !== null) return;
      clickTimer.current = window.setTimeout(() => {
        clickTimer.current = null;
        onSelect(node);
      }, DOUBLE_CLICK_GRACE_MS);
    },
    [onSelect, focusNow, picking],
  );

  const handleLongPress = useCallback(
    (node: PositionedNode) => {
      longPressFired.current = true;
      focusNow(node);
    },
    [focusNow],
  );

  const handlePressStart = useCallback(() => {
    longPressFired.current = false;
  }, []);

  // Escape leaves pick mode. Bound while armed only, so it never competes with
  // whatever else the page wants Escape for.
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onPickingChange?.(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picking, onPickingChange]);

  const handleDoubleClick = useCallback(
    (node: PositionedNode) => {
      if (clickTimer.current !== null) {
        window.clearTimeout(clickTimer.current);
        clickTimer.current = null;
      }
      onAnchor(node);
    },
    [onAnchor],
  );

  // Lanes run the full height of the opaque layer, not just the content's own
  // extent: a lane that stops where the deepest node stops reads as a floating
  // white block rather than as a column the tree is standing in.
  const laneTop = backdrop.y;
  const laneBottom = backdrop.y + backdrop.height;

  return (
    <div
      ref={wrapperRef}
      style={{
        flex: 1,
        position: "relative",
        overflow: "hidden",
        background: "var(--data-radar-surface)",
        cursor: isDragging ? "grabbing" : picking ? "crosshair" : "default",
      }}
    >
      {picking && (
        <div
          role="status"
          style={{
            position: "absolute",
            top: 38,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 2,
            display: "flex",
            alignItems: "center",
            gap: "var(--space-2)",
            padding: "6px 8px 6px 12px",
            border: "1px solid var(--neutral-hairline)",
            borderRadius: "var(--radius-lg)",
            background: "var(--surface-float)",
            color: "var(--neutral-ink)",
            fontFamily: "var(--font-family)",
            fontSize: "var(--font-size-sm)",
            boxShadow: "var(--shadow-float)",
          }}
        >
          Click a node to focus the tree on it
          <button
            type="button"
            onClick={() => onPickingChange?.(false)}
            className="nd-tag"
            style={{ cursor: "pointer", font: "inherit" }}
          >
            Esc
          </button>
        </div>
      )}
      <svg
        ref={svgRef as Ref<SVGSVGElement>}
        width="100%"
        height="100%"
        style={{ display: "block", overflow: "hidden" }}
        aria-label="Technology tree"
        role="img"
        data-zoom-band={zoom < LEAF_LABEL_MIN_ZOOM ? "far" : "near"}
      >
        <style>{CANVAS_CSS}</style>
        <defs>
          {Object.entries(STROKE_BY_KIND).map(([kind, stroke]) => (
            <marker
              key={kind}
              id={`tree-arrow-${kind}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="4"
              markerHeight="4"
              orient="auto"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill={stroke.color} />
            </marker>
          ))}
        </defs>

        <g ref={rootGRef} data-tree-root>
          {/* The transformed group is its own compositor layer (see
              `usePanZoom`). A transparent layer lets Chrome leave the previous
              frame's text behind while panning, so the layer gets an opaque
              ground of its own rather than borrowing the wrapper's. */}
          <rect
            x={backdrop.x}
            y={backdrop.y}
            width={backdrop.width}
            height={backdrop.height}
            fill="var(--data-radar-surface)"
          />

          {/* Column lanes are deliberately taller than the content, so they
              sit outside the measured group — fit-to-content would otherwise
              zoom out to frame the lanes rather than the tree. */}
          {layout.shape === "columns" && (
            <g>
              {layout.columns.map((column) => (
                <rect
                  key={`lane-${column.level}`}
                  x={column.x - column.width / 2}
                  y={laneTop}
                  width={column.width}
                  height={laneBottom - laneTop}
                  // The caption rail is HTML outside the SVG, so a serialised
                  // export loses it. Carrying the caption on the lane lets
                  // `prepareTreeExportSvg` rebuild the row in-SVG without a
                  // hidden duplicate sitting in the live DOM.
                  data-column-label={column.label}
                  data-column-accent={columnAccent(
                    column.level,
                    layout.linkPalette,
                  )}
                  data-column-mark={
                    layout.linkPalette === "depth" ? "" : undefined
                  }
                  fill={
                    layout.linkPalette === "relation" && column.level === 0
                      ? "var(--neutral-tint)"
                      : "var(--data-radar-surface)"
                  }
                />
              ))}
              {layout.columns.map((column) => (
                <line
                  key={`sep-${column.level}`}
                  x1={column.x + column.width / 2}
                  x2={column.x + column.width / 2}
                  y1={laneTop}
                  y2={laneBottom}
                  stroke="var(--data-radar-leader)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </g>
          )}

          <g ref={contentGRef} data-tree-content>
            {/* Ring bands are content-sized, so unlike the lanes they belong
                inside the measured group: the outermost band and its caption
                have to survive fit-to-content. Boundaries fall halfway between
                two rings, which centres each generation in its own band. */}
            {layout.shape === "radial" && (
              <g>
                {[...layout.rings].reverse().map((ring) => (
                  <circle
                    key={`band-${ring.level}`}
                    r={ring.radius + RING_STEP / 2}
                    fill="var(--data-radar-surface)"
                    stroke="var(--data-radar-leader)"
                    strokeWidth={1}
                  />
                ))}
                {layout.rings.map((ring) => (
                  <text
                    key={`ring-label-${ring.level}`}
                    x={0}
                    y={-ring.radius - RING_STEP / 2 + 16}
                    textAnchor="middle"
                    fontSize={12}
                    fontWeight="var(--font-weight-medium)"
                    fill="var(--data-radar-ring-label)"
                    paintOrder="stroke"
                    stroke="var(--data-radar-surface)"
                    strokeWidth={3}
                    strokeLinejoin="round"
                  >
                    {ring.label}
                  </text>
                ))}
              </g>
            )}

            <g>
              {layout.links.map((edge) => {
                const key = `${edge.from}-${edge.to}-${edge.kind}`;
                const stroke = STROKE_BY_KIND[edge.kind];
                const depthTint =
                  edge.targetKind === "technology"
                    ? "var(--data-radar-line)"
                    : "var(--data-radar-line-strong)";
                // A forward link always steps exactly one generation in the
                // direction the layout already reads, so an arrowhead on it is
                // 300 repetitions of what the columns say. Back edges are the
                // only ambiguous ones, and they are the ones that get a marker.
                const dash = edge.back
                  ? edge.kind === "hinders"
                    ? stroke.dash
                    : "1,5"
                  : stroke.dash;
                return (
                  <path
                    key={key}
                    className="tree-link"
                    d={edge.path}
                    fill="none"
                    stroke={
                      layout.linkPalette === "depth" ? depthTint : stroke.color
                    }
                    strokeWidth={
                      edge.back
                        ? 1.25
                        : edge.targetKind === "technology"
                          ? 1.25
                          : 1.5
                    }
                    strokeDasharray={dash}
                    strokeLinecap={edge.back ? "round" : undefined}
                    strokeOpacity={
                      edge.back
                        ? 0.55
                        : layout.linkPalette === "depth"
                          ? 1
                          : 0.75
                    }
                    markerEnd={
                      edge.back ? `url(#tree-arrow-${edge.kind})` : undefined
                    }
                    data-emphasis={
                      emphasis
                        ? emphasis.links.has(key)
                          ? "near"
                          : "dim"
                        : undefined
                    }
                  />
                );
              })}
            </g>

            <g>
              {layout.nodes.map((node) => (
                <TreeNodeMark
                  key={node.topicId}
                  node={node}
                  theme={nodeTheme(node, data)}
                  selected={node.topicId === selectedTopicId}
                  anchored={node.topicId === anchorTopicId}
                  emphasis={
                    emphasis
                      ? emphasis.near.has(node.topicId)
                        ? "near"
                        : "dim"
                      : undefined
                  }
                  onSelect={handleClick}
                  onAnchor={handleDoubleClick}
                  onLongPress={handleLongPress}
                  onPressStart={handlePressStart}
                  onToggleBranch={onToggleBranch}
                  showDisclosure={layout.shape === "columns"}
                  laneWidth={
                    layout.shape === "columns" && columnWidths
                      ? columnWidth(node.level, columnWidths)
                      : COLUMN_W
                  }
                />
              ))}
            </g>
          </g>
        </g>
      </svg>

      {layout.shape === "columns" && (
        <div
          aria-hidden
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 30,
            pointerEvents: "none",
            overflow: "hidden",
            background: "var(--data-radar-surface)",
            borderBottom: "1px solid var(--neutral-hairline)",
          }}
        >
          {layout.columns.map((column) => (
            <div
              key={column.level}
              style={{
                position: "absolute",
                left: translate.x + zoom * column.x,
                top: 6,
                width: Math.max(48, zoom * column.width - 8),
                transform: "translateX(-50%)",
                textAlign: "center",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                fontSize: "var(--font-size-xs)",
                fontWeight: "var(--font-weight-medium)",
                lineHeight: "18px",
                color: "var(--data-radar-ring-label)",
                fontFamily: "var(--font-family)",
              }}
            >
              {layout.linkPalette === "depth" && (
                <span
                  style={{
                    display: "inline-block",
                    width: 8,
                    height: 8,
                    marginRight: 6,
                    borderRadius: "50%",
                    background: columnAccent(column.level, layout.linkPalette),
                  }}
                />
              )}
              {column.label}
            </div>
          ))}
        </div>
      )}

      {layout.shape === "columns" && onColumnWidthChange && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 30,
            pointerEvents: "none",
            overflow: "hidden",
          }}
        >
          {layout.columns.map((column) => (
            <ColumnResizeHandle
              key={`resize-${column.level}`}
              label={column.label}
              screenX={translate.x + zoom * (column.x + column.width / 2)}
              width={column.width}
              zoom={zoom}
              onChange={(width) => onColumnWidthChange(column.level, width)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The grab strip on a column's right edge. It lives in the caption rail, which
 * is the one part of the canvas that neither pans nor zooms under the pointer,
 * so a drag stays on the edge it started on.
 */
function ColumnResizeHandle({
  label,
  screenX,
  width,
  zoom,
  onChange,
}: {
  label: string;
  screenX: number;
  width: number;
  zoom: number;
  onChange: (width: number | null) => void;
}) {
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);
  const [active, setActive] = useState(false);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize column ${label}`}
      title="Drag to resize the column, double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { startX: e.clientX, startWidth: width };
        setActive(true);
      }}
      onPointerMove={(e) => {
        const from = drag.current;
        if (!from) return;
        const next = from.startWidth + (e.clientX - from.startX) / zoom;
        onChange(Math.min(MAX_COLUMN_W, Math.max(MIN_COLUMN_W, next)));
      }}
      onPointerUp={(e) => {
        drag.current = null;
        setActive(false);
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setActive(false);
      }}
      onDoubleClick={() => onChange(null)}
      style={{
        position: "absolute",
        top: 0,
        left: screenX - RESIZE_HANDLE_W / 2,
        width: RESIZE_HANDLE_W,
        height: "100%",
        cursor: "col-resize",
        pointerEvents: "auto",
        touchAction: "none",
        background: active ? "var(--brand-primary-soft)" : "transparent",
      }}
    />
  );
}

function TreeNodeMark({
  node,
  theme,
  selected,
  anchored,
  emphasis,
  onSelect,
  onAnchor,
  onLongPress,
  onPressStart,
  onToggleBranch,
  showDisclosure,
  laneWidth = COLUMN_W,
}: {
  node: PositionedNode;
  theme: SegmentTheme;
  selected: boolean;
  anchored: boolean;
  emphasis?: "near" | "dim";
  onSelect: (node: PositionedNode, altKey: boolean) => void;
  onAnchor: (node: PositionedNode) => void;
  onLongPress: (node: PositionedNode) => void;
  onPressStart: () => void;
  onToggleBranch: (node: PositionedNode) => void;
  /** Radial nodes have no consistent "left", so the control is columns-only. */
  showDisclosure: boolean;
  /** Width of the column the node sits in; sizes its caption budget and hit area. */
  laneWidth?: number;
}) {
  const pressTimer = useRef<number | null>(null);
  const pressOrigin = useRef<{ x: number; y: number } | null>(null);
  const cancelPress = useCallback(() => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressOrigin.current = null;
  }, []);
  useEffect(() => cancelPress, [cancelPress]);
  const mark = NODE_MARKS[node.kind];
  const accent = groupDepthColor(Math.abs(node.level));
  const hitHalfW = Math.max(
    40,
    Math.round((HIT_HALF_W * laneWidth) / COLUMN_W),
  );
  const outer = mark.outerRadius ?? mark.radius;
  const stateColor = node.entry ? theme.dot : accent;
  const radial = node.angle !== undefined;
  const flip = radial && node.angle! > Math.PI;
  // Only leaves get a caption rotated onto their own radius. A parent labelled
  // that way runs its text straight through the children it points at, and a
  // root labelled inwards collides with every other root at the centre — so
  // parents keep a horizontal caption, set just outside their mark.
  const radialLeaf = radial && node.kind === "technology";
  const outwardX = radial ? Math.sin(node.angle!) : 0;
  const outwardY = radial ? -Math.cos(node.angle!) : 0;
  // A centred caption straddles the mark it is meant to sit beside. Anchor it
  // to whichever end the radius points at, and only centre it where the radius
  // is near vertical and the offset alone clears the mark.
  const parentAnchor =
    outwardX > 0.35 ? "start" : outwardX < -0.35 ? "end" : "middle";

  const label = (
    <text
      className="tree-node__label"
      x={0}
      y={radial ? 0 : outer + 16}
      textAnchor={
        radialLeaf ? (flip ? "end" : "start") : radial ? parentAnchor : "middle"
      }
      dominantBaseline={radial ? "middle" : undefined}
      fontSize={node.kind === "technology" ? 12 : 13}
      fontWeight={
        mark.bold ? "var(--font-weight-semibold)" : "var(--font-weight-regular)"
      }
      fill={
        node.kind === "labelGroup"
          ? "var(--data-radar-ring-label)"
          : "var(--data-radar-label)"
      }
      // A cheap fill/stroke reorder rather than a filter: the caption keeps its
      // own ground where a link passes beneath it, at no compositing cost.
      paintOrder="stroke"
      stroke="var(--data-radar-surface)"
      strokeWidth={3}
      strokeLinejoin="round"
    >
      <title>{node.name}</title>
      {truncateLabel(node.name, laneWidth)}
    </text>
  );

  return (
    <g
      className="tree-node"
      data-topic-id={node.topicId}
      data-kind={node.kind}
      data-emphasis={emphasis}
      data-selected={selected || anchored ? "true" : undefined}
      transform={`translate(${node.x}, ${node.y})`}
      opacity={node.connector ? 0.45 : 1}
      tabIndex={0}
      role="button"
      aria-label={node.name}
      onClick={(e) => onSelect(node, e.altKey)}
      onDoubleClick={() => onAnchor(node)}
      // A held press focuses. It is cancelled by movement so the same gesture
      // still starts a pan when the reader meant to drag the canvas.
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        // Touch does not always follow a long press with a click, so the flag
        // can outlive the gesture that set it and swallow the next tap.
        onPressStart();
        pressOrigin.current = { x: e.clientX, y: e.clientY };
        pressTimer.current = window.setTimeout(() => {
          pressTimer.current = null;
          onLongPress(node);
        }, LONG_PRESS_MS);
      }}
      onPointerMove={(e) => {
        const from = pressOrigin.current;
        if (!from) return;
        if (
          Math.hypot(e.clientX - from.x, e.clientY - from.y) >
          LONG_PRESS_SLOP_PX
        ) {
          cancelPress();
        }
      }}
      onPointerUp={cancelPress}
      onPointerLeave={cancelPress}
      onPointerCancel={cancelPress}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(node, e.altKey);
        }
      }}
    >
      {/* A <g> has no geometry of its own, so the gap between the mark and the
          caption is not hit-testable. These invisible targets make the whole
          node — mark, gap and label — behave as one control. */}
      <circle r={outer + 8} fill="transparent" pointerEvents="all" />
      {!radial && (
        <rect
          x={-hitHalfW}
          y={-outer - 4}
          width={hitHalfW * 2}
          height={outer + 28}
          fill="transparent"
          pointerEvents="all"
        />
      )}

      {/* Folding used to be what a click on a label group did, which left a
          family's own profile with nowhere to open. Folding gets its own
          control instead — and technology groups, which could never be folded
          at all, get one for the first time. */}
      {showDisclosure && node.hasChildren && (
        <g
          className="tree-node__disclosure"
          transform={`translate(${-(outer + 15)}, 0)`}
          role="button"
          tabIndex={-1}
          aria-label={`${node.collapsed ? "Unfold" : "Fold"} ${node.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleBranch(node);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <title>{node.collapsed ? "Unfold branch" : "Fold branch"}</title>
          <circle
            r={8}
            fill="var(--data-radar-surface)"
            stroke="var(--data-radar-line-strong)"
            strokeWidth={1}
          />
          <line
            x1={-3.5}
            x2={3.5}
            y1={0}
            y2={0}
            stroke="var(--data-radar-ring-label)"
            strokeWidth={1.5}
            strokeLinecap="round"
          />
          {node.collapsed && (
            <line
              x1={0}
              x2={0}
              y1={-3.5}
              y2={3.5}
              stroke="var(--data-radar-ring-label)"
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          )}
        </g>
      )}

      <circle className="tree-node__halo" r={outer + 5} fill={stateColor} />
      {anchored && (
        <circle
          r={outer + 5.5}
          fill="none"
          stroke="var(--data-radar-label)"
          strokeWidth={1.5}
        />
      )}
      {selected && !anchored && (
        <circle
          r={outer + 4}
          fill="none"
          stroke={stateColor}
          strokeWidth={1.25}
        />
      )}

      <g className="tree-node__mark">
        {mark.outerRadius !== null && (
          <circle
            r={mark.outerRadius}
            fill="none"
            stroke={accent}
            strokeWidth={1.5}
            // A broken ring reads as "there is more of this than you can see",
            // which is exactly what a collapsed parent is.
            strokeDasharray={node.collapsed ? "2,2" : undefined}
          />
        )}

        {mark.square ? (
          <rect
            x={-mark.radius}
            y={-mark.radius}
            width={mark.radius * 2}
            height={mark.radius * 2}
            rx={2}
            fill={`color-mix(in srgb, ${accent} 12%, var(--data-radar-surface))`}
            stroke={accent}
            strokeWidth={1.5}
            strokeDasharray="3,2"
          />
        ) : (
          <>
            {/* Separates the dot from any link running beneath it. */}
            <circle r={mark.radius + 2.5} fill="var(--data-radar-surface)" />
            <circle
              r={mark.radius}
              fill={node.entry ? theme.dot : "transparent"}
              // The darker tone of the same segment theme, so the contour
              // extends the segment encoding rather than adding one — and gold
              // stops disappearing into the ground.
              stroke={theme.labelText}
              strokeWidth={1}
            />
          </>
        )}

        {node.collapsed && mark.square && (
          <g stroke={accent} strokeWidth={1.5} strokeLinecap="round">
            <line x1={-3.5} x2={3.5} y1={0} y2={0} />
            <line x1={0} x2={0} y1={-3.5} y2={3.5} />
          </g>
        )}
      </g>

      {radialLeaf ? (
        <g
          transform={`rotate(${(node.angle! * 180) / Math.PI - 90}) translate(${
            outer + 9
          },0)${flip ? " rotate(180)" : ""}`}
        >
          <rect
            x={flip ? -RADIAL_HIT_W : 0}
            y={-11}
            width={RADIAL_HIT_W}
            height={22}
            fill="transparent"
            pointerEvents="all"
          />
          {label}
        </g>
      ) : radial ? (
        <g
          transform={`translate(${outwardX * (outer + 16)}, ${
            outwardY * (outer + 16)
          })`}
        >
          <rect
            x={
              parentAnchor === "start"
                ? 0
                : parentAnchor === "end"
                  ? -HIT_HALF_W * 2
                  : -HIT_HALF_W
            }
            y={-11}
            width={HIT_HALF_W * 2}
            height={22}
            fill="transparent"
            pointerEvents="all"
          />
          {label}
        </g>
      ) : (
        label
      )}
    </g>
  );
}
