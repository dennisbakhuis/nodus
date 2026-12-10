import { useEffect, useRef, useState } from "react";
import type {
  ColorMode,
  FilterState,
  MovementStatus,
  RadarData,
  RadarEntry,
  RegistryStatusName,
  RingName,
  ShapeMode,
} from "./types";
import { COLOR_MODE_LABELS, SHAPE_MODE_LABELS } from "./types";
import { SearchBox } from "./SearchBox";
import { themeByKey, SEGMENT_THEMES } from "./segmentThemes";
import { useAuth } from "../shared/AuthContext";
import { useFunnelAccess } from "../shared/CapabilityRoute";
import { Chip as SharedChip } from "../shared/Chip";
import { altKeyLabel } from "../shared/platform";
import { CyclePicker } from "../shared/CyclePicker";
import {
  FiltersHeader,
  Hr,
  ResetButton,
  SectionHeader,
  SectionLabel,
  SidebarShell,
} from "../shared/SidebarShell";
import { useReadOnlyRadar } from "./ReadOnlyRadarContext";
import { GroupDepthPicker } from "./GroupDepthPicker";
// One ramp for the whole product. The sidebar used to keep a four-colour copy
// of its own, so a level was one colour in the filter tree and another in the
// tree view.
import { groupDepthColor } from "../tree/treeEncodings";
import { useConfirm } from "../shared/ConfirmDialog";
import { Icon } from "../shared/Icon";
import {
  createSegment,
  deleteSegment,
  listPersons,
  listSegments,
  reorderSegments,
  updateSegment,
} from "../manage/api";
import type { GroupTreeNode, SegmentAdmin } from "../manage/types";
import { listGroupsTree } from "../api/topics";

/** Flatten a group forest into depth-tagged rows for indented rendering. */
function flattenGroupTree(
  nodes: GroupTreeNode[],
  depth = 0,
): { node: GroupTreeNode; depth: number }[] {
  const out: { node: GroupTreeNode; depth: number }[] = [];
  for (const node of nodes) {
    out.push({ node, depth });
    if (node.children && node.children.length > 0) {
      out.push(...flattenGroupTree(node.children, depth + 1));
    }
  }
  return out;
}

const TREE_ROW_H = 24;
const TREE_CELL_W = 18;
const TREE_LINE = "var(--color-ring-boundary)";

/** A full-height vertical guide line (ancestor column that continues below). */
function TreeVertical({ show }: { show: boolean }) {
  return (
    <div style={{ position: "relative", width: TREE_CELL_W, flex: "0 0 auto" }}>
      {show && (
        <div
          style={{
            position: "absolute",
            left: TREE_CELL_W / 2,
            top: 0,
            bottom: 0,
            borderLeft: `1.5px solid ${TREE_LINE}`,
          }}
        />
      )}
    </div>
  );
}

/** The ├─ (tee) or └─ (corner) connector joining a node to its parent. */
function TreeElbow({ last, color }: { last: boolean; color: string }) {
  return (
    <div style={{ position: "relative", width: TREE_CELL_W, flex: "0 0 auto" }}>
      {/* vertical from the top down to the middle (always) */}
      <div
        style={{
          position: "absolute",
          left: TREE_CELL_W / 2,
          top: 0,
          height: TREE_ROW_H / 2,
          borderLeft: `1.5px solid ${TREE_LINE}`,
        }}
      />
      {/* vertical from middle to bottom only when more siblings follow (tee) */}
      {!last && (
        <div
          style={{
            position: "absolute",
            left: TREE_CELL_W / 2,
            top: TREE_ROW_H / 2,
            bottom: 0,
            borderLeft: `1.5px solid ${TREE_LINE}`,
          }}
        />
      )}
      {/* horizontal stub reaching the node, tinted by depth */}
      <div
        style={{
          position: "absolute",
          left: TREE_CELL_W / 2,
          width: TREE_CELL_W / 2,
          top: TREE_ROW_H / 2,
          borderTop: `1.5px solid ${color}`,
        }}
      />
    </div>
  );
}

const RING_NAMES: RingName[] = ["Invest", "Pilot", "Explore", "Monitor"];
const MOVEMENT_OPTIONS: { value: MovementStatus; label: string }[] = [
  { value: "new", label: "New" },
  { value: "promoted", label: "Promoted" },
  { value: "demoted", label: "Demoted" },
  { value: "unchanged", label: "Unchanged" },
];
const STRATEGIC_RELEVANCE_OPTIONS: { value: string; label: string }[] = [
  { value: "High", label: "High" },
  { value: "Medium", label: "Medium" },
  { value: "Low", label: "Low" },
];
const TRL_MIN = 1;
const TRL_MAX = 9;
const REGISTRY_STATUS_OPTIONS: { value: RegistryStatusName; label: string }[] =
  [
    { value: "On Radar", label: "On Radar" },
    { value: "Backlog", label: "Backlog" },
    { value: "Archive", label: "Archive" },
  ];
const TIME_TO_MAINSTREAM_OPTIONS = ["0-2 yr", "2-5 yr", "5-7 yr", "7-10 yr"];

/** Map the stored (contiguous) time-to-mainstream selection back to slider
 * handle indices. An empty selection means the full range. */
function timeRangeFromSelection(sel: string[]): [number, number] {
  const full: [number, number] = [0, TIME_TO_MAINSTREAM_OPTIONS.length - 1];
  if (sel.length === 0) return full;
  const idx = sel
    .map((s) => TIME_TO_MAINSTREAM_OPTIONS.indexOf(s))
    .filter((i) => i >= 0);
  if (idx.length === 0) return full;
  return [Math.min(...idx), Math.max(...idx)];
}

/** "0-2 yr to 5-7 yr" readout for the current time-to-mainstream selection. */
function timeRangeLabel(sel: string[]): string {
  const [lo, hi] = timeRangeFromSelection(sel);
  return `${TIME_TO_MAINSTREAM_OPTIONS[lo]} to ${TIME_TO_MAINSTREAM_OPTIONS[hi]}`;
}

type Props = {
  variant?: "radar" | "list" | "tree";
  showZoom?: boolean;
  zoom?: number;
  fitZoom?: number;
  onZoomSet?: (percent: number) => void;
  onZoomReset?: () => void;
  entries: RadarEntry[];
  search: string;
  onSearchChange: (s: string) => void;
  onSearchSelect: (e: RadarEntry) => void;
  data: RadarData;
  filters: FilterState;
  onFiltersChange: (f: FilterState) => void;
  colorMode?: ColorMode;
  onColorModeChange?: (mode: ColorMode) => void;
  shapeMode?: ShapeMode;
  onShapeModeChange?: (mode: ShapeMode) => void;
  onSegmentsChanged?: () => void;
  /** When provided, render a collapse control that hides the sidebar (radar only). */
  onCollapse?: () => void;
  /* --- Tree view only. Mode, depth and anchor are view state rather than
     filter predicates, so they stay out of FilterState — the same way
     colorMode and shapeMode already do. --- */
  treeMode?: "groups" | "deps";
  onTreeModeChange?: (mode: "groups" | "deps") => void;
  treeShape?: "columns" | "radial";
  onTreeShapeChange?: (shape: "columns" | "radial") => void;
  ungroupedInTree?: boolean;
  onUngroupedInTreeChange?: (inTree: boolean) => void;
  ungroupedCount?: number;
  treeLevels?: number | "all";
  onTreeLevelsChange?: (levels: number | "all") => void;
  /** Generations present in the forest, which bounds the level buttons. */
  treeMaxLevels?: number;
  focusName?: string | null;
  onFocusClear?: () => void;
  /** Whether the canvas is armed to pick a focus target on the next click. */
  focusPicking?: boolean;
  onFocusPickingChange?: (picking: boolean) => void;
  focusScope?: "subtree" | "siblings" | "lineage";
  onFocusScopeChange?: (scope: "subtree" | "siblings" | "lineage") => void;
  treeDepth?: 1 | 2 | 3;
  onTreeDepthChange?: (depth: 1 | 2 | 3) => void;
  anchorName?: string | null;
  onAnchorClear?: () => void;
};

const ZOOM_STEP_PERCENT = 10;

export function Sidebar({
  variant = "radar",
  showZoom = false,
  zoom = 1,
  fitZoom = 1,
  onZoomSet,
  onZoomReset,
  entries,
  search,
  onSearchChange,
  onSearchSelect,
  data,
  filters,
  onFiltersChange,
  colorMode,
  onColorModeChange,
  shapeMode,
  onShapeModeChange,
  onSegmentsChanged,
  onCollapse,
  treeMode = "groups",
  onTreeModeChange,
  treeShape = "columns",
  onTreeShapeChange,
  ungroupedInTree = false,
  onUngroupedInTreeChange,
  ungroupedCount = 0,
  treeLevels = "all",
  onTreeLevelsChange,
  treeMaxLevels = 1,
  focusName = null,
  onFocusClear,
  focusPicking = false,
  onFocusPickingChange,
  focusScope = "subtree",
  onFocusScopeChange,
  treeDepth = 2,
  onTreeDepthChange,
  anchorName = null,
  onAnchorClear,
}: Props) {
  const isList = variant === "list";
  const isTree = variant === "tree";
  // Registry-scoped filters make sense wherever the whole registry is on
  // screen, which is both the list and the tree — but not the radar, where
  // only On Radar entries are ever plotted.
  const showRegistryFilters = isList || isTree;
  const { isAdmin, isWriter } = useAuth();
  const funnelAccess = useFunnelAccess();
  const readOnly = useReadOnlyRadar();
  const [segmentEditMode, setSegmentEditMode] = useState(false);
  const [groupTree, setGroupTree] = useState<GroupTreeNode[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);
  // Start fully folded — level 1 (roots only) is the default, so its button
  // shows as selected from the first render.
  const [activeExpandLevel, setActiveExpandLevel] = useState<number | null>(1);
  useEffect(() => {
    let cancelled = false;
    listGroupsTree()
      .then((tree) => {
        if (!cancelled) setGroupTree(tree);
      })
      .catch(() => {
        /* grouping is optional; ignore fetch errors */
      });
    return () => {
      cancelled = true;
    };
  }, [data]);
  const groupRows = flattenGroupTree(groupTree);
  const maxGroupDepth = groupRows.reduce((m, r) => Math.max(m, r.depth), 0);

  function toggleGroupExpanded(id: string) {
    // Manual expand/collapse no longer matches a clean depth level.
    setActiveExpandLevel(null);
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** Expand all nodes shallower than `level` (level 1 = roots only / fully folded). */
  function expandGroupsToLevel(level: number) {
    const ids = new Set<string>();
    for (const { node, depth } of groupRows) {
      if (depth < level - 1) ids.add(node.topic_id);
    }
    setExpandedGroups(ids);
    setActiveExpandLevel(level);
  }

  function renderGroupNode(
    node: GroupTreeNode,
    depth: number,
    prefixes: boolean[],
    isLast: boolean,
  ): React.ReactNode {
    const hasChildren = (node.children?.length ?? 0) > 0;
    const expanded = expandedGroups.has(node.topic_id);
    const active = filters.groupIds.includes(node.topic_id);
    const hovered = hoveredGroupId === node.topic_id;
    const color = groupDepthColor(depth);
    // Children inherit this node's column as a vertical guide only when more
    // siblings follow below it. Roots contribute no left column.
    const childPrefixes = depth === 0 ? [] : [...prefixes, !isLast];
    // Hover stays visible on selected rows too: darken the active fill,
    // tint an inactive row with the depth colour.
    const rowBg = active
      ? hovered
        ? `color-mix(in srgb, ${color} 82%, black)`
        : color
      : hovered
        ? `color-mix(in srgb, ${color} 14%, var(--color-white))`
        : "transparent";
    return (
      <div key={node.topic_id}>
        <div
          onMouseEnter={() => setHoveredGroupId(node.topic_id)}
          onMouseLeave={() =>
            setHoveredGroupId((cur) => (cur === node.topic_id ? null : cur))
          }
          style={{
            display: "flex",
            alignItems: "stretch",
            minHeight: TREE_ROW_H,
            borderRadius: "var(--radius-sm)",
            background: rowBg,
          }}
        >
          {prefixes.map((show, i) => (
            <TreeVertical key={i} show={show} />
          ))}
          {depth > 0 && <TreeElbow last={isLast} color={color} />}
          <button
            type="button"
            aria-label={
              hasChildren
                ? expanded
                  ? "Collapse group"
                  : "Expand group"
                : undefined
            }
            disabled={!hasChildren}
            onClick={() => hasChildren && toggleGroupExpanded(node.topic_id)}
            style={{
              flex: "0 0 auto",
              width: 20,
              border: "none",
              background: "transparent",
              cursor: hasChildren ? "pointer" : "default",
              color: active
                ? "var(--color-white)"
                : hasChildren
                  ? color
                  : "transparent",
              fontSize: 13,
              lineHeight: 1,
              padding: 0,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {hasChildren ? (
              <Icon
                name={expanded ? "chevron-down" : "chevron-right"}
                size={12}
              />
            ) : null}
          </button>
          <button
            type="button"
            onClick={() =>
              onFiltersChange({
                ...filters,
                groupIds: active
                  ? filters.groupIds.filter((id) => id !== node.topic_id)
                  : [...filters.groupIds, node.topic_id],
              })
            }
            title={
              node.on_radar
                ? `${node.canonical_name} (on radar)`
                : `${node.canonical_name} (label)`
            }
            style={{
              flex: 1,
              minWidth: 0,
              textAlign: "left",
              padding: "2px 4px",
              border: "none",
              background: "transparent",
              cursor: "pointer",
              fontFamily: "var(--font-family)",
              fontSize: "var(--font-size-sm)",
              fontWeight: active
                ? "var(--font-weight-bold)"
                : "var(--font-weight-medium)",
              color: active ? "var(--color-white)" : "var(--color-text)",
              fontStyle: node.on_radar ? "normal" : "italic",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {node.canonical_name}
          </button>
        </div>
        {hasChildren &&
          expanded &&
          node.children!.map((c, j) =>
            renderGroupNode(
              c,
              depth + 1,
              childPrefixes,
              j === node.children!.length - 1,
            ),
          )}
      </div>
    );
  }
  const showColorPicker =
    variant === "radar" &&
    colorMode !== undefined &&
    onColorModeChange !== undefined;
  const showShapePicker =
    variant === "radar" &&
    shapeMode !== undefined &&
    onShapeModeChange !== undefined;
  const sorted = [...data.segments].sort((a, b) => a.order - b.order);

  function toggleRing(name: RingName) {
    const next = filters.rings.includes(name)
      ? filters.rings.filter((r) => r !== name)
      : [...filters.rings, name];
    onFiltersChange({ ...filters, rings: next });
  }

  function toggleSegment(name: string) {
    const next = filters.segments.includes(name)
      ? filters.segments.filter((s) => s !== name)
      : [...filters.segments, name];
    onFiltersChange({ ...filters, segments: next });
  }

  function toggleMovement(value: MovementStatus) {
    const next = filters.movements.includes(value)
      ? filters.movements.filter((m) => m !== value)
      : [...filters.movements, value];
    onFiltersChange({ ...filters, movements: next });
  }

  function toggleStrategicRelevance(value: string) {
    const next = filters.strategicRelevance.includes(value)
      ? filters.strategicRelevance.filter((s) => s !== value)
      : [...filters.strategicRelevance, value];
    onFiltersChange({ ...filters, strategicRelevance: next });
  }

  function setTrlRange(lo: number, hi: number) {
    onFiltersChange({
      ...filters,
      minTrl: lo <= TRL_MIN ? null : lo,
      maxTrl: hi >= TRL_MAX ? null : hi,
    });
  }

  function toggleRegistryStatus(value: RegistryStatusName) {
    const next = filters.registryStatuses.includes(value)
      ? filters.registryStatuses.filter((s) => s !== value)
      : [...filters.registryStatuses, value];
    onFiltersChange({ ...filters, registryStatuses: next });
  }

  function cycleTriState(current: boolean | null): boolean | null {
    // null → true → false → null
    if (current === null) return true;
    if (current === true) return false;
    return null;
  }

  function toggleHasFactsheet() {
    onFiltersChange({
      ...filters,
      hasFactsheet: cycleTriState(filters.hasFactsheet),
    });
  }

  function toggleHasPeerRefs() {
    onFiltersChange({
      ...filters,
      hasPeerRefs: cycleTriState(filters.hasPeerRefs),
    });
  }

  function setTimeRange(lo: number, hi: number) {
    const next =
      lo <= 0 && hi >= TIME_TO_MAINSTREAM_OPTIONS.length - 1
        ? []
        : TIME_TO_MAINSTREAM_OPTIONS.slice(lo, hi + 1);
    onFiltersChange({ ...filters, timeToMainstream: next });
  }

  function clearAll() {
    onFiltersChange({
      segments: [],
      rings: [],
      movements: [],
      search: "",
      strategicRelevance: [],
      minTrl: null,
      maxTrl: null,
      registryStatuses: ["On Radar"],
      hasFactsheet: null,
      hasPeerRefs: null,
      timeToMainstream: [],
      personIds: [],
      visibility: showRegistryFilters && isWriter ? "public" : "all",
      groupIds: [],
      hasActiveProjects: null,
    });
    onSearchChange("");
    if (showColorPicker && colorMode !== "segment") {
      onColorModeChange?.("segment");
    }
    if (showShapePicker && shapeMode !== "dot") {
      onShapeModeChange?.("dot");
    }
  }

  function togglePerson(id: string) {
    const cur = filters.personIds ?? [];
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    onFiltersChange({ ...filters, personIds: next });
  }

  const defaultVisibility = showRegistryFilters && isWriter ? "public" : "all";
  const hasFilters =
    filters.segments.length > 0 ||
    filters.rings.length > 0 ||
    filters.movements.length > 0 ||
    filters.strategicRelevance.length > 0 ||
    filters.minTrl != null ||
    filters.maxTrl != null ||
    filters.hasFactsheet !== null ||
    filters.hasPeerRefs !== null ||
    filters.timeToMainstream.length > 0 ||
    (filters.personIds?.length ?? 0) > 0 ||
    (showRegistryFilters &&
      (filters.registryStatuses.length !== 1 ||
        filters.registryStatuses[0] !== "On Radar")) ||
    (showRegistryFilters && filters.visibility !== defaultVisibility) ||
    (showColorPicker && colorMode !== "segment") ||
    (showShapePicker && shapeMode !== "dot") ||
    filters.groupIds.length > 0 ||
    (funnelAccess.canView && filters.hasActiveProjects === true) ||
    search.trim().length > 0;

  return (
    <SidebarShell widthStorageKey="radar.sidebar.width" onCollapse={onCollapse}>
      <CyclePicker />
      {readOnly && (
        <div
          style={{
            fontSize: 11,
            fontWeight: 600,
            color: "var(--color-warning-text)",
            background: "var(--color-warning-bg)",
            padding: "4px 8px",
            borderRadius: 4,
            textAlign: "center",
          }}
        >
          Read-only: closed cycle
        </div>
      )}

      {showZoom && (
        <ZoomRow
          zoom={zoom}
          fitZoom={fitZoom}
          onZoomSet={onZoomSet}
          onZoomReset={onZoomReset}
        />
      )}

      {/* ── Search ── */}
      <SearchBox
        entries={entries}
        value={search}
        onChange={onSearchChange}
        onSelect={onSearchSelect}
      />

      <Hr />
      <FiltersHeader onReset={hasFilters ? clearAll : undefined} />

      {isTree && (
        <>
          <SectionHeader label="Hierarchy" resetLabel="Reset hierarchy mode" />
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0 var(--space-4)",
            }}
          >
            <Chip
              active={treeMode === "groups"}
              onClick={() => onTreeModeChange?.("groups")}
              label="Groups"
            />
            <Chip
              active={treeMode === "deps"}
              onClick={() => onTreeModeChange?.("deps")}
              label="Dependencies"
            />
          </div>

          {treeMode === "groups" && (
            <>
              <SectionHeader label="Layout" resetLabel="Reset layout" />
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "0 var(--space-4)",
                }}
              >
                <Chip
                  active={treeShape === "columns"}
                  onClick={() => onTreeShapeChange?.("columns")}
                  label="Columns"
                />
                <Chip
                  active={treeShape === "radial"}
                  onClick={() => onTreeShapeChange?.("radial")}
                  label="Radial"
                />
              </div>

              {treeMaxLevels > 1 && (
                <>
                  <SectionHeader label="Levels" resetLabel="Reset levels" />
                  <LevelSlider
                    max={treeMaxLevels}
                    value={treeLevels}
                    onChange={(v) => onTreeLevelsChange?.(v)}
                  />
                </>
              )}

              <SectionHeader
                label="Focus"
                onReset={focusName ? onFocusClear : undefined}
                resetLabel="Clear focus"
              />
              {focusName ? (
                <div
                  style={{
                    fontSize: "var(--font-size-xs)",
                    color: "var(--neutral-ink)",
                    padding: "2px 0",
                  }}
                >
                  {focusName}
                </div>
              ) : (
                /* The gesture used to be documented here and nowhere else,
                     which asked the reader to already know it before they
                     could find it. The button is the discoverable route; the
                     shortcuts under it are for the second visit. */
                <>
                  <button
                    type="button"
                    onClick={() => onFocusPickingChange?.(!focusPicking)}
                    aria-pressed={focusPicking}
                    style={{
                      width: "100%",
                      marginTop: 2,
                      padding: "4px 8px",
                      border: `1px solid ${
                        focusPicking
                          ? "var(--brand-primary)"
                          : "var(--neutral-control-border)"
                      }`,
                      borderRadius: "var(--radius-sm)",
                      background: focusPicking
                        ? "var(--brand-primary)"
                        : "var(--neutral-page)",
                      color: focusPicking
                        ? "var(--color-white)"
                        : "var(--neutral-ink)",
                      fontFamily: "var(--font-family)",
                      fontSize: "var(--font-size-xs)",
                      cursor: "pointer",
                    }}
                  >
                    {focusPicking ? "Pick a node… (Esc)" : "Focus on a node…"}
                  </button>
                  <div
                    style={{
                      fontSize: "var(--font-size-xs)",
                      color: "var(--neutral-ink-muted)",
                      padding: "3px 0 0",
                      lineHeight: 1.4,
                    }}
                  >
                    or {altKeyLabel()}-click a node, or press and hold it
                  </div>
                </>
              )}
              {focusName && (
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "0 var(--space-4)",
                    marginTop: "var(--space-1)",
                  }}
                >
                  {(
                    [
                      [
                        "subtree",
                        "Subtree",
                        "This node and everything under it",
                      ],
                      [
                        "siblings",
                        "Siblings",
                        "The row it sits in, peers included",
                      ],
                      [
                        "lineage",
                        "Lineage",
                        "Its path from the root, plus its subtree",
                      ],
                    ] as const
                  ).map(([scope, label, description]) => (
                    <Chip
                      key={scope}
                      active={focusScope === scope}
                      onClick={() => onFocusScopeChange?.(scope)}
                      label={label}
                      ariaLabel={description}
                    />
                  ))}
                </div>
              )}

              {ungroupedCount > 0 && (
                <>
                  <SectionHeader
                    label={`Ungrouped (${ungroupedCount})`}
                    resetLabel="Reset ungrouped"
                  />
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "0 var(--space-4)",
                    }}
                  >
                    <Chip
                      active={!ungroupedInTree}
                      onClick={() => onUngroupedInTreeChange?.(false)}
                      label="In tray"
                    />
                    <Chip
                      active={ungroupedInTree}
                      onClick={() => onUngroupedInTreeChange?.(true)}
                      label="As roots"
                    />
                  </div>
                </>
              )}
            </>
          )}

          {treeMode === "deps" && (
            <>
              <SectionHeader label="Depth" resetLabel="Reset depth" />
              <div style={{ display: "flex", gap: "var(--space-1)" }}>
                {[1, 2, 3].map((level) => {
                  const levelColor = groupDepthColor(level - 1);
                  const levelActive = treeDepth === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      onClick={() => onTreeDepthChange?.(level as 1 | 2 | 3)}
                      aria-label={`Depth plus or minus ${level}`}
                      aria-pressed={levelActive}
                      title={`Trace ${level} level(s) each way`}
                      style={{
                        width: 18,
                        height: 18,
                        padding: 0,
                        border: `1px solid ${levelColor}`,
                        borderRadius: 4,
                        background: levelActive
                          ? levelColor
                          : "var(--color-white)",
                        color: levelActive ? "var(--color-white)" : levelColor,
                        fontSize: 10,
                        fontWeight: "var(--font-weight-bold)",
                        lineHeight: 1,
                        cursor: "pointer",
                        fontFamily: "var(--font-family)",
                      }}
                    >
                      {level}
                    </button>
                  );
                })}
              </div>

              <SectionHeader
                label="Anchor"
                onReset={anchorName ? onAnchorClear : undefined}
                resetLabel="Clear anchor"
              />
              <div
                style={{
                  fontSize: "var(--font-size-xs)",
                  color: anchorName
                    ? "var(--neutral-ink)"
                    : "var(--neutral-ink-muted)",
                  padding: "2px 0",
                }}
              >
                {anchorName ?? "Search above to pick one"}
              </div>
            </>
          )}
        </>
      )}

      {showColorPicker && (
        <>
          <SectionHeader
            label="Colour dots by"
            onReset={
              colorMode !== "segment"
                ? () => onColorModeChange?.("segment")
                : undefined
            }
            resetLabel="Reset color encoding"
          />
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0 var(--space-4)",
            }}
          >
            {(Object.keys(COLOR_MODE_LABELS) as ColorMode[]).map((m) => (
              <Chip
                key={m}
                active={colorMode === m}
                onClick={() => onColorModeChange?.(m)}
                label={COLOR_MODE_LABELS[m]}
              />
            ))}
          </div>
        </>
      )}

      {showShapePicker && (
        <>
          <Hr />
          <SectionHeader
            label="Shape dots by"
            onReset={
              shapeMode !== "dot" ? () => onShapeModeChange?.("dot") : undefined
            }
            resetLabel="Reset shape encoding"
          />
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0 var(--space-4)",
            }}
          >
            {(Object.keys(SHAPE_MODE_LABELS) as ShapeMode[]).map((m) => (
              <Chip
                key={m}
                active={shapeMode === m}
                onClick={() => onShapeModeChange?.(m)}
                label={SHAPE_MODE_LABELS[m]}
              />
            ))}
          </div>
        </>
      )}

      {showRegistryFilters && (
        <>
          {/* ── Registry Status (first list filter — no divider directly
                 under the Filters label) ── */}
          <SectionHeader
            label="Registry status"
            onReset={
              filters.registryStatuses.length !== 1 ||
              filters.registryStatuses[0] !== "On Radar"
                ? () =>
                    onFiltersChange({
                      ...filters,
                      registryStatuses: ["On Radar"],
                    })
                : undefined
            }
            resetLabel="Reset registry status filter"
          />
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0 var(--space-4)",
            }}
          >
            {REGISTRY_STATUS_OPTIONS.map(({ value, label }) => (
              <Chip
                key={value}
                active={filters.registryStatuses.includes(value)}
                onClick={() => toggleRegistryStatus(value)}
                label={label}
              />
            ))}
          </div>
        </>
      )}

      {/* Writer-only visibility filter — list and tree. */}
      {showRegistryFilters && isWriter && (
        <>
          <Hr />
          <SectionHeader
            label="Visibility"
            onReset={
              filters.visibility !== "all"
                ? () => onFiltersChange({ ...filters, visibility: "all" })
                : undefined
            }
            resetLabel="Reset visibility filter"
          />
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0 var(--space-4)",
            }}
          >
            {(["all", "public", "private"] as const).map((v) => (
              <Chip
                key={v}
                active={filters.visibility === v}
                onClick={() => onFiltersChange({ ...filters, visibility: v })}
                label={
                  v === "all" ? "All" : v === "public" ? "Public" : "Private"
                }
              />
            ))}
          </div>
        </>
      )}

      <Hr />

      {/* ── Segment filter ── */}
      <SectionHeader
        label="Segment"
        onReset={
          filters.segments.length > 0
            ? () => onFiltersChange({ ...filters, segments: [] })
            : undefined
        }
        resetLabel="Reset segment filter"
        rightAction={
          isList && isAdmin
            ? {
                label: segmentEditMode ? "Done" : "Edit",
                onClick: () => setSegmentEditMode((v) => !v),
              }
            : undefined
        }
      />
      {segmentEditMode ? (
        <SegmentAdminPanel
          segments={sorted}
          onChanged={() => {
            onSegmentsChanged?.();
          }}
        />
      ) : (
        <div
          style={{ display: "flex", flexWrap: "wrap", gap: "0 var(--space-4)" }}
        >
          {sorted.map((seg) => {
            const theme = themeByKey(seg.theme_key);
            return (
              <Chip
                key={seg.id}
                active={filters.segments.includes(seg.name)}
                onClick={() => toggleSegment(seg.name)}
                label={seg.name}
                inactiveBg={theme.chipBg}
                inactiveText={theme.chipText}
              />
            );
          })}
        </div>
      )}

      <Hr />

      {/* ── Ring filter ── */}
      <SectionHeader
        label="Rings"
        onReset={
          filters.rings.length > 0
            ? () => onFiltersChange({ ...filters, rings: [] })
            : undefined
        }
        resetLabel="Reset ring filter"
      />
      <div
        style={{ display: "flex", flexWrap: "wrap", gap: "0 var(--space-4)" }}
      >
        {RING_NAMES.map((r) => (
          <Chip
            key={r}
            active={filters.rings.includes(r)}
            onClick={() => toggleRing(r)}
            label={r}
          />
        ))}
      </div>

      <Hr />

      {/* ── Movement filter ── */}
      <SectionHeader
        label="Movement"
        onReset={
          filters.movements.length > 0
            ? () => onFiltersChange({ ...filters, movements: [] })
            : undefined
        }
        resetLabel="Reset movement filter"
      />
      <div
        style={{ display: "flex", flexWrap: "wrap", gap: "0 var(--space-4)" }}
      >
        {MOVEMENT_OPTIONS.map(({ value, label }) => (
          <Chip
            key={value}
            active={filters.movements.includes(value)}
            onClick={() => toggleMovement(value)}
            label={label}
          />
        ))}
      </div>

      <Hr />
      {/* ── Strategic Relevance ── */}
      <SectionHeader
        label="Strategic relevance"
        onReset={
          filters.strategicRelevance.length > 0
            ? () => onFiltersChange({ ...filters, strategicRelevance: [] })
            : undefined
        }
        resetLabel="Reset strategic relevance filter"
      />
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0 var(--space-4)",
        }}
      >
        {STRATEGIC_RELEVANCE_OPTIONS.map(({ value, label }) => (
          <Chip
            key={value}
            active={filters.strategicRelevance.includes(value)}
            onClick={() => toggleStrategicRelevance(value)}
            label={label}
          />
        ))}
      </div>

      <Hr />
      <PersonFilter
        selectedIds={filters.personIds ?? []}
        onToggle={togglePerson}
        onClear={() => onFiltersChange({ ...filters, personIds: [] })}
      />

      {showRegistryFilters && (
        <>
          <Hr />
          {/* ── Data completeness (tri-state toggles) ── */}
          <SectionHeader
            label="Completeness"
            onReset={
              filters.hasFactsheet !== null || filters.hasPeerRefs !== null
                ? () =>
                    onFiltersChange({
                      ...filters,
                      hasFactsheet: null,
                      hasPeerRefs: null,
                    })
                : undefined
            }
            resetLabel="Reset completeness filters"
          />
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-1)",
            }}
          >
            <TriStateChip
              label="Factsheet"
              value={filters.hasFactsheet}
              onClick={toggleHasFactsheet}
            />
            <TriStateChip
              label="Peer references"
              value={filters.hasPeerRefs}
              onClick={toggleHasPeerRefs}
            />
          </div>
        </>
      )}

      <Hr />
      {/* ── TRL range (dual-handle slider) ── */}
      <SectionHeader
        label={`TRL range, ${filters.minTrl ?? TRL_MIN} to ${filters.maxTrl ?? TRL_MAX}`}
        onReset={
          filters.minTrl != null || filters.maxTrl != null
            ? () => onFiltersChange({ ...filters, minTrl: null, maxTrl: null })
            : undefined
        }
        resetLabel="Reset TRL range filter"
      />
      <RangeSlider
        min={TRL_MIN}
        max={TRL_MAX}
        lo={filters.minTrl ?? TRL_MIN}
        hi={filters.maxTrl ?? TRL_MAX}
        onChange={setTrlRange}
        ariaLabel="TRL"
      />

      <Hr />
      {/* ── Time to mainstream (dual-handle slider) ── */}
      <SectionHeader
        label={`Time to mainstream (${timeRangeLabel(filters.timeToMainstream)})`}
        onReset={
          filters.timeToMainstream.length > 0
            ? () => onFiltersChange({ ...filters, timeToMainstream: [] })
            : undefined
        }
        resetLabel="Reset time-to-mainstream filter"
      />
      <RangeSlider
        min={0}
        max={TIME_TO_MAINSTREAM_OPTIONS.length - 1}
        lo={timeRangeFromSelection(filters.timeToMainstream)[0]}
        hi={timeRangeFromSelection(filters.timeToMainstream)[1]}
        onChange={setTimeRange}
        ariaLabel="Time to mainstream"
      />

      <Hr />
      {/* ── Group filter (collapsible tree) — kept last ── */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "var(--space-2)",
        }}
      >
        <SectionLabel>Group</SectionLabel>
        {filters.groupIds.length > 0 && (
          <ResetButton
            onClick={() => onFiltersChange({ ...filters, groupIds: [] })}
            aria-label="Reset group filter"
          />
        )}
      </div>
      {maxGroupDepth > 0 && (
        <GroupDepthPicker
          levels={maxGroupDepth + 1}
          active={activeExpandLevel}
          onPick={expandGroupsToLevel}
        />
      )}
      {groupTree.length === 0 ? (
        <div
          style={{
            fontSize: "var(--font-size-sm)",
            color: "var(--neutral-ink-muted)",
            fontStyle: "italic",
            padding: "2px 0",
          }}
        >
          No groups have been defined.
        </div>
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            marginTop: "var(--space-1)",
          }}
        >
          {groupTree.map((node, j) =>
            renderGroupNode(node, 0, [], j === groupTree.length - 1),
          )}
        </div>
      )}

      {funnelAccess.canView && (
        <>
          <Hr />
          <SectionHeader
            label="Projects"
            onReset={
              filters.hasActiveProjects === true
                ? () => onFiltersChange({ ...filters, hasActiveProjects: null })
                : undefined
            }
            resetLabel="Reset projects filter"
          />
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: "var(--font-size-sm)",
              color: "var(--neutral-ink)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={filters.hasActiveProjects === true}
              onChange={(e) =>
                onFiltersChange({
                  ...filters,
                  hasActiveProjects: e.target.checked ? true : null,
                })
              }
            />
            Has active projects
          </label>
        </>
      )}
    </SidebarShell>
  );
}

/**
 * Dual-handle range slider built from two overlaid native range inputs (each a
 * real, keyboard-accessible thumb). Track clicks pass through (pointer-events
 * only on the thumbs) so both handles stay grabbable.
 */
function RangeSlider({
  min,
  max,
  lo,
  hi,
  onChange,
  ariaLabel,
}: {
  min: number;
  max: number;
  lo: number;
  hi: number;
  onChange: (lo: number, hi: number) => void;
  ariaLabel: string;
}) {
  const span = max - min || 1;
  const pct = (v: number) => ((v - min) / span) * 100;
  return (
    <div className="nodus-range">
      <div className="nodus-range__rail" />
      <div
        className="nodus-range__fill"
        style={{ left: `${pct(lo)}%`, right: `${100 - pct(hi)}%` }}
      />
      <input
        type="range"
        className="nodus-range__input"
        min={min}
        max={max}
        step={1}
        value={lo}
        aria-label={`${ariaLabel} minimum`}
        onChange={(e) => onChange(Math.min(Number(e.target.value), hi), hi)}
      />
      <input
        type="range"
        className="nodus-range__input"
        min={min}
        max={max}
        step={1}
        value={hi}
        aria-label={`${ariaLabel} maximum`}
        onChange={(e) => onChange(lo, Math.max(Number(e.target.value), lo))}
      />
      <style>{`
        .nodus-range { position: relative; height: 20px; flex: 0 0 20px; padding: 0 1px; }
        .nodus-range__rail { position: absolute; left: 0; right: 0; top: 9px; height: 2px; border-radius: 1px; background: var(--neutral-tint-strong); }
        .nodus-range__fill { position: absolute; top: 9px; height: 2px; background: var(--brand-primary); }
        .nodus-range__input { position: absolute; left: 0; right: 0; top: 2px; width: 100%; height: 16px; margin: 0; background: transparent; -webkit-appearance: none; appearance: none; pointer-events: none; }
        .nodus-range__input:focus { outline: none; }
        .nodus-range__input::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; pointer-events: auto; width: 14px; height: 14px; border-radius: 50%; box-shadow: 0 0 0 2px var(--neutral-page); background: var(--brand-primary); border: none; cursor: pointer; }
        .nodus-range__input::-moz-range-thumb { pointer-events: auto; width: 14px; height: 14px; border-radius: 50%; box-shadow: 0 0 0 2px var(--neutral-page); background: var(--brand-primary); border: none; cursor: pointer; }
        .nodus-range__input::-webkit-slider-runnable-track { background: transparent; border: none; }
        .nodus-range__input::-moz-range-track { background: transparent; border: none; }
        .nodus-range__input:focus-visible::-webkit-slider-thumb { outline: 2px solid var(--brand-link); outline-offset: 2px; }
        .nodus-range__input:focus-visible::-moz-range-thumb { outline: 2px solid var(--brand-link); outline-offset: 2px; }
      `}</style>
    </div>
  );
}

function TriStateChip({
  label,
  value,
  onClick,
}: {
  label: string;
  value: boolean | null;
  onClick: () => void;
}) {
  const stateLabel =
    value === null ? "Any" : value === true ? "Has" : "Missing";
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${label}: ${stateLabel} (click to cycle)`}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 6,
        minHeight: 24,
        padding: "3px 0",
        border: "none",
        background: "transparent",
        color: value === null ? "var(--neutral-ink)" : "var(--neutral-ink)",
        fontFamily: "var(--font-family)",
        fontSize: "var(--font-size-sm)",
        fontWeight:
          value === null
            ? "var(--font-weight-regular)"
            : "var(--font-weight-medium)",
        cursor: "pointer",
        textAlign: "left",
      }}
    >
      <span>{label}</span>
      <span
        aria-hidden="true"
        style={{
          color:
            value === null
              ? "var(--neutral-ink-muted)"
              : "var(--color-link-text)",
        }}
      >
        {stateLabel}
      </span>
    </button>
  );
}

const ZOOM_CELL_HEIGHT = 32;

const zoomCellBaseStyle: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  height: ZOOM_CELL_HEIGHT,
  boxSizing: "border-box",
  border: "1px solid var(--neutral-control-border)",
  borderRadius: "var(--radius-md)",
  fontFamily: "var(--font-family)",
  fontSize: "var(--font-size-sm)",
  lineHeight: 1,
  padding: 0,
  background: "var(--neutral-page)",
  color: "var(--neutral-ink)",
};

function SideButton({
  onClick,
  active,
  children,
  "aria-label": ariaLabel,
}: {
  onClick?: () => void;
  active?: boolean;
  children: React.ReactNode;
  "aria-label"?: string;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={active}
      className="nd-icon-btn"
      style={{ width: ZOOM_CELL_HEIGHT, height: ZOOM_CELL_HEIGHT }}
    >
      {children}
    </button>
  );
}

function ZoomRow({
  zoom,
  fitZoom,
  onZoomSet,
  onZoomReset,
}: {
  zoom: number;
  fitZoom: number;
  onZoomSet?: (percent: number) => void;
  onZoomReset?: () => void;
}) {
  const displayPercent = Math.round((zoom / (fitZoom || 1)) * 100);
  const [draft, setDraft] = useState<string>(String(displayPercent));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (document.activeElement !== inputRef.current) {
      setDraft(String(displayPercent));
    }
  }, [displayPercent]);

  function commit() {
    const n = Number(draft);
    if (Number.isFinite(n) && n > 0) {
      onZoomSet?.(n);
    } else {
      setDraft(String(displayPercent));
    }
  }

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "var(--space-1)",
        marginBottom: "var(--space-1)",
      }}
    >
      <SideButton
        onClick={() => onZoomSet?.(displayPercent - ZOOM_STEP_PERCENT)}
        aria-label="Zoom out"
      >
        <Icon name="minus" size={14} />
      </SideButton>
      <div
        style={{
          ...zoomCellBaseStyle,
          flex: "1 1 50px",
          position: "relative",
          padding: 0,
        }}
      >
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          value={draft}
          onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ""))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              (e.target as HTMLInputElement).blur();
            }
          }}
          aria-label="Zoom percentage"
          style={{
            width: "100%",
            height: "100%",
            boxSizing: "border-box",
            border: "none",
            background: "transparent",
            color: "inherit",
            fontFamily: "inherit",
            fontSize: "inherit",
            textAlign: "center",
            paddingRight: 18,
            paddingLeft: 6,
            outline: "none",
          }}
        />
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            right: 5,
            top: "50%",
            transform: "translateY(-50%)",
            fontSize: "11px",
            color: "var(--neutral-ink-muted)",
            pointerEvents: "none",
          }}
        >
          %
        </span>
      </div>
      <SideButton onClick={onZoomReset} aria-label="Reset zoom">
        <Icon name="home" size={14} />
      </SideButton>
      <SideButton
        onClick={() => onZoomSet?.(displayPercent + ZOOM_STEP_PERCENT)}
        aria-label="Zoom in"
      >
        <Icon name="plus" size={14} />
      </SideButton>
    </div>
  );
}

/**
 * Local label-prop adapter around the shared filter chip. Keeps the
 * `label="…"` prop convention used at call sites while the underlying
 * styling, focus handling, and aria semantics live in `shared/Chip`.
 */
function Chip({
  active,
  onClick,
  label,
  ariaLabel,
  inactiveBg,
  inactiveText,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  ariaLabel?: string;
  inactiveBg?: string;
  inactiveText?: string;
}) {
  return (
    <SharedChip
      variant="filter"
      active={active}
      onClick={onClick}
      ariaLabel={ariaLabel}
      inactiveBg={inactiveBg}
      inactiveText={inactiveText}
    >
      {label}
    </SharedChip>
  );
}

/**
 * Depth picker for the group tree.
 *
 * A chip per level stopped scaling once group nesting became configurable up
 * to twelve — a dozen one-character buttons is a worse target than a single
 * track. The top of the track is "All" rather than the deepest number so the
 * choice survives the forest growing another level.
 */
function LevelSlider({
  max,
  value,
  onChange,
}: {
  max: number;
  value: number | "all";
  onChange: (value: number | "all") => void;
}) {
  const current = value === "all" ? max : Math.min(value, max);
  const readout =
    value === "all" ? `All ${max} levels` : `${current} of ${max} levels`;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {/* Above the track rather than beside it: the rail is narrow, and a
          number squeezed into the margin has no room to say what it counts. */}
      <span
        style={{
          fontSize: "var(--font-size-xs)",
          fontWeight: "var(--font-weight-medium)",
          color: "var(--neutral-ink)",
        }}
      >
        {readout}
      </span>
      <input
        type="range"
        min={1}
        max={max}
        step={1}
        value={current}
        aria-label="Levels of the group tree to show"
        aria-valuetext={readout}
        onChange={(e) => {
          const next = Number(e.target.value);
          onChange(next >= max ? "all" : next);
        }}
        style={{
          width: "100%",
          minWidth: 0,
          accentColor: "var(--brand-primary)",
        }}
      />
    </div>
  );
}

function PersonFilter({
  selectedIds,
  onToggle,
  onClear,
}: {
  selectedIds: string[];
  onToggle: (id: string) => void;
  onClear: () => void;
}) {
  type Person = {
    id: string;
    full_name: string;
    company: string;
  };
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Person[]>([]);
  const [selected, setSelected] = useState<Person[]>([]);
  const selectedRef = useRef<Person[]>(selected);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  useEffect(() => {
    if (selectedIds.length === 0) {
      // Functional update returns the same reference when already empty so we
      // don't schedule a no-op render — and crucially don't re-enter this
      // effect from a `selected`-keyed re-render. Putting ``selected`` in the
      // dep array (the previous version) caused an infinite render loop here
      // that wedged the whole page on the List view.
      setSelected((curr) => (curr.length === 0 ? curr : []));
      return;
    }
    const missing = selectedIds.filter(
      (id) => !selectedRef.current.some((p) => p.id === id),
    );
    if (missing.length === 0) return;
    void (async () => {
      try {
        const all = await listPersons({ limit: 200 });
        const byId = new Map(all.map((p) => [p.id, p as unknown as Person]));
        setSelected((curr) => {
          const next = selectedIds
            .map((id) => byId.get(id))
            .filter((p): p is Person => Boolean(p));
          if (
            next.length === curr.length &&
            next.every((p, i) => curr[i]?.id === p.id)
          ) {
            return curr;
          }
          return next;
        });
      } catch {
        /* swallow */
      }
    })();
  }, [selectedIds]);

  useEffect(() => {
    let cancelled = false;
    if (query.trim().length < 2) {
      setResults([]);
      return;
    }
    const handle = window.setTimeout(async () => {
      try {
        const data = await listPersons({ search: query.trim(), limit: 10 });
        if (!cancelled) setResults(data as unknown as Person[]);
      } catch {
        if (!cancelled) setResults([]);
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [query]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-1)",
      }}
    >
      <SectionHeader
        label="Person"
        onReset={selectedIds.length > 0 ? onClear : undefined}
        resetLabel="Clear person filter"
      />
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search people…"
        style={{
          fontFamily: "var(--font-family)",
          fontSize: "var(--font-size-sm)",
          height: "var(--control-sm)",
          padding: "0 10px",
          border: "1px solid var(--color-rule-control)",
          borderRadius: "var(--radius-md)",
          color: "var(--neutral-ink)",
        }}
      />
      {selected.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {selected.map((p) => (
            <SharedChip
              key={p.id}
              variant="filter"
              active
              onClick={() => onToggle(p.id)}
            >
              <Icon name="close" size={12} />
              {p.full_name}
            </SharedChip>
          ))}
        </div>
      )}
      {results.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {results
            .filter((p) => !selectedIds.includes(p.id))
            .map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onToggle(p.id);
                  setQuery("");
                  setResults([]);
                }}
                style={{
                  textAlign: "left",
                  background: "transparent",
                  border: "none",
                  padding: "3px 6px",
                  fontSize: 11,
                  cursor: "pointer",
                  borderRadius: 4,
                  color: "var(--neutral-ink)",
                }}
              >
                {p.full_name}
                {p.company && (
                  <span
                    style={{
                      color: "var(--neutral-ink-muted)",
                      marginLeft: 4,
                    }}
                  >
                    ({p.company})
                  </span>
                )}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

function SegmentAdminPanel({
  segments,
  onChanged,
}: {
  segments: { id: string; name: string; theme_key: string | null }[];
  onChanged: () => void;
}) {
  const confirm = useConfirm();
  const [items, setItems] = useState<SegmentAdmin[]>([]);
  const [loading, setLoading] = useState(true);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newTheme, setNewTheme] = useState(
    SEGMENT_THEMES[0]?.key ?? "dark-blue",
  );
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const data = await listSegments({ includeInactive: true });
      setItems(data.sort((a, b) => a.display_order - b.display_order));
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load segments");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleRename(id: string) {
    const value = renameValue.trim();
    if (!value) {
      setRenaming(null);
      return;
    }
    try {
      await updateSegment(id, { name: value });
      setRenaming(null);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Rename failed");
    }
  }

  async function move(id: string, direction: -1 | 1) {
    const idx = items.findIndex((s) => s.id === id);
    const newIdx = idx + direction;
    if (idx === -1 || newIdx < 0 || newIdx >= items.length) return;
    const next = [...items];
    const a = next[idx];
    const b = next[newIdx];
    if (!a || !b) return;
    next[idx] = b;
    next[newIdx] = a;
    try {
      await reorderSegments(next.map((s) => s.id));
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reorder failed");
    }
  }

  async function handleDelete(seg: SegmentAdmin) {
    if (seg.usage_count > 0) {
      setError(
        `Cannot delete "${seg.name}" is still used by ${seg.usage_count} technologies.`,
      );
      return;
    }
    const ok = await confirm({
      title: "Delete segment",
      body: `Delete segment "${seg.name}"?`,
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteSegment(seg.id);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    }
  }

  async function handleCreate() {
    const name = newName.trim();
    if (!name) return;
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    try {
      await createSegment({ name, slug, theme_key: newTheme, is_active: true });
      setAdding(false);
      setNewName("");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Create failed");
    }
  }

  if (loading) {
    return (
      <div style={{ fontSize: 11, color: "var(--neutral-ink-muted)" }}>
        Loading…
      </div>
    );
  }

  void segments;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {error && (
        <div
          style={{
            color: "var(--brand-accent)",
            fontSize: 11,
          }}
        >
          {error}
        </div>
      )}
      {items.map((seg, idx) => {
        const theme = themeByKey(seg.theme_key);
        const isRenaming = renaming === seg.id;
        return (
          <div
            key={seg.id}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: "3px 4px",
              borderRadius: 4,
              background: theme.chipBg,
              fontSize: 11,
              color: theme.chipText,
            }}
          >
            <button
              type="button"
              aria-label="Move up"
              disabled={idx === 0}
              onClick={() => void move(seg.id, -1)}
              style={btnArrow}
            >
              <Icon name="arrow-up" size={12} />
            </button>
            <button
              type="button"
              aria-label="Move down"
              disabled={idx === items.length - 1}
              onClick={() => void move(seg.id, 1)}
              style={btnArrow}
            >
              <Icon name="arrow-down" size={12} />
            </button>
            {isRenaming ? (
              <input
                type="text"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onBlur={() => void handleRename(seg.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleRename(seg.id);
                  if (e.key === "Escape") setRenaming(null);
                }}
                autoFocus
                style={{
                  flex: 1,
                  fontSize: 11,
                  border: "1px solid var(--color-ring-boundary)",
                  borderRadius: 3,
                  padding: "1px 4px",
                  fontFamily: "var(--font-family)",
                }}
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  setRenaming(seg.id);
                  setRenameValue(seg.name);
                }}
                style={{
                  flex: 1,
                  textAlign: "left",
                  background: "transparent",
                  border: "none",
                  fontSize: 11,
                  color: theme.chipText,
                  cursor: "text",
                  padding: 0,
                  fontFamily: "var(--font-family)",
                }}
                title="Click to rename"
              >
                {seg.name}{" "}
                {seg.usage_count > 0 && (
                  <span style={{ opacity: 0.65 }}>({seg.usage_count})</span>
                )}
              </button>
            )}
            <button
              type="button"
              aria-label={`Delete ${seg.name}`}
              onClick={() => void handleDelete(seg)}
              style={btnArrow}
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        );
      })}
      {adding ? (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            padding: "3px 4px",
            borderRadius: 4,
            border: "1px dashed var(--color-ring-boundary)",
          }}
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Segment name"
            autoFocus
            style={{
              fontSize: 11,
              border: "1px solid var(--color-ring-boundary)",
              borderRadius: 3,
              padding: "2px 4px",
              fontFamily: "var(--font-family)",
            }}
          />
          <select
            value={newTheme}
            onChange={(e) => setNewTheme(e.target.value)}
            style={{ fontSize: 11 }}
          >
            {SEGMENT_THEMES.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              onClick={() => void handleCreate()}
              disabled={!newName.trim()}
              style={{ ...btnArrow, padding: "2px 6px", flex: 1 }}
            >
              Add
            </button>
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setNewName("");
              }}
              style={{ ...btnArrow, padding: "2px 6px", flex: 1 }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          style={{
            ...btnArrow,
            padding: "3px 6px",
            fontSize: 11,
          }}
        >
          + Add segment
        </button>
      )}
    </div>
  );
}

const btnArrow: React.CSSProperties = {
  background: "transparent",
  border: "1px solid var(--color-ring-boundary)",
  borderRadius: 3,
  padding: "1px 4px",
  fontSize: 11,
  cursor: "pointer",
  color: "var(--neutral-ink)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  fontFamily: "var(--font-family)",
};
