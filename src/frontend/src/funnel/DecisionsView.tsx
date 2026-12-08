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
import { FunnelView, ViewEmpty } from "./FunnelView";
import landing from "./Landing.module.css";
import styles from "./Decisions.module.css";
import { sessionPath } from "./paths";

function Section({
  title,
  count,
  actions,
  children,
}: {
  title: string;
  count: number;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={landing.section}>
      <div className={landing.sectionHeader}>
        <h2 className={landing.sectionTitle}>
          {title} <span className={landing.count}>{count}</span>
        </h2>
        {actions}
      </div>
      {children}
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
      <FunnelView title="Decisions">
        <StatusBanner variant="error" message={error} />
      </FunnelView>
    );
  }

  const waiting = mine.data?.items ?? [];
  const submissions = work.data?.my_submissions ?? [];
  const reviews = work.data?.reviews_waiting ?? [];
  const openAll = all.data?.items ?? [];
  const sessionRows = orderSessions(sessions.data ?? []);
  const nothingWaits =
    waiting.length + submissions.length + reviews.length + openAll.length === 0;
  const showSessions = sessionRows.length > 0 || canCreate;

  return (
    <FunnelView title="Decisions">
      <div className={styles.stack}>
        {nothingWaits && (
          <ViewEmpty title="Nothing is waiting for a decision.">
            Checkpoints submitted to you, your own submissions and reviews for
            your team appear here.
          </ViewEmpty>
        )}

        {reviews.length > 0 && (
          <Section title="Reviews waiting for me" count={reviews.length}>
            <ul className={landing.list}>
              <ReviewsList items={reviews} verb="Review" />
            </ul>
          </Section>
        )}

        {waiting.length > 0 && (
          <Section title="Waiting for my decision" count={waiting.length}>
            <ul className={landing.list}>
              {waiting.map((attempt) => (
                <AttemptRow key={attempt.id} attempt={attempt} verb="Decide" />
              ))}
            </ul>
          </Section>
        )}

        {submissions.length > 0 && (
          <Section title="My submissions" count={submissions.length}>
            <ul className={landing.list}>
              {submissions.map((attempt) => (
                <AttemptRow key={attempt.id} attempt={attempt} showState />
              ))}
            </ul>
          </Section>
        )}

        {isAdmin && openAll.length > 0 && (
          <Section title="All open decisions" count={openAll.length}>
            <ul className={landing.list}>
              {openAll.map((attempt) => (
                <AttemptRow key={attempt.id} attempt={attempt} showState />
              ))}
            </ul>
          </Section>
        )}

        {showSessions && (
          <Section
            title="Sessions"
            count={sessionRows.length}
            actions={
              canCreate && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setCreating(true)}
                >
                  New session
                </Button>
              )
            }
          >
            <p className={styles.explain}>
              A session is a meeting in which a board decides several projects
              in one go.
            </p>
            <ul className={landing.list}>
              {sessionRows.map((s) => (
                <li key={s.id} className={styles.sessionRow}>
                  <Link to={sessionPath(s.id)} className={styles.sessionLink}>
                    {s.title}
                  </Link>
                  <span>{formatDate(s.held_on)}</span>
                  <span>{s.team.name}</span>
                  <span>
                    {s.decided_count} of {s.item_count} decided
                  </span>
                  <span
                    className={`nd-status ${styles.sessionState}`}
                    data-tone={s.closed_at ? "quiet" : "info"}
                  >
                    {s.closed_at ? "Closed" : "Open"}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>

      {creating && (
        <NewSessionDialog
          open
          isAdmin={isAdmin}
          onClose={() => setCreating(false)}
          onCreated={(session) => {
            setCreating(false);
            navigate(sessionPath(session.id));
          }}
        />
      )}
    </FunnelView>
  );
}
