/**
 * Holding pen for technologies that belong to no group.
 *
 * These have nothing tree-like to show. Drawn as depth-0 roots they sit in the
 * same column as real roots and drown them — half the population can arrive
 * this way — but dropping them silently hides real data. The tray keeps them
 * one click away, on the canvas, without letting them pose as a generation.
 */

import { useState } from "react";
import { Icon } from "../shared/Icon";
import { themeByKey } from "../radar/segmentThemes";
import type { RadarData, RadarEntry } from "../radar/types";
import type { GroupNode } from "./groupForest";

type Props = {
  nodes: GroupNode[];
  data: RadarData;
  onSelect: (entry: RadarEntry) => void;
};

export function UngroupedTray({ nodes, data, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  if (nodes.length === 0) return null;

  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        background: "var(--neutral-page)",
        borderTop: "1px solid var(--neutral-hairline)",
        fontFamily: "var(--font-family)",
        maxHeight: "40%",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="radar-legend-toggle"
        style={{
          width: "auto",
          margin: "4px 10px",
          color: "var(--neutral-ink)",
        }}
      >
        <Icon name="chevron-right" size={12} className="nd-chevron" />
        Ungrouped ({nodes.length})
      </button>

      {open && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "var(--space-1)",
            padding: "0 12px 10px",
            overflowY: "auto",
          }}
        >
          {nodes.map((node) => {
            const segment = data.segments.find(
              (s) => s.id === node.entry?.segment_id,
            );
            const theme = themeByKey(segment?.theme_key);
            return (
              <button
                key={node.topicId}
                type="button"
                onClick={() => node.entry && onSelect(node.entry)}
                title={node.name}
                className="nd-choice"
                style={{ height: 28, padding: "0 var(--space-2)" }}
              >
                <span
                  aria-hidden="true"
                  className="nd-choice__swatch"
                  style={{ width: 8, height: 8, background: theme.dot }}
                />
                {node.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
