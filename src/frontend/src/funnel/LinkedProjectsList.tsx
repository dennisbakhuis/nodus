import { Link } from "react-router-dom";
import { ProjectStatusChip } from "./ProjectStatusChip";
import type { LinkedProject } from "./projectTypes";
import { projectPath } from "./paths";

export type LinkedProjectBrief = Pick<
  LinkedProject,
  "identifier" | "title" | "phase_label" | "status" | "relevance"
>;

type Props = { projects: LinkedProjectBrief[] };

/** Read-only list of the funnel projects that build on a technology. */
export function LinkedProjectsList({ projects }: Props) {
  if (projects.length === 0) return null;
  return (
    <section
      aria-labelledby="linked-projects-heading"
      style={{ marginBottom: "var(--space-6)" }}
    >
      <h3
        id="linked-projects-heading"
        style={{
          fontSize: "var(--font-size-md)",
          fontWeight: "var(--font-weight-bold)",
          color: "var(--color-dark-text)",
          margin: "0 0 var(--space-2)",
        }}
      >
        Projects
      </h3>
      <ul
        style={{
          listStyle: "none",
          margin: 0,
          padding: 0,
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-2)",
        }}
      >
        {projects.map((p) => (
          <li
            key={p.identifier}
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "baseline",
              gap: "var(--space-2)",
              fontSize: "var(--font-size-body)",
            }}
          >
            <Link
              to={projectPath(p.identifier)}
              style={{ fontWeight: "var(--font-weight-medium)" }}
            >
              {p.identifier} {p.title}
            </Link>
            <span
              style={{
                padding: "1px 8px",
                borderRadius: 999,
                border: "1px solid #9fb3cf",
                background: "#f4f7fb",
                color: "#26405f",
                fontSize: "var(--font-size-xs)",
              }}
            >
              {p.phase_label}
            </span>
            <ProjectStatusChip status={p.status} />
            {p.relevance && (
              <span
                style={{
                  flexBasis: "100%",
                  fontSize: "var(--font-size-sm)",
                  color: "var(--color-muted-text)",
                }}
              >
                {p.relevance}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
