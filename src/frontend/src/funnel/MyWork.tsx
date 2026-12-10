import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { AttemptRow } from "./AttemptRow";
import type { AttemptView } from "./decisionTypes";
import { Chip, type ChipTone } from "./Chip";
import { FunnelView } from "./FunnelView";
import { HowThisWorks } from "./HowThisWorks";
import { PhaseStepper } from "./PhaseStepper";
import { ProjectStatusChip } from "./ProjectStatusChip";
import { ReviewsList } from "./ReviewsList";
import { nextStep } from "./projectNextStep";
import {
  ACTION_KIND_LABELS,
  type AttemptDecideExtras,
  type AttentionReason,
  type MyWork as MyWorkData,
  type ProjectListItem,
} from "./projectTypes";
import styles from "./Landing.module.css";
import { formatDate } from "./ProjectCommonSection";
import { myDrafts } from "./funnelFilters";
import { decidePath, projectPath, proposalPath, proposePath } from "./paths";

type Props = {
  data: MyWorkData | null;
  loading: boolean;
  error: string | null;
  startLabel?: string | null;
};

const REASONS: Record<
  AttentionReason,
  { label: string; tone: ChipTone; verb: string; rank: number }
> = {
  no_owner: {
    label: "No project lead",
    tone: "warning",
    verb: "Assign a project lead",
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
          {title} <span className={styles.count}>{count}</span>
        </h2>
      </div>
      <ul className={cards ? styles.cards : styles.list}>{children}</ul>
    </section>
  );
}

function ProjectCard({
  project,
  tag,
}: {
  project: ProjectListItem;
  tag?: string;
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
          total={project.next_step.phase_count}
          label={project.phase_label}
        />
        <ProjectStatusChip status={project.status} />
      </div>
      <span className={styles.next}>{next.text}</span>
      {next.clock && <span className={styles.muted}>{next.clock}</span>}
      {tag && <span className={styles.muted}>{tag}</span>}
    </li>
  );
}

/**
 * A submission that waits for the caller's decision, linking to its decision
 * page. Someone who records for deciders reads "Record" instead of "Decide".
 */
function DecisionRow({
  attempt,
}: {
  attempt: AttemptView & AttemptDecideExtras;
}) {
  const behalf =
    attempt.caller_role === "on_behalf" || attempt.caller_role === "admin";
  const verb = behalf ? "Record" : "Decide";
  const to = decidePath(attempt.project.identifier, attempt.checkpoint_key);
  return (
    <li className={styles.row}>
      <span className={styles.rowMain}>
        <span className={styles.id}>{attempt.project.identifier}</span>
        <Link to={to} className={styles.link}>
          {attempt.project.title}
        </Link>
      </span>
      <Chip tone="info">Decision</Chip>
      <span className={styles.rowDetail}>
        <span>{attempt.checkpoint_label}</span>
        <span>
          Submitted {formatDate(attempt.submitted_at)}
          {attempt.submitted_by_name ? ` by ${attempt.submitted_by_name}` : ""}
        </span>
        {attempt.target_date && (
          <span>Target {formatDate(attempt.target_date)}</span>
        )}
        {behalf &&
          attempt.decider_names &&
          attempt.decider_names.length > 0 && (
            <span>For {attempt.decider_names.join(", ")}</span>
          )}
      </span>
      <Link
        to={to}
        className={styles.verb}
        aria-label={`${verb}: ${attempt.project.identifier} ${attempt.project.title}`}
      >
        {verb}
      </Link>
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
      <span className={styles.reasons}>
        {sorted.map((reason) => (
          <Chip key={reason} tone={REASONS[reason].tone}>
            {REASONS[reason].label}
          </Chip>
        ))}
      </span>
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

/** The inbox: what waits for me, my projects, and housekeeping. */
export function MyWork({
  data,
  loading,
  error,
  startLabel = "Propose a project",
}: Props) {
  const propose = startLabel && (
    <Link to={proposePath()} className={styles.primary}>
      {startLabel}
    </Link>
  );
  const header = <div className={styles.headerActions}>{propose}</div>;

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
  const drafts = myDrafts(data);
  const mine = [
    ...data.owned.map((project) => ({
      project,
      tag: "You are the project lead",
    })),
    ...data.editing.map((project) => ({ project, tag: "You can edit" })),
  ];
  const waitingCount = decisions.length + reviews.length + questions.length;
  const othersCount = submissions.length + awaitingReview.length;
  const isEmpty =
    waitingCount === 0 &&
    othersCount === 0 &&
    mine.length === 0 &&
    drafts.length === 0 &&
    data.maintaining.length === 0 &&
    data.actions.length === 0;
  const showLists = !isEmpty || data.attention.length > 0;

  return (
    <FunnelView
      title="My work"
      intro="What waits for you first, then your projects."
      action={isEmpty ? undefined : header}
    >
      {isEmpty && (
        <div className={styles.empty}>
          <h2 className={styles.emptyTitle}>Waiting for you</h2>
          <p className={styles.emptyText}>
            Nothing waits for you, and you do not lead or edit a project yet.
          </p>
          <div className={styles.emptyActions}>{propose}</div>
        </div>
      )}
      {showLists && (
        <div className={styles.stack}>
          {waitingCount > 0 && (
            <Section title="Waiting for you" count={waitingCount}>
              {decisions.map((attempt) => (
                <DecisionRow key={attempt.id} attempt={attempt} />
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

          {drafts.length > 0 && (
            <Section title="Drafts" count={drafts.length}>
              {drafts.map((draft) => (
                <li key={draft.id} className={styles.row}>
                  <span className={styles.rowMain}>
                    {draft.title || "Untitled"}
                  </span>
                  <span className={styles.rowDetail}>
                    <span>{draft.method_name}</span>
                    <span>Saved {formatDate(draft.updated_at)}</span>
                  </span>
                  <Link
                    to={proposalPath(draft.id)}
                    className={styles.verb}
                    aria-label={`Continue draft ${draft.title || "Untitled"}`}
                  >
                    Continue
                  </Link>
                </li>
              ))}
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
                <ProjectCard key={project.id} project={project} tag={tag} />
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
                <ProjectCard key={project.id} project={project} />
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
                <span className={styles.count}>{data.attention.length}</span>
              </summary>
              <p className={styles.sectionNote}>
                Projects that have no project lead, were not checked recently or
                are on hold. They are not yours, but someone should look at
                them.
              </p>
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
      <div className={styles.aside}>
        <HowThisWorks />
      </div>
    </FunnelView>
  );
}
