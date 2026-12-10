import { Link } from "react-router-dom";
import { ProjectStatusChip } from "./ProjectStatusChip";
import type { LinkedProject } from "./projectTypes";
import { projectPath } from "./paths";

export type LinkedProjectBrief = Pick<
  LinkedProject,
  "identifier" | "title" | "phase_label" | "status" | "relevance"
>;

export type LinkedProjectRowData = Pick<LinkedProject, "identifier" | "title"> &
  Partial<LinkedProjectBrief>;

type RowProps = { project: LinkedProjectRowData; className?: string };

/** One project as a list item, linking to its page. */
export function LinkedProjectRow({ project: p, className }: RowProps) {
  return (
    <li
      className={className}
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "baseline",
        gap: "var(--space-1) var(--space-4)",
        fontSize: "var(--type-body)",
      }}
    >
      <Link
        to={projectPath(p.identifier)}
        style={{
          fontWeight: "var(--font-weight-medium)",
          color: "var(--brand-link)",
        }}
      >
        {p.identifier} {p.title}
      </Link>
      {p.phase_label && <span className="nd-label">{p.phase_label}</span>}
      {p.status && <ProjectStatusChip status={p.status} />}
      {p.relevance && (
        <span
          style={{
            flexBasis: "100%",
            fontSize: "var(--type-label)",
            color: "var(--neutral-ink-muted)",
          }}
        >
          {p.relevance}
        </span>
      )}
    </li>
  );
}

type Props = { projects: LinkedProjectBrief[] };

/** Read-only list of the projects that build on a technology. */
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
          fontSize: "var(--type-section)",
          fontWeight: "var(--font-weight-semibold)",
          color: "var(--neutral-ink)",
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
          <LinkedProjectRow key={p.identifier} project={p} />
        ))}
      </ul>
    </section>
  );
}
