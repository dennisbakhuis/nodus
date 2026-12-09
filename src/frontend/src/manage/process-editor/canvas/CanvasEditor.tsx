import {
  Background,
  ControlButton,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type FinalConnectionState,
  type NodeChangeset,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import type { Point } from "../../../funnel/methodLayout";
import type { Comparison, Issue } from "../../../funnel/methodTypes";
import { useEditor } from "../context";
import { issueTarget, tabMarks } from "../issues";
import { CanvasActionsContext, type CanvasActions } from "./actions";
import {
  changeMarks,
  dimmedNodes,
  highlightOptions,
  issueCounts,
  parseHighlight,
} from "./annotate";
import {
  canDuplicate,
  duplicateNode,
  insertAt,
  nameNewNode,
  renameNode,
  type InsertBlock,
} from "./edits";
import {
  addAtSelection,
  connectCheckpoint,
  dropBlock,
  dropPhase,
  dropStep,
  hitTest,
  paletteItems,
  type BlockId,
  type DropTarget,
  type GestureResult,
} from "./gestures";
import type { Selection } from "./Inspector";
import { CANVAS_JUMP_EVENT, takePendingJump } from "./jump";
import { BLOCK_MIME, LeftColumn } from "./LeftColumn";
import { IssueStrip } from "./IssueStrip";
import {
  buildCanvas,
  describeNode,
  flowOrder,
  nodeId,
  parseNodeId,
  removalFor,
  selectionForPath,
  type CanvasEdge,
  type CanvasNode,
} from "./model";
import { nodeTypes } from "./nodes";
import { SidePanel, type SectionTab } from "./SidePanel";
import styles from "./Canvas.module.css";

const HINT_ID = "canvas-hint";
const FIRST_FIELD = ["input", "select", "textarea", "button"]
  .map((tag) => `[data-side-body] ${tag}`)
  .join(", ");
const START_MARGIN = 32;
const START_ZOOM = 1;
const NO_CHANGES = new Map<string, "new" | "changed">();

export type WorkspaceProps = {
  issues: Issue[];
  validating: boolean;
  validationError: string | null;
  comparison: Comparison | null;
  methodExists: boolean;
  keyEditable: boolean;
};

function pointer(event: MouseEvent | TouchEvent): Point | null {
  if ("changedTouches" in event) {
    const touch = event.changedTouches[0];
    return touch ? { x: touch.clientX, y: touch.clientY } : null;
  }
  return { x: event.clientX, y: event.clientY };
}

function targetOfNode(id: string): DropTarget {
  const parsed = parseNodeId(id);
  if (parsed?.kind === "phase") return { kind: "phase", phaseKey: parsed.key };
  if (parsed?.kind === "end") return { kind: "end", key: parsed.key };
  return null;
}

function Workspace({
  issues,
  validating,
  validationError,
  comparison,
  methodExists,
  keyEditable,
}: WorkspaceProps) {
  const { def, apply, remove, jumpTo, reveal } = useEditor();
  const flow = useReactFlow();
  const built = useMemo(() => buildCanvas(def), [def]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [sections, setSections] = useState<SectionTab[]>([]);
  const [collapsed, setCollapsed] = useState(true);
  const [stripOpen, setStripOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [highlight, setHighlight] = useState("");
  const [showChanges, setShowChanges] = useState(true);
  const [showExits, setShowExits] = useState(false);
  const [dragged, setDragged] = useState<Record<string, Point>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [focusPanel, setFocusPanel] = useState(0);
  const canvasRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const unnamed = useRef(new Set<string>());
  const items = useMemo(() => paletteItems(), []);

  const shownEdges = useMemo(
    () =>
      showExits
        ? built.edges
        : built.edges.filter(
            (e) => e.data?.kind !== "return" && e.data?.kind !== "stop",
          ),
    [built.edges, showExits],
  );

  const active = useMemo<Selection | null>(() => {
    if (!selection) return null;
    const list: { id: string }[] =
      selection.type === "node" ? built.nodes : shownEdges;
    return list.some((e) => e.id === selection.id) ? selection : null;
  }, [selection, built.nodes, shownEdges]);

  const counts = useMemo(() => issueCounts(def, issues), [def, issues]);
  const changes = useMemo(
    () =>
      comparison && showChanges ? changeMarks(comparison.changes) : NO_CHANGES,
    [comparison, showChanges],
  );
  const filters = useMemo(() => highlightOptions(def), [def]);
  const chosen = filters.some((f) => f.value === highlight) ? highlight : "";
  const dimmed = useMemo(
    () => dimmedNodes(def, parseHighlight(chosen)),
    [def, chosen],
  );
  const marks = useMemo(() => tabMarks(def, issues), [def, issues]);

  const nodes = useMemo<CanvasNode[]>(
    () =>
      built.nodes.map((n) => {
        const data = {
          ...n.data,
          issues: counts.get(n.id),
          change: changes.get(n.id),
        };
        return {
          ...n,
          data,
          ariaLabel: n.focusable === false ? undefined : describeNode(data),
          className: dimmed.has(n.id) ? styles.dimmed : undefined,
          position: dragged[n.id] ?? n.position,
          selected: active?.type === "node" && active.id === n.id,
        };
      }),
    [built.nodes, counts, changes, dimmed, dragged, active],
  );

  const edges = useMemo<CanvasEdge[]>(
    () =>
      shownEdges.map((e) => {
        const faded = dimmed.has(e.source) || dimmed.has(e.target);
        const style = faded ? { ...e.style, opacity: 0.2 } : e.style;
        return active?.type === "edge" && active.id === e.id
          ? {
              ...e,
              selected: true,
              style: { ...style, strokeWidth: 3 },
              zIndex: 10,
            }
          : { ...e, style };
      }),
    [shownEdges, active, dimmed],
  );

  const tell = useCallback((text: string | null, bad = false) => {
    setNotice(text);
    setRefused(bad);
  }, []);

  const select = useCallback((next: Selection | null) => {
    setSelection(next);
    setSections([]);
    if (next) setCollapsed(false);
  }, []);

  const commit = useCallback(
    (result: GestureResult): boolean => {
      if (!result.ok) {
        tell(result.reason, true);
        return false;
      }
      if (result.definition !== def) {
        apply(() => result.definition);
        tell(null);
      }
      if (result.select) select({ type: "node", id: result.select });
      return result.definition !== def;
    },
    [apply, def, tell, select],
  );

  const commitAdded = useCallback(
    (result: GestureResult) => {
      if (commit(result) && result.ok && result.select) {
        unnamed.current.add(result.select);
        setRenaming(result.select);
      }
    },
    [commit],
  );

  const focusNode = useCallback((id: string) => {
    const el = canvasRef.current?.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${id}"]`,
    );
    el?.focus();
  }, []);

  useEffect(() => {
    if (focusPanel === 0) return;
    panelRef.current?.querySelector<HTMLElement>("h2")?.focus();
  }, [focusPanel]);

  const openSection = useCallback(
    (tab: SectionTab, push = false) => {
      if (!push || sections.length === 0) {
        returnFocus.current = document.activeElement as HTMLElement | null;
      }
      setSections((prev) => (push ? [...prev, tab] : [tab]));
      setCollapsed(false);
      setFocusPanel((n) => n + 1);
    },
    [sections.length],
  );

  const openLinked = useCallback(
    (tab: SectionTab, path: string) => {
      openSection(tab, true);
      reveal(path);
    },
    [openSection, reveal],
  );

  const back = useCallback(() => {
    setSections((prev) => prev.slice(0, -1));
    setFocusPanel((n) => n + 1);
  }, []);

  const closePanel = useCallback(() => {
    const target = returnFocus.current;
    const fallback = active?.type === "node" ? active.id : null;
    setSections([]);
    setSelection(null);
    returnFocus.current = null;
    window.setTimeout(() => {
      if (target && target.isConnected && target !== document.body) {
        target.focus();
      } else if (fallback) {
        focusNode(fallback);
      }
    }, 0);
  }, [active, focusNode]);

  const duplicate = useCallback(
    (id: string) => {
      commit(duplicateNode(def, id));
    },
    [commit, def],
  );

  const actions = useMemo<CanvasActions>(
    () => ({
      renaming,
      showExits,
      startRename: (id) => setRenaming(id),
      finishRename: (id, label, refocus) => {
        setRenaming(null);
        let shown = id;
        if (label !== null && unnamed.current.has(id)) {
          const named = nameNewNode(def, id, label);
          if (named.definition !== def) {
            unnamed.current.delete(id);
            apply(() => named.definition);
            shown = named.id;
            if (shown !== id) select({ type: "node", id: shown });
          }
        } else if (label !== null) {
          const next = renameNode(def, id, label);
          if (next !== def) apply(() => next);
        }
        if (refocus) window.setTimeout(() => focusNode(shown), 0);
      },
      insert: (
        phaseKey: string,
        afterStep: string | null,
        block: InsertBlock,
      ) => {
        commitAdded(insertAt(def, phaseKey, afterStep, block));
      },
    }),
    [renaming, showExits, def, apply, commitAdded, focusNode, select],
  );

  const onNodesChange = useCallback((changes: NodeChangeset<CanvasNode>) => {
    for (const change of changes.getByType("position")) {
      const { id, position } = change;
      if (position) setDragged((prev) => ({ ...prev, [id]: position }));
    }
  }, []);

  const centreOf = useCallback(
    (node: CanvasNode): Point => {
      const phase = built.layout.phases.find(
        (p) => p.key === node.data.phaseKey,
      );
      const origin = node.parentId
        ? { x: phase?.x ?? 0, y: phase?.y ?? 0 }
        : { x: 0, y: 0 };
      return {
        x: origin.x + node.position.x + (node.width ?? 0) / 2,
        y: origin.y + node.position.y + (node.height ?? 0) / 2,
      };
    },
    [built.layout],
  );

  const onNodeDragStop = useCallback(
    (_event: unknown, node: CanvasNode) => {
      const centre = centreOf(node);
      if (node.data.kind === "step") {
        commit(dropStep(def, built.layout, node.data.key, centre));
      } else if (node.data.kind === "phase") {
        commit(dropPhase(def, built.layout, node.data.key, centre.x));
      }
      setDragged({});
    },
    [built.layout, centreOf, commit, def],
  );

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      const from = state.fromNode ? parseNodeId(state.fromNode.id) : null;
      if (from?.kind !== "checkpoint") return;
      let target: DropTarget = state.toNode
        ? targetOfNode(state.toNode.id)
        : null;
      if (!target) {
        const at = pointer(event);
        if (at) target = hitTest(built.layout, flow.screenToFlowPosition(at));
      }
      const result = connectCheckpoint(def, from.key, target);
      if (!commit(result) || !result.ok) return;
      const before = removalFor(def, {
        type: "node",
        id: nodeId.checkpoint(from.key),
      });
      setShowExits(true);
      select({ type: "node", id: nodeId.checkpoint(from.key) });
      tell(
        `An outcome was added to ${before?.name ?? "the checkpoint"}. It is listed under its outcomes.`,
      );
    },
    [built.layout, commit, def, flow, select, tell],
  );

  function onDrop(event: DragEvent<HTMLDivElement>) {
    setDropActive(false);
    const block = event.dataTransfer.getData(BLOCK_MIME) as BlockId;
    if (!block) return;
    event.preventDefault();
    const at = flow.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });
    commitAdded(dropBlock(def, built.layout, block, at));
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(BLOCK_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDropActive(true);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const el = event.target as HTMLElement;
    if (el.closest("input, textarea, select")) return;
    const order = flowOrder(def);
    const current = active?.type === "node" ? order.indexOf(active.id) : -1;
    const mod = event.ctrlKey || event.metaKey;
    if (
      ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)
    ) {
      event.preventDefault();
      const step =
        event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
      const next = order[Math.max(0, current + step)] ?? order[0];
      if (next) {
        select({ type: "node", id: next });
        focusNode(next);
      }
    } else if (event.key === "Enter") {
      if (el.closest("button, a, summary")) return;
      const id = el.closest<HTMLElement>(".react-flow__node")?.dataset["id"];
      if (id && id !== active?.id && order.includes(id)) {
        select({ type: "node", id });
      }
      event.preventDefault();
      window.setTimeout(
        () =>
          panelRef.current?.querySelector<HTMLElement>(FIRST_FIELD)?.focus(),
        0,
      );
    } else if (event.key === "F2") {
      if (active?.type === "node" && removalFor(def, active)) {
        event.preventDefault();
        setRenaming(active.id);
      }
    } else if (mod && event.key.toLowerCase() === "d") {
      if (active?.type === "node" && canDuplicate(active.id)) {
        event.preventDefault();
        duplicate(active.id);
      }
    } else if (event.key === "Delete" || event.key === "Backspace") {
      const removal = removalFor(def, active);
      if (!removal) return;
      event.preventDefault();
      void remove(removal.ref, removal.key, removal.name).then((ok) => {
        if (ok) setSelection(null);
      });
    } else if (event.key === "Escape") {
      setSelection(null);
    }
  }

  const jumpToPath = useCallback(
    (path: string) => {
      const tab = issueTarget(def, path).tab;
      if (tab !== "flow") {
        setSections([tab]);
        setCollapsed(false);
        return;
      }
      const found = selectionForPath(def, path);
      if (!found) return;
      const drawn =
        found.type === "node" || shownEdges.some((e) => e.id === found.id);
      const target: Selection = drawn
        ? found
        : { type: "node", id: nodeId.checkpoint(found.id.split(":")[1] ?? "") };
      select(target);
      const nodeIdToShow =
        target.type === "node"
          ? target.id
          : nodeId.checkpoint(target.id.split(":")[1] ?? "");
      window.setTimeout(() => {
        void flow.fitView({
          nodes: [{ id: nodeIdToShow }],
          duration: 300,
          maxZoom: 1.2,
          padding: 1.2,
        });
      }, 60);
    },
    [def, flow, shownEdges, select],
  );

  const jumpRef = useRef(jumpToPath);
  useEffect(() => {
    jumpRef.current = jumpToPath;
  }, [jumpToPath]);

  useEffect(() => {
    const pending = takePendingJump();
    if (pending) jumpRef.current(pending);
    function onJump(event: Event) {
      jumpRef.current(String((event as CustomEvent).detail ?? ""));
    }
    window.addEventListener(CANVAS_JUMP_EVENT, onJump);
    return () => window.removeEventListener(CANVAS_JUMP_EVENT, onJump);
  }, []);

  const section = sections[sections.length - 1] ?? null;

  return (
    <CanvasActionsContext.Provider value={actions}>
      <div className={styles.workspace}>
        <LeftColumn
          items={items}
          active={section}
          marks={marks}
          onOpenSection={(tab) => openSection(tab)}
          onAdd={(id) =>
            commitAdded(
              addAtSelection(
                def,
                built.layout,
                id as BlockId,
                active?.type === "node" ? active.id : null,
              ),
            )
          }
        />
        <div
          className={styles.viewOptions}
          role="group"
          aria-label="Diagram options"
        >
          {filters.length > 0 && (
            <label className={styles.viewOption}>
              <span>Highlight</span>
              <select
                className="nd-input"
                value={chosen}
                onChange={(e) => setHighlight(e.target.value)}
              >
                <option value="">All tracks and paths</option>
                {filters.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {comparison && (
            <label className={styles.viewOption}>
              <input
                type="checkbox"
                checked={showChanges}
                onChange={(e) => setShowChanges(e.target.checked)}
              />
              <span>Mark changes since the published version</span>
            </label>
          )}
          <label className={styles.viewOption}>
            <input
              type="checkbox"
              checked={showExits}
              onChange={(e) => setShowExits(e.target.checked)}
            />
            <span>Show stops, holds and returns</span>
          </label>
        </div>
        <div
          ref={canvasRef}
          className={`${styles.canvas} ${dropActive ? styles.dropActive : ""}`}
          onKeyDown={onKeyDown}
          onDragOver={onDragOver}
          onDragLeave={() => setDropActive(false)}
          onDrop={onDrop}
          aria-describedby={HINT_ID}
        >
          <p id={HINT_ID} className={styles.visuallyHidden}>
            This diagram is a visual way to edit the flow. The Outline view
            edits the same method and is the fully accessible alternative. Use
            the arrow keys to move between elements in flow order, Enter to open
            the form, F2 to rename, Control or Command with D to duplicate and
            Delete to remove the selected element.
          </p>
          <ReactFlow
            className={styles.flow}
            aria-label="Flow diagram"
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onNodeClick={(_e, node) => {
              select({ type: "node", id: node.id });
              tell(null);
            }}
            onEdgeClick={(_e, edge) => {
              if (edge.data?.kind === "link") return;
              select({ type: "edge", id: edge.id });
              tell(null);
            }}
            onPaneClick={() => setSelection(null)}
            onNodeDragStart={(_e, node) =>
              select({ type: "node", id: node.id })
            }
            onNodeDragStop={onNodeDragStop}
            onConnectEnd={onConnectEnd}
            deleteKeyCode={null}
            disableKeyboardA11y
            multiSelectionKeyCode={null}
            selectionKeyCode={null}
            zoomOnDoubleClick={false}
            edgesFocusable={false}
            connectionRadius={20}
            minZoom={0.2}
            maxZoom={1.6}
            defaultViewport={{
              x: START_MARGIN - (built.layout.phases[0]?.x ?? 0),
              y: START_MARGIN - built.layout.top,
              zoom: START_ZOOM,
            }}
            fitViewOptions={{ padding: 0.04, minZoom: 0.55 }}
          >
            <Background gap={24} />
            <Panel position="top-center">
              <p
                className={`${styles.notice} ${notice ? styles.noticeShown : ""} ${refused ? styles.refusal : ""}`}
                role="status"
                aria-live="polite"
              >
                {notice}
              </p>
            </Panel>
            <Controls
              className={styles.controls}
              showInteractive={false}
              position="bottom-left"
              fitViewOptions={{ padding: 0.04 }}
            >
              <ControlButton
                onClick={() => setShowMap((v) => !v)}
                title={showMap ? "Hide the minimap" : "Show the minimap"}
                aria-label={showMap ? "Hide the minimap" : "Show the minimap"}
                aria-pressed={showMap}
              >
                <span className={styles.minimapToggle}>Map</span>
              </ControlButton>
            </Controls>
            {showMap && <MiniMap pannable zoomable />}
          </ReactFlow>
        </div>
        <SidePanel
          ref={panelRef}
          selection={active}
          sections={sections}
          collapsed={collapsed}
          keyEditable={keyEditable}
          onToggleCollapsed={() => setCollapsed((v) => !v)}
          onBack={back}
          onClose={closePanel}
          onRemoved={() => setSelection(null)}
          onDuplicate={duplicate}
          onOpenSection={openLinked}
        />
        <IssueStrip
          open={stripOpen}
          onToggle={() => setStripOpen((v) => !v)}
          issues={issues}
          validating={validating}
          validationError={validationError}
          comparison={comparison}
          def={def}
          methodExists={methodExists}
          onJump={(issue) => jumpTo(issue.path)}
        />
      </div>
    </CanvasActionsContext.Provider>
  );
}

/** The diagram workspace: palette, diagram, side panel and checks. */
export default function CanvasEditor(props: WorkspaceProps) {
  return (
    <ReactFlowProvider>
      <Workspace {...props} />
    </ReactFlowProvider>
  );
}
