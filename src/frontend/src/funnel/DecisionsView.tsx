import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { listSessions, listUpForDecision } from "../api/decisions";
import { getMyWork } from "../api/funnel";
import { listMyTeams } from "../api/teams";
import { useApi } from "../shared/useApi";
import { Button } from "../shared/Button";
import { useAuth } from "../shared/AuthContext";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { AttemptRow } from "./AttemptRow";
import { ReviewsList } from "./ReviewsList";
import { NewSessionDialog } from "./NewSessionDialog";
import { formatDate } from "./ProjectCommonSection";
import type { DecisionSession } from "./decisionTypes";
import styles from "./Decisions.module.css";

function Section({
  title,
  count,
  emptyText,
  actions,
  children,
}: {
  title: string;
  count: number;
  emptyText: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={styles.section}>
      <div className={styles.sectionHeader}>
        <h2 className={styles.sectionTitle}>
          {title} <span className={styles.count}>({count})</span>
        </h2>
        {actions}
      </div>
      {count === 0 ? (
        <p className={styles.empty}>{emptyText}</p>
      ) : (
        <ul className={styles.list}>{children}</ul>
      )}
    </section>
  );
}

function orderSessions(sessions: DecisionSession[]): DecisionSession[] {
  return [...sessions].sort((a, b) => {
    const aOpen = a.closed_at === null ? 0 : 1;
    const bOpen = b.closed_at === null ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    return b.held_on.localeCompare(a.held_on);
  });
}

/** The Decisions view: what waits for my decision, my submissions, all open decisions and sessions. */
export function DecisionsView() {
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const mine = useApi(() => listUpForDecision("mine"), []);
  const work = useApi(() => getMyWork(), []);
  const all = useApi(
    () =>
      isAdmin
        ? listUpForDecision("all")
        : Promise.resolve({ items: [], total: 0 }),
    [isAdmin],
  );
  const sessions = useApi(() => listSessions(), []);
  const teams = useApi(
    () => (isAdmin ? Promise.resolve([{ id: "admin" }]) : listMyTeams()),
    [isAdmin],
  );

  const loading = mine.loading || work.loading || sessions.loading;
  const error = mine.error ?? work.error ?? sessions.error;
  const canCreate = isAdmin || (teams.data?.length ?? 0) > 0;

  if (loading && !mine.data) {
    return <LoadingState block>Loading decisions…</LoadingState>;
  }
  if (error && !mine.data) {
    return (
      <div className={styles.root}>
        <StatusBanner variant="error" message={error} />
      </div>
    );
  }

  const waiting = mine.data?.items ?? [];
  const submissions = work.data?.my_submissions ?? [];
  const reviews = work.data?.reviews_waiting ?? [];
  const openAll = all.data?.items ?? [];
  const sessionRows = orderSessions(sessions.data ?? []);

  return (
    <div className={styles.root}>
      <h1 className={styles.heading}>Decisions</h1>

      <Section
        title="Reviews waiting for me"
        count={reviews.length}
        emptyText="No reviews are waiting for you."
      >
        <ReviewsList items={reviews} />
      </Section>

      <Section
        title="Waiting for my decision"
        count={waiting.length}
        emptyText="Nothing is waiting for your decision."
      >
        {waiting.map((attempt) => (
          <AttemptRow key={attempt.id} attempt={attempt} />
        ))}
      </Section>

      <Section
        title="My submissions"
        count={submissions.length}
        emptyText="You have no submissions waiting for a decision."
      >
        {submissions.map((attempt) => (
          <AttemptRow key={attempt.id} attempt={attempt} showState />
        ))}
      </Section>

      {isAdmin && (
        <Section
          title="All open decisions"
          count={openAll.length}
          emptyText="No decisions are open."
        >
          {openAll.map((attempt) => (
            <AttemptRow key={attempt.id} attempt={attempt} showState />
          ))}
        </Section>
      )}

      <Section
        title="Sessions"
        count={sessionRows.length}
        emptyText="No decision sessions yet."
        actions={
          canCreate && (
            <Button size="sm" onClick={() => setCreating(true)}>
              New session
            </Button>
          )
        }
      >
        {sessionRows.map((s) => (
          <li key={s.id} className={styles.sessionRow}>
            <Link
              to={`/funnel/sessions/${s.id}`}
              className={styles.sessionLink}
            >
              {s.title}
            </Link>
            <span>{formatDate(s.held_on)}</span>
            <span className={styles.muted}>{s.team.name}</span>
            <span className={styles.muted}>
              {s.decided_count} of {s.item_count} decided
            </span>
            <span className={styles.muted}>
              {s.closed_at ? "Closed" : "Open"}
            </span>
          </li>
        ))}
      </Section>

      {creating && (
        <NewSessionDialog
          open
          isAdmin={isAdmin}
          onClose={() => setCreating(false)}
          onCreated={(session) => {
            setCreating(false);
            navigate(`/funnel/sessions/${session.id}`);
          }}
        />
      )}
    </div>
  );
}
