import type { CSSProperties } from "react";
import { PROJECT_STATUS_LABELS, type ProjectStatus } from "./projectTypes";

const STYLES: Record<ProjectStatus, CSSProperties> = {
  active: {
    background: "#eef1f5",
    color: "#26405f",
    border: "1px solid #eef1f5",
  },
  on_hold: {
    background: "#fdf1d6",
    color: "#7a5200",
    border: "1px solid #f1d58f",
  },
  stopped: {
    background: "#e5e7eb",
    color: "#5b6472",
    border: "1px solid #e5e7eb",
  },
  completed: {
    background: "#e1f1e6",
    color: "#1f6b3a",
    border: "1px solid #bfe0c9",
  },
  planned: {
    background: "transparent",
    color: "#26405f",
    border: "1px solid #9fb3cf",
  },
};

/** Small status chip with subdued colours that do not reuse the ring tokens. */
export function ProjectStatusChip({ status }: { status: ProjectStatus }) {
  return (
    <span
      data-status={status}
      style={{
        display: "inline-block",
        padding: "1px 8px",
        borderRadius: 999,
        fontSize: "var(--font-size-xs)",
        fontWeight: "var(--font-weight-medium)",
        whiteSpace: "nowrap",
        ...STYLES[status],
      }}
    >
      {PROJECT_STATUS_LABELS[status]}
    </span>
  );
}
