import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { AttemptRow } from "./AttemptRow";
import { Chip, type ChipTone } from "./Chip";
import { FunnelView } from "./FunnelView";
import { PhaseStepper, DEFAULT_PHASE_TOTAL } from "./PhaseStepper";
import { ProjectStatusChip } from "./ProjectStatusChip";
import { ReviewsList } from "./ReviewsList";
import { nextStep } from "./projectNextStep";
import {
  ACTION_KIND_LABELS,
  type AttentionReason,
  type MyWork as MyWorkData,
  type ProjectListItem,
} from "./projectTypes";
import styles from "./Landing.module.css";
import { projectPath, proposePath } from "./paths";

type Props = {
  data: MyWorkData | null;
  loading: boolean;
  error: string | null;
  onAdd?: () => void;
  phaseTotals?: Record<string, number>;
};

const REASONS: Record<
  AttentionReason,
  { label: string; tone: ChipTone; verb: string; rank: number }
> = {
  no_owner: {
    label: "No owner",
    tone: "warning",
    verb: "Assign an owner",
    rank: 0,
  },
  stale: {
    label: "Not checked recently",
    tone: "warning",
    verb: "Confirm it is up to date",
    rank: 1,
  },
  on_hold: { label: "On hold", tone: "neutral", verb: "Open", rank: 2 },
};

function Section({
  title,
  count,
  children,
  cards = false,
}: {
  title: string;
  count: number;
  children: ReactNode;
  cards?: boolean;
}) {
  return (
    <section aria-label={title} className={styles.section}>
      <div className={styles.sectionHeader}>
        <h2 className={styles.sectionTitle}>
          {title} <span className={styles.count}>({count})</span>
        </h2>
      </div>
      <ul className={cards ? styles.cards : styles.list}>{children}</ul>
    </section>
  );
}

function ProjectCard({
  project,
  tag,
  total,
}: {
  project: ProjectListItem;
  tag?: string;
  total: number;
}) {
  const next = nextStep(project);
  return (
    <li className={styles.card}>
      <div className={styles.cardHead}>
        <span className={styles.id}>{project.identifier}</span>
        <Link to={projectPath(project.identifier)} className={styles.link}>
          {project.title}
        </Link>
      </div>
      <div className={styles.cardFoot}>
        <PhaseStepper
          index={project.phase_index}
          total={total}
          label={project.phase_label}
        />
        <ProjectStatusChip status={project.status} />
      </div>
      <span className={styles.next}>{next.text}</span>
      {tag && <span className={styles.muted}>{tag}</span>}
    </li>
  );
}

function HousekeepingRow({
  project,
  reasons,
}: {
  project: ProjectListItem;
  reasons: AttentionReason[];
}) {
  const sorted = [...reasons].sort((a, b) => REASONS[a].rank - REASONS[b].rank);
  const first = sorted[0];
  return (
    <li className={styles.row}>
      <span className={styles.rowMain}>
        <span className={styles.id}>{project.identifier}</span>
        <Link to={projectPath(project.identifier)} className={styles.link}>
          {project.title}
        </Link>
      </span>
      {sorted.map((reason) => (
        <Chip key={reason} tone={REASONS[reason].tone}>
          {REASONS[reason].label}
        </Chip>
      ))}
      {first && (
        <Link
          to={projectPath(project.identifier)}
          className={styles.verb}
          aria-label={`${REASONS[first].verb}: ${project.identifier} ${project.title}`}
        >
          {REASONS[first].verb}
        </Link>
      )}
    </li>
  );
}

function EmptyIllustration() {
  const steps = ["Propose an idea", "Assess it", "Decide together"];
  return (
    <svg
      className={styles.illustration}
      width="420"
      height="96"
      viewBox="0 0 420 96"
      role="img"
      aria-label="Three steps: propose an idea, assess it, decide together"
    >
      <line
        x1="60"
        y1="30"
        x2="360"
        y2="30"
        stroke="var(--color-neutral-border-strong)"
        strokeWidth="2"
      />
      {steps.map((text, i) => (
        <g key={text} transform={`translate(${60 + i * 150} 30)`}>
          <circle
            r="16"
            fill={
              i === 0 ? "var(--color-brand-dark-blue)" : "var(--color-white)"
            }
            stroke="var(--color-brand-dark-blue)"
            strokeWidth="2"
          />
          <text
            textAnchor="middle"
            y="5"
            fontSize="14"
            fontWeight="700"
            fill={
              i === 0 ? "var(--color-white)" : "var(--color-brand-dark-blue)"
            }
          >
            {i + 1}
          </text>
          <text
            textAnchor="middle"
            y="62"
            fontSize="13"
            fill="var(--color-dark-text)"
          >
            {text}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** The inbox: what waits for me, my projects, and housekeeping. */
export function MyWork({
  data,
  loading,
  error,
  onAdd,
  phaseTotals = {},
}: Props) {
  const header = (
    <div className={styles.headerActions}>
      <Link to={proposePath()} className={styles.primary}>
        Propose a project
      </Link>
      {onAdd && (
        <button type="button" className={styles.secondary} onClick={onAdd}>
          Add a project (skip the proposal)
        </button>
      )}
    </div>
  );

  if (loading) return <LoadingState block>Loading your work…</LoadingState>;
  if (error || !data) {
    return (
      <FunnelView title="My work" action={header}>
        <StatusBanner
          variant="error"
          message={error ?? "Failed to load your work"}
        />
      </FunnelView>
    );
  }

  const decisions = data.decisions_waiting ?? [];
  const reviews = data.reviews_waiting ?? [];
  const questions = data.more_info_asked ?? [];
  const submissions = data.my_submissions ?? [];
  const awaitingReview = data.awaiting_review ?? [];
  const mine = [
    ...data.owned.map((project) => ({ project, tag: "You are the owner" })),
    ...data.editing.map((project) => ({ project, tag: "You can edit" })),
  ];
  const waitingCount = decisions.length + reviews.length + questions.length;
  const othersCount = submissions.length + awaitingReview.length;
  const isEmpty =
    waitingCount === 0 &&
    othersCount === 0 &&
    mine.length === 0 &&
    data.maintaining.length === 0 &&
    data.actions.length === 0 &&
    data.attention.length === 0;
  const totalFor = (project: ProjectListItem) =>
    phaseTotals[project.method_key] ?? DEFAULT_PHASE_TOTAL;

  return (
    <FunnelView
      title="My work"
      intro="What needs you first, then your projects."
      action={header}
    >
      {isEmpty ? (
        <div className={styles.empty}>
          <EmptyIllustration />
          <h2 className={styles.emptyTitle}>You have no projects yet</h2>
          <p className={styles.emptyText}>
            Propose an idea and it will show up here.
          </p>
          <Link to={proposePath()} className={styles.primary}>
            Propose a project
          </Link>
        </div>
      ) : (
        <div className={styles.stack}>
          {waitingCount > 0 && (
            <Section title="Waiting for you" count={waitingCount}>
              {decisions.map((attempt) => (
                <AttemptRow
                  key={attempt.id}
                  attempt={attempt}
                  reason={{ label: "Decision", tone: "info" }}
                  verb="Decide"
                />
              ))}
              <ReviewsList
                items={reviews}
                reason={{ label: "Review", tone: "info" }}
                verb="Review"
              />
              <ReviewsList
                items={questions}
                audience="submitter"
                reason={{ label: "Question", tone: "warning" }}
                verb="Answer"
              />
            </Section>
          )}

          {data.actions.length > 0 && (
            <Section title="My open actions" count={data.actions.length}>
              {data.actions.map((action) => (
                <li key={action.id} className={styles.row}>
                  <span className={styles.rowMain}>{action.text}</span>
                  <span className={styles.rowDetail}>
                    <span>{ACTION_KIND_LABELS[action.kind]}</span>
                    {action.due_date && <span>Due {action.due_date}</span>}
                    {action.is_overdue && <Chip tone="danger">Overdue</Chip>}
                  </span>
                  <Link
                    to={projectPath(action.project_identifier)}
                    className={styles.verb}
                    aria-label={`Open ${action.project_identifier} ${action.project_title}`}
                  >
                    Open project
                  </Link>
                </li>
              ))}
            </Section>
          )}

          {mine.length > 0 && (
            <Section title="Your projects" count={mine.length} cards>
              {mine.map(({ project, tag }) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  tag={tag}
                  total={totalFor(project)}
                />
              ))}
            </Section>
          )}

          {data.maintaining.length > 0 && (
            <Section
              title="Projects you maintain"
              count={data.maintaining.length}
              cards
            >
              {data.maintaining.map((project) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  total={totalFor(project)}
                />
              ))}
            </Section>
          )}

          {othersCount > 0 && (
            <Section title="Waiting for others" count={othersCount}>
              {submissions.map((attempt) => (
                <AttemptRow key={attempt.id} attempt={attempt} showState />
              ))}
              <ReviewsList items={awaitingReview} audience="submitter" />
            </Section>
          )}

          {data.attention.length > 0 && (
            <details className={styles.housekeeping}>
              <summary>
                Housekeeping{" "}
                <span className={styles.count}>({data.attention.length})</span>
              </summary>
              <ul className={styles.list}>
                {data.attention.map(({ project, reasons }) => (
                  <HousekeepingRow
                    key={project.id}
                    project={project}
                    reasons={reasons}
                  />
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </FunnelView>
  );
}
