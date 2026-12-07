import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router-dom";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { AttemptRow } from "./AttemptRow";
import { ReviewsList } from "./ReviewsList";
import { PhaseChip } from "./PhaseChip";
import { ProjectStatusChip } from "./ProjectStatusChip";
import {
  ACTION_KIND_LABELS,
  ATTENTION_REASON_LABELS,
  type MyWork as MyWorkData,
  type ProjectListItem,
} from "./projectTypes";
import { projectPath } from "./paths";

type Props = {
  data: MyWorkData | null;
  loading: boolean;
  error: string | null;
};

const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-3)",
  padding: "8px 12px",
  borderBottom: "1px solid var(--color-border)",
  fontSize: "var(--font-size-sm)",
  flexWrap: "wrap",
};

const linkStyle: CSSProperties = {
  color: "var(--color-brand-dark-blue)",
  fontWeight: "var(--font-weight-medium)",
};

function Section({
  title,
  count,
  emptyText,
  children,
}: {
  title: string;
  count: number;
  emptyText: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      style={{
        background: "var(--color-white)",
        border: "1px solid var(--color-border)",
        borderRadius: "var(--radius-lg)",
        overflow: "hidden",
        boxShadow: "var(--shadow-sm)",
      }}
    >
      <h2
        style={{
          margin: 0,
          padding: "10px 12px",
          fontSize: "var(--font-size-body)",
          fontWeight: "var(--font-weight-bold)",
          color: "var(--color-brand-dark-blue)",
          borderBottom: "1px solid var(--color-border)",
        }}
      >
        {title}{" "}
        <span style={{ color: "var(--color-muted-text)" }}>({count})</span>
      </h2>
      {count === 0 ? (
        <p
          style={{
            margin: 0,
            padding: "12px",
            fontSize: "var(--font-size-sm)",
            color: "var(--color-muted-text)",
          }}
        >
          {emptyText}
        </p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{children}</ul>
      )}
    </section>
  );
}

function ProjectRow({
  project,
  tag,
}: {
  project: ProjectListItem;
  tag?: string;
}) {
  return (
    <li style={rowStyle}>
      <span style={{ color: "var(--color-muted-text)" }}>
        {project.identifier}
      </span>
      <Link to={projectPath(project.identifier)} style={linkStyle}>
        {project.title}
      </Link>
      <PhaseChip index={project.phase_index} label={project.phase_label} />
      <ProjectStatusChip status={project.status} />
      {tag && (
        <span style={{ color: "var(--color-muted-text)", fontSize: 12 }}>
          {tag}
        </span>
      )}
    </li>
  );
}

/** The caller's own projects, open actions and projects that need attention. */
export function MyWork({ data, loading, error }: Props) {
  if (loading) return <LoadingState block>Loading your work…</LoadingState>;
  if (error || !data) {
    return (
      <div style={{ padding: "var(--space-4) var(--space-6)" }}>
        <StatusBanner
          variant="error"
          message={error ?? "Failed to load your work"}
        />
      </div>
    );
  }

  const waiting = data.decisions_waiting ?? [];
  const submissions = data.my_submissions ?? [];
  const reviews = data.reviews_waiting ?? [];
  const awaitingReview = data.awaiting_review ?? [];
  const moreInfo = data.more_info_asked ?? [];
  const mine = [
    ...data.owned.map((project) => ({ project, tag: "Owner" })),
    ...data.editing.map((project) => ({ project, tag: "Editor" })),
  ];

  return (
    <div
      style={{
        padding: "var(--space-4) var(--space-6)",
        fontFamily: "var(--font-family)",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-4)",
      }}
    >
      <h1
        style={{
          margin: 0,
          fontSize: "1.25rem",
          fontWeight: "var(--font-weight-bold)",
          color: "var(--color-brand-dark-blue)",
        }}
      >
        My work
      </h1>

      {reviews.length > 0 && (
        <Section
          title="Reviews waiting for me"
          count={reviews.length}
          emptyText=""
        >
          <ReviewsList items={reviews} />
        </Section>
      )}

      {moreInfo.length > 0 && (
        <Section
          title="More information asked"
          count={moreInfo.length}
          emptyText=""
        >
          <ReviewsList items={moreInfo} audience="submitter" />
        </Section>
      )}

      {waiting.length > 0 && (
        <Section
          title="Waiting for my decision"
          count={waiting.length}
          emptyText=""
        >
          {waiting.map((attempt) => (
            <AttemptRow key={attempt.id} attempt={attempt} />
          ))}
        </Section>
      )}

      {submissions.length > 0 && (
        <Section
          title="My submissions awaiting decision"
          count={submissions.length}
          emptyText=""
        >
          {submissions.map((attempt) => (
            <AttemptRow key={attempt.id} attempt={attempt} showState />
          ))}
        </Section>
      )}

      {awaitingReview.length > 0 && (
        <Section
          title="Awaiting review"
          count={awaitingReview.length}
          emptyText=""
        >
          <ReviewsList items={awaitingReview} audience="submitter" />
        </Section>
      )}

      <Section
        title="Needs my attention"
        count={data.attention.length}
        emptyText="Nothing needs your attention."
      >
        {data.attention.map(({ project, reasons }) => (
          <ProjectRow
            key={project.id}
            project={project}
            tag={reasons.map((r) => ATTENTION_REASON_LABELS[r]).join(", ")}
          />
        ))}
      </Section>

      <Section
        title="My open actions"
        count={data.actions.length}
        emptyText="You have no open actions."
      >
        {data.actions.map((action) => (
          <li key={action.id} style={rowStyle}>
            <span style={{ flex: "1 1 240px" }}>{action.text}</span>
            <span style={{ color: "var(--color-muted-text)", fontSize: 12 }}>
              {ACTION_KIND_LABELS[action.kind]}
            </span>
            <Link to={projectPath(action.project_identifier)} style={linkStyle}>
              {action.project_identifier} {action.project_title}
            </Link>
            {action.due_date && (
              <span style={{ fontSize: 12 }}>Due {action.due_date}</span>
            )}
            {action.is_overdue && (
              <span
                style={{
                  padding: "0 6px",
                  borderRadius: 999,
                  background: "#f8e0dc",
                  color: "#8a2a1b",
                  fontSize: 11,
                }}
              >
                Overdue
              </span>
            )}
          </li>
        ))}
      </Section>

      <Section
        title="Projects I own or edit"
        count={mine.length}
        emptyText="You do not own or edit any projects yet."
      >
        {mine.map(({ project, tag }) => (
          <ProjectRow key={project.id} project={project} tag={tag} />
        ))}
      </Section>

      {data.maintaining.length > 0 && (
        <Section
          title="Projects I maintain"
          count={data.maintaining.length}
          emptyText=""
        >
          {data.maintaining.map((project) => (
            <ProjectRow key={project.id} project={project} />
          ))}
        </Section>
      )}
    </div>
  );
}
