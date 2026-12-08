import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { closeSession, getSession } from "../api/decisions";
import { getProject, recordCheckpointDecision } from "../api/funnel";
import { Button } from "../shared/Button";
import { EmptyState } from "../shared/EmptyState";
import { Icon } from "../shared/Icon";
import { LoadingState } from "../shared/LoadingState";
import { Modal } from "../shared/Modal";
import { AttemptEvidence } from "./AttemptEvidence";
import { DecisionForm } from "./DecisionForm";
import { describeOutcome } from "./ProjectCheckpointDialog";
import { ErrorNote, errorText, formatDate } from "./ProjectCommonSection";
import { describeOutcomeEffect } from "./outcomeText";
import type { SessionDetail, SessionItem } from "./decisionTypes";
import type { ProjectDetail, ProjectOutcome } from "./projectTypes";
import styles from "./Decisions.module.css";
import { funnelViewPath, projectPath } from "./paths";

function isDecided(item: SessionItem): boolean {
  return item.attempt.status === "decided";
}

/**
 * Plain-text summary of a session's outcomes, for pasting into minutes.
 *
 * @param session - The session with its items.
 */
export function sessionSummaryText(session: SessionDetail): string {
  const lines = [
    `${session.title} (${formatDate(session.held_on)}, ${session.team.name})`,
    "",
  ];
  for (const item of session.items) {
    const { project } = item.attempt;
    const head = `${project.identifier} ${project.title}, ${item.attempt.checkpoint_label}`;
    const d = item.attempt.decision;
    if (d) {
      const parts = [`${head}: ${d.outcome_label ?? "decided"}`];
      if (d.rationale) parts.push(`(${d.rationale})`);
      if (d.vote_for !== null || d.vote_against !== null) {
        parts.push(`[${d.vote_for ?? 0} for, ${d.vote_against ?? 0} against]`);
      }
      if (d.veto) parts.push("[veto used]");
      lines.push(`- ${parts.join(" ")}`);
    } else {
      lines.push(`- ${head}: not decided`);
    }
  }
  return lines.join("\n");
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
  );
}

/** The decision meeting at `/projects/sessions/:id`: one agenda item per screen. */
export default function DecisionSessionPage() {
  const { id = "" } = useParams<{ id: string }>();
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getSession(id)
      .then((detail) => {
        if (cancelled) return;
        setSession(detail);
        const first = detail.items.findIndex((i) => !isDecided(i));
        setIndex(first === -1 ? 0 : first);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setLoadError(
            e instanceof ApiError && e.status === 404
              ? "This session was not found."
              : errorText(e),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const items = useMemo(() => session?.items ?? [], [session]);
  const current: SessionItem | undefined = items[index];
  const identifier = current?.attempt.project.identifier;

  useEffect(() => {
    if (!identifier) return;
    let cancelled = false;
    setProject(null);
    getProject(identifier)
      .then((detail) => {
        if (!cancelled) setProject(detail);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [identifier]);

  const go = useCallback(
    (delta: number) => {
      setIndex((i) => Math.min(Math.max(i + delta, 0), items.length - 1));
    },
    [items.length],
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (isTyping(event.target) || event.metaKey || event.ctrlKey) return;
      if (["ArrowRight", "ArrowDown", "j", "J"].includes(event.key)) {
        event.preventDefault();
        go(1);
      } else if (["ArrowLeft", "ArrowUp", "k", "K"].includes(event.key)) {
        event.preventDefault();
        go(-1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  const reload = useCallback(async () => {
    const detail = await getSession(id);
    setSession(detail);
    return detail;
  }, [id]);

  function nextUndecided(detail: SessionDetail, from: number): number {
    const open = (item: SessionItem) =>
      !isDecided(item) && !skipped.has(item.attempt.id);
    const later = detail.items.findIndex((item, i) => i > from && open(item));
    if (later !== -1) return later;
    const any = detail.items.findIndex(open);
    return any === -1 ? from : any;
  }

  function skip() {
    if (!current) return;
    const nextSkipped = new Set(skipped).add(current.attempt.id);
    setSkipped(nextSkipped);
    const later = items.findIndex(
      (item, i) =>
        i > index && !isDecided(item) && !nextSkipped.has(item.attempt.id),
    );
    if (later !== -1) setIndex(later);
    else go(1);
  }

  async function confirmClose() {
    setClosing(true);
    setCloseError(null);
    try {
      setSession(await closeSession(id));
    } catch (e) {
      setCloseError(errorText(e));
    } finally {
      setClosing(false);
    }
  }

  async function copySummary() {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(sessionSummaryText(session));
      setCopied(true);
    } catch (e) {
      setCloseError(errorText(e));
    }
  }

  if (loadError) {
    return (
      <div className={styles.root}>
        <Link to={funnelViewPath("decisions")}>Back to decisions</Link>
        <EmptyState>{loadError}</EmptyState>
      </div>
    );
  }
  if (!session) {
    return <LoadingState block>Loading session…</LoadingState>;
  }

  const decidedCount = items.filter(isDecided).length;
  const isOpen = session.closed_at === null;
  const attempt = current?.attempt;

  function describe(outcome: ProjectOutcome): string {
    if (!attempt) return "";
    const checkpoint = project?.current_phase.checkpoints.find(
      (c) => c.key === attempt.checkpoint_key,
    );
    if (project && checkpoint) {
      return describeOutcome(outcome, project, checkpoint);
    }
    return describeOutcomeEffect(outcome, {
      atPhaseEnd: true,
      phaseLabelOf: (key) => key,
    });
  }

  return (
    <div className={styles.page}>
      <div className={styles.topBar}>
        <Link to={funnelViewPath("decisions")} className={styles.back}>
          <Icon name="arrow-left" size={14} />
          Decisions
        </Link>
        <h1 className={styles.topTitle}>{session.title}</h1>
        <span className={styles.progress}>
          {formatDate(session.held_on)}, {session.team.name}
        </span>
        <span className={styles.progress} role="status">
          {decidedCount} of {items.length} decided
        </span>
        <div className={styles.nav}>
          <button
            type="button"
            className="nd-icon-btn"
            aria-label="Previous"
            title="Previous"
            disabled={index === 0}
            onClick={() => go(-1)}
          >
            <Icon name="chevron-left" />
          </button>
          <button
            type="button"
            className="nd-icon-btn"
            aria-label="Next"
            title="Next"
            disabled={index >= items.length - 1}
            onClick={() => go(1)}
          >
            <Icon name="chevron-right" />
          </button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setSummaryOpen(true)}
          >
            {isOpen ? "Close session" : "Summary"}
          </Button>
        </div>
      </div>

      {items.length === 0 ? (
        <EmptyState>This session has no agenda items.</EmptyState>
      ) : (
        <div className={styles.body}>
          <ol className={styles.agenda} aria-label="Agenda">
            {items.map((item, i) => {
              const prev = items[i - 1];
              const paired =
                prev !== undefined &&
                item.attempt.paired_with.includes(
                  prev.attempt.project.identifier,
                );
              return (
                <li key={item.attempt.id}>
                  <button
                    type="button"
                    className={[
                      styles.agendaItem,
                      i === index ? styles.agendaCurrent : "",
                      paired ? styles.agendaPaired : "",
                    ].join(" ")}
                    aria-current={i === index ? "true" : undefined}
                    onClick={() => setIndex(i)}
                  >
                    <span>
                      {i + 1}. {item.attempt.project.identifier}{" "}
                      {item.attempt.project.title}
                    </span>
                    {isDecided(item) ? (
                      <span className="nd-status" data-tone="success">
                        {item.attempt.decision?.outcome_label ?? "Decided"}
                      </span>
                    ) : skipped.has(item.attempt.id) ? (
                      <span className="nd-status" data-tone="quiet">
                        Skipped
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ol>

          {current && attempt && (
            <main className={styles.item} aria-label="Agenda item">
              <div className={styles.itemHeader}>
                <span className={styles.itemId}>
                  {attempt.project.identifier}
                </span>
                <h2 className={styles.itemTitle}>{attempt.project.title}</h2>
                <Link
                  to={projectPath(attempt.project.identifier)}
                  className={styles.itemLink}
                >
                  Open project
                </Link>
              </div>
              <p className={styles.itemMeta}>
                {attempt.checkpoint_label}, {attempt.project.phase_label}
                {attempt.paired_with.length > 0 &&
                  `, paired with ${attempt.paired_with.join(", ")}`}
              </p>
              <AttemptEvidence attempt={attempt} />
              {notice && (
                <p role="alert" className={styles.error}>
                  {notice}
                </p>
              )}
              {attempt.decision ? (
                <section className={styles.decided} aria-label="Decision">
                  <strong className={styles.decidedOutcome}>
                    {attempt.decision.outcome_label ?? "Decided"}
                  </strong>{" "}
                  <span className={styles.muted}>
                    {attempt.decision.decided_by_name &&
                      `by ${attempt.decision.decided_by_name} `}
                    on {formatDate(attempt.decision.decision_date)}
                  </span>
                  {attempt.decision.rationale && (
                    <p>{attempt.decision.rationale}</p>
                  )}
                </section>
              ) : isOpen && attempt.can_decide ? (
                <DecisionForm
                  key={attempt.id}
                  attemptId={attempt.id}
                  sessionId={session.id}
                  outcomes={attempt.outcomes}
                  describe={describe}
                  authorities={attempt.authorities}
                  decideAs={attempt.decide_as}
                  submitLabel="Record and next"
                  onSubmit={async (body) => {
                    await recordCheckpointDecision(
                      attempt.project.identifier,
                      attempt.checkpoint_key,
                      body,
                    );
                    setNotice(null);
                    const detail = await reload();
                    setIndex(nextUndecided(detail, index));
                  }}
                  onConflict={(message) => {
                    setNotice(message);
                    void reload().catch(() => undefined);
                  }}
                  extraActions={
                    <Button type="button" variant="secondary" onClick={skip}>
                      Skip
                    </Button>
                  }
                />
              ) : (
                <p className={styles.muted}>
                  {attempt.excluded_reason ??
                    (isOpen
                      ? "You cannot record a decision for this item."
                      : "This session is closed.")}
                </p>
              )}
            </main>
          )}
        </div>
      )}

      <Modal
        open={summaryOpen}
        onClose={() => setSummaryOpen(false)}
        title={isOpen ? "Close session" : "Session summary"}
      >
        <div className={styles.form}>
          <pre className={styles.summary} aria-label="Summary of outcomes">
            {sessionSummaryText(session)}
          </pre>
          {isOpen && decidedCount < items.length && (
            <p className={styles.muted}>
              {items.length - decidedCount} item
              {items.length - decidedCount === 1 ? " is" : "s are"} not decided.
              They stay open and can be taken into another session.
            </p>
          )}
          <ErrorNote message={closeError} />
          <div className="nd-dialog__actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setSummaryOpen(false)}
            >
              Back to the meeting
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void copySummary()}
            >
              {copied ? "Copied" : "Copy summary"}
            </Button>
            {isOpen && session.can_manage && (
              <Button
                type="button"
                disabled={closing}
                onClick={() => void confirmClose()}
              >
                Confirm close
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
