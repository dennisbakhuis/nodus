import {
  Background,
  ControlButton,
  Controls,
  MiniMap,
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
import { useEditor } from "../context";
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
import { Inspector, type Selection } from "./Inspector";
import { CANVAS_JUMP_EVENT, takePendingJump } from "./jump";
import {
  buildCanvas,
  flowOrder,
  parseNodeId,
  removalFor,
  selectionForPath,
  type CanvasEdge,
  type CanvasNode,
} from "./model";
import { nodeTypes } from "./nodes";
import styles from "./Canvas.module.css";

const BLOCK_MIME = "application/x-nodus-block";
const HINT_ID = "canvas-hint";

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

function CanvasInner() {
  const { def, apply, remove } = useEditor();
  const flow = useReactFlow();
  const built = useMemo(() => buildCanvas(def), [def]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [dragged, setDragged] = useState<Record<string, Point>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const items = useMemo(() => paletteItems(), []);

  const active = useMemo<Selection | null>(() => {
    if (!selection) return null;
    const list: { id: string }[] =
      selection.type === "node" ? built.nodes : built.edges;
    return list.some((e) => e.id === selection.id) ? selection : null;
  }, [selection, built]);

  const nodes = useMemo<CanvasNode[]>(
    () =>
      built.nodes.map((n) => ({
        ...n,
        position: dragged[n.id] ?? n.position,
        selected: active?.type === "node" && active.id === n.id,
      })),
    [built.nodes, dragged, active],
  );

  const edges = useMemo<CanvasEdge[]>(
    () =>
      built.edges.map((e) =>
        active?.type === "edge" && active.id === e.id
          ? {
              ...e,
              selected: true,
              style: { ...e.style, strokeWidth: 3 },
              zIndex: 10,
            }
          : e,
      ),
    [built.edges, active],
  );

  const tell = useCallback((text: string | null, bad = false) => {
    setNotice(text);
    setRefused(bad);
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
      if (result.select) setSelection({ type: "node", id: result.select });
      return result.definition !== def;
    },
    [apply, def, tell],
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
      commit(connectCheckpoint(def, from.key, target));
    },
    [built.layout, commit, def, flow],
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
    commit(dropBlock(def, built.layout, block, at));
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(BLOCK_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDropActive(true);
  }

  const focusNode = useCallback((id: string) => {
    const el = canvasRef.current?.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${id}"]`,
    );
    el?.focus();
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const el = event.target as HTMLElement;
    if (el.closest("input, textarea, select")) return;
    const order = flowOrder(def);
    const current = active?.type === "node" ? order.indexOf(active.id) : -1;
    if (
      ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)
    ) {
      event.preventDefault();
      const step =
        event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
      const next = order[Math.max(0, current + step)] ?? order[0];
      if (next) {
        setSelection({ type: "node", id: next });
        focusNode(next);
      }
    } else if (event.key === "Enter") {
      const id = el.closest<HTMLElement>(".react-flow__node")?.dataset["id"];
      if (id && id !== active?.id && order.includes(id)) {
        setSelection({ type: "node", id });
      }
      event.preventDefault();
      window.setTimeout(
        () =>
          inspectorRef.current
            ?.querySelector<HTMLElement>("input, select, textarea, button")
            ?.focus(),
        0,
      );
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

  const jumpTo = useCallback(
    (path: string) => {
      const found = selectionForPath(def, path);
      if (!found) return;
      setSelection(found);
      const nodeIdToShow =
        found.type === "node" ? found.id : `cp:${found.id.split(":")[1] ?? ""}`;
      window.setTimeout(() => {
        void flow.fitView({
          nodes: [{ id: nodeIdToShow }],
          duration: 300,
          maxZoom: 1.2,
          padding: 1.2,
        });
        focusNode(nodeIdToShow);
      }, 60);
    },
    [def, flow, focusNode],
  );

  const jumpRef = useRef(jumpTo);
  useEffect(() => {
    jumpRef.current = jumpTo;
  }, [jumpTo]);

  useEffect(() => {
    const pending = takePendingJump();
    if (pending) jumpRef.current(pending);
    function onJump(event: Event) {
      jumpRef.current(String((event as CustomEvent).detail ?? ""));
    }
    window.addEventListener(CANVAS_JUMP_EVENT, onJump);
    return () => window.removeEventListener(CANVAS_JUMP_EVENT, onJump);
  }, []);

  return (
    <div className={styles.shell}>
      <div className={styles.toolbar} role="group" aria-label="Palette">
        <span className={styles.toolbarTitle}>Add</span>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={styles.block}
            draggable
            title={item.hint}
            onDragStart={(event) => {
              event.dataTransfer.setData(BLOCK_MIME, item.id);
              event.dataTransfer.effectAllowed = "copy";
            }}
            onClick={() =>
              commit(
                addAtSelection(
                  def,
                  built.layout,
                  item.id as BlockId,
                  active?.type === "node" ? active.id : null,
                ),
              )
            }
          >
            + {item.label}
          </button>
        ))}
        <p
          className={`${styles.status} ${refused ? styles.refusal : ""}`}
          role="status"
          aria-live="polite"
        >
          {notice ??
            "Drag a block onto the canvas, or select a phase and click a block to add it there. Select anything to edit it. Drag from a checkpoint's dot onto a phase or end state to connect."}
        </p>
      </div>
      <div className={styles.stage}>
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
            This canvas is a visual way to edit the flow. The Outline view edits
            the same method and is the fully accessible alternative. Use the
            arrow keys to move between elements in flow order, Enter to open the
            inspector and Delete to remove the selected element.
          </p>
          <ReactFlow
            className={styles.flow}
            aria-label="Flow canvas"
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onNodeClick={(_e, node) => {
              setSelection({ type: "node", id: node.id });
              tell(null);
            }}
            onEdgeClick={(_e, edge) => {
              if (edge.data?.kind === "link") return;
              setSelection({ type: "edge", id: edge.id });
              tell(null);
            }}
            onPaneClick={() => setSelection(null)}
            onNodeDragStart={(_e, node) =>
              setSelection({ type: "node", id: node.id })
            }
            onNodeDragStop={onNodeDragStop}
            onConnectEnd={onConnectEnd}
            deleteKeyCode={null}
            disableKeyboardA11y
            multiSelectionKeyCode={null}
            selectionKeyCode={null}
            edgesFocusable={false}
            connectionRadius={20}
            minZoom={0.2}
            maxZoom={1.6}
            fitView
            fitViewOptions={{ padding: 0.08 }}
          >
            <Background gap={24} />
            <Controls showInteractive={false} position="bottom-left">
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
        {active && (
          <aside
            ref={inspectorRef}
            className={styles.inspector}
            aria-label="Inspector"
          >
            <Inspector
              selection={active}
              onRemoved={() => setSelection(null)}
              onClose={() => setSelection(null)}
            />
          </aside>
        )}
      </div>
    </div>
  );
}

/** The visual editor for the flow: the same draft as the outline. */
export default function CanvasEditor() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}
