/**
 * Key to the tree canvas.
 *
 * The tree carries four encodings at once — shape says what kind of node it is,
 * fill says which segment it belongs to, the accent says which generation it
 * sits in, and stroke style says what a link means. Only the segment colours
 * appear anywhere else in the app, so without a key the other three are
 * guesswork.
 *
 * Marks are drawn from `NODE_MARKS` and `RELATION_STROKES` rather than
 * re-specified here, so a legend row cannot drift from the thing it explains.
 *
 * Folded by default: the canvas is the thing the reader came for. The key is
 * a flat strip above the canvas, so opening it moves the drawing down and never
 * covers a node.
 */

import { useState } from "react";
import { Icon } from "../shared/Icon";
import { RELATION_STROKES } from "../radar/encodings";
import { themeByKey } from "../radar/segmentThemes";
import type { RadarData } from "../radar/types";
import type { TreeLayout } from "./layout";
import { NODE_MARKS, groupDepthColor } from "./treeEncodings";
import type { TreeNodeKind } from "./groupForest";

type Props = {
  layout: TreeLayout;
  data: RadarData;
};

const NODE_ROWS: { kind: TreeNodeKind; label: string }[] = [
  { kind: "labelGroup", label: "Group, never on the radar" },
  { kind: "technologyGroup", label: "Technology that is also a group" },
  { kind: "technology", label: "Technology" },
];

const SECTION: React.CSSProperties = {
  fontSize: "var(--font-size-xs)",
  color: "var(--neutral-ink-muted)",
};

const ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  marginTop: 4,
};

const TEXT: React.CSSProperties = { color: "var(--neutral-ink)" };

const MARK_NEUTRAL = "var(--data-radar-line-strong)";

/** One node mark at legend scale, drawn the way the canvas draws it. */
function NodeMark({ kind }: { kind: TreeNodeKind }) {
  const mark = NODE_MARKS[kind];
  const accent = groupDepthColor(0);
  return (
    <svg width={20} height={20} viewBox="-10 -10 20 20" aria-hidden="true">
      {mark.outerRadius !== null && (
        <circle
          r={mark.outerRadius * 0.7}
          fill="none"
          stroke={accent}
          strokeWidth={1.25}
        />
      )}
      {mark.square ? (
        <rect
          x={-mark.radius * 0.8}
          y={-mark.radius * 0.8}
          width={mark.radius * 1.6}
          height={mark.radius * 1.6}
          rx={2}
          fill={`color-mix(in srgb, ${accent} 12%, var(--data-radar-surface))`}
          stroke={accent}
          strokeWidth={1.25}
          strokeDasharray="3,2"
        />
      ) : (
        <circle
          r={mark.radius * 0.8}
          fill={MARK_NEUTRAL}
          stroke="var(--data-radar-surface)"
          strokeWidth={1}
        />
      )}
    </svg>
  );
}

export function TreeLegend({ layout, data }: Props) {
  const [open, setOpen] = useState(false);

  const levels = [...new Set(layout.nodes.map((n) => n.level))].sort(
    (a, b) => a - b,
  );
  const byDepth = layout.linkPalette === "depth";

  return (
    <div
      style={{
        flex: "none",
        padding: open
          ? "var(--space-1) var(--space-3) var(--space-3)"
          : "var(--space-1) var(--space-3)",
        borderBottom: "1px solid var(--neutral-hairline)",
        background: "var(--neutral-page)",
        fontFamily: "var(--font-family)",
        fontSize: "var(--font-size-sm)",
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="radar-legend-toggle"
      >
        <Icon name="chevron-right" size={12} className="nd-chevron" />
        <span>Legend</span>
      </button>

      {open && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "flex-start",
            gap: "var(--space-3) var(--space-8)",
            marginTop: "var(--space-2)",
          }}
        >
          <div>
            <div style={SECTION}>Node</div>
            {NODE_ROWS.map((row) => (
              <div key={row.kind} style={ROW}>
                <NodeMark kind={row.kind} />
                <span style={TEXT}>{row.label}</span>
              </div>
            ))}
          </div>
          <div>
            <div style={SECTION}>Fill</div>
            {data.segments.map((segment) => {
              const theme = themeByKey(segment.theme_key);
              return (
                <div key={segment.id} style={ROW}>
                  <span
                    aria-hidden="true"
                    style={{
                      display: "inline-block",
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      background: theme.dot,
                      flexShrink: 0,
                      marginLeft: 5,
                      marginRight: 5,
                    }}
                  />
                  <span style={TEXT}>{segment.name}</span>
                </div>
              );
            })}
            <div style={ROW}>
              <span
                aria-hidden="true"
                style={{
                  display: "inline-block",
                  boxSizing: "border-box",
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  background: "transparent",
                  border: `1px solid ${MARK_NEUTRAL}`,
                  flexShrink: 0,
                  marginLeft: 5,
                  marginRight: 5,
                }}
              />
              <span style={TEXT}>Not on the radar</span>
            </div>
          </div>
          <div>
            {byDepth ? (
              <>
                <div style={SECTION}>
                  Level per {layout.shape === "radial" ? "ring" : "column"}
                </div>
                <div
                  style={{
                    ...ROW,
                    flexWrap: "wrap",
                    gap: "4px var(--space-3)",
                  }}
                >
                  {levels.map((level) => (
                    <span
                      key={level}
                      title={`Level ${level + 1}`}
                      className="nd-status"
                      style={
                        {
                          "--mark": groupDepthColor(level),
                        } as React.CSSProperties
                      }
                      data-tone="level"
                    >
                      {level + 1}
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div style={SECTION}>Links</div>
                {Object.entries(RELATION_STROKES).map(([type, stroke]) => (
                  <div key={type} style={ROW}>
                    <svg width={24} height={14} aria-hidden="true">
                      <line
                        x1={0}
                        y1={7}
                        x2={24}
                        y2={7}
                        stroke={stroke.color}
                        strokeWidth={1.5}
                        strokeDasharray={stroke.dash}
                      />
                    </svg>
                    <span style={TEXT}>{stroke.label}</span>
                  </div>
                ))}
                <div style={ROW}>
                  <svg width={24} height={14} aria-hidden="true">
                    <line
                      x1={0}
                      y1={7}
                      x2={24}
                      y2={7}
                      stroke={MARK_NEUTRAL}
                      strokeWidth={1.25}
                      strokeDasharray="1,5"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span style={TEXT}>Same level, or closes a cycle</span>
                </div>
              </>
            )}
          </div>
          <div>
            <div style={SECTION}>State</div>
            <div style={ROW}>
              <svg
                width={20}
                height={20}
                viewBox="-10 -10 20 20"
                aria-hidden="true"
              >
                <circle
                  r={7}
                  fill="none"
                  stroke={groupDepthColor(0)}
                  strokeWidth={1.25}
                  strokeDasharray="2,2"
                />
                <circle r={4.5} fill={MARK_NEUTRAL} />
              </svg>
              <span style={TEXT}>Folded, has hidden children</span>
            </div>
            <div style={ROW}>
              <svg
                width={20}
                height={20}
                viewBox="-10 -10 20 20"
                aria-hidden="true"
              >
                <circle r={4.5} fill={MARK_NEUTRAL} opacity={0.45} />
              </svg>
              <span style={TEXT}>Kept only to connect a match</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
