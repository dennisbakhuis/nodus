import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { getDecisionAttempt } from "../api/decisions";
import { getProject, recordCheckpointDecision } from "../api/funnel";
import { getVersion } from "../api/methods";
import { EmptyState } from "../shared/EmptyState";
import { LoadingState } from "../shared/LoadingState";
import { AttemptEvidence } from "./AttemptEvidence";
import { DecisionForm } from "./DecisionForm";
import { describeOutcome } from "./ProjectCheckpointDialog";
import { errorText } from "./ProjectCommonSection";
import { behalfDefault, missingOf } from "./ProjectDecideDialog";
import type { MethodDefinition } from "./methodTypes";
import { deciderText } from "./projectNextStep";
import type {
  CheckpointView,
  DecisionAttemptView,
  ProjectDetail,
} from "./projectTypes";
import styles from "./Assessment.module.css";
import { projectPath, projectsPath, reviewPath } from "./paths";

type LoadState =
  | { kind: "loading" }
  | {
      kind: "ready";
      detail: ProjectDetail;
      checkpoint: CheckpointView;
      attempt: DecisionAttemptView;
    }
  | { kind: "nothing_open"; detail: ProjectDetail; label: string }
  | { kind: "error"; message: string };

/**
 * Load the project and the open submission of one of its checkpoints.
 *
 * @param identifier - The project identifier.
 * @param checkpointKey - The checkpoint whose open submission is decided.
 */
async function loadDecision(
  identifier: string,
  checkpointKey: string,
): Promise<LoadState> {
  const detail = await getProject(identifier);
  const checkpoint =
    detail.current_phase.checkpoints.find((c) => c.key === checkpointKey) ??
    null;
  if (!checkpoint?.open_attempt) {
    return {
      kind: "nothing_open",
      detail,
      label: checkpoint?.label ?? checkpointKey,
    };
  }
  const attempt = await getDecisionAttempt(checkpoint.open_attempt.id);
  if (attempt.status !== "open") {
    return { kind: "nothing_open", detail, label: checkpoint.label };
  }
  return { kind: "ready", detail, checkpoint, attempt };
}

/** The decision on a submitted checkpoint at `/projects/:identifier/decide/:checkpointKey`. */
export function DecisionPage() {
  const { identifier = "", checkpointKey = "" } = useParams<{
    identifier: string;
    checkpointKey: string;
  }>();
  const navigate = useNavigate();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [definition, setDefinition] = useState<MethodDefinition | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    loadDecision(identifier, checkpointKey)
      .then(setState)
      .catch((e: unknown) => {
        const message =
          e instanceof ApiError && e.status === 404
            ? `Project ${identifier} was not found.`
            : errorText(e);
        setState({ kind: "error", message });
      });
  }, [identifier, checkpointKey]);

  useEffect(() => {
    setState({ kind: "loading" });
    load();
  }, [load]);

  const methodKey = state.kind === "ready" ? state.detail.method.key : null;
  const methodVersion =
    state.kind === "ready" ? state.detail.method.version : null;
  useEffect(() => {
    if (methodKey === null || methodVersion === null) return;
    let cancelled = false;
    getVersion(methodKey, methodVersion)
      .then((v) => {
        if (!cancelled) setDefinition(v.definition);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [methodKey, methodVersion]);

  const breadcrumb = (
    <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
      <Link to={projectsPath()}>Projects</Link>
      <span aria-hidden="true">›</span>
      <Link to={projectPath(identifier)}>{identifier}</Link>
      <span aria-hidden="true">›</span>
      <span>Decide</span>
    </nav>
  );
  const back = <Link to={projectPath(identifier)}>Back to the project</Link>;

  if (state.kind === "loading") {
    return (
      <div className={styles.page}>
        {breadcrumb}
        <LoadingState block>Loading the submission…</LoadingState>
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className={styles.page}>
        {breadcrumb}
        <EmptyState>{state.message}</EmptyState>
        {back}
      </div>
    );
  }
  if (state.kind === "nothing_open") {
    return (
      <div className={styles.page}>
        {breadcrumb}
        <h1 className={styles.heading}>Decide: {state.label}</h1>
        {notice && (
          <p role="alert" className={styles.plain}>
            {notice}
          </p>
        )}
        <p className={styles.plain}>
          {state.label} has no open submission to decide. It may have been
          decided or withdrawn already.
        </p>
        {back}
      </div>
    );
  }

  const { detail, checkpoint, attempt } = state;
  const who = attempt.decider_names?.length
    ? attempt.decider_names
    : attempt.authorities.map((a) => a.label);
  const reviewing =
    attempt.review_mode === "window" || attempt.review_mode === "decide";
  const overrideOnly =
    attempt.decide_as.length > 0 &&
    attempt.decide_as.every((d) => d.mode === "admin_override");
  const notDecider = attempt.caller_role && attempt.caller_role !== "decider";

  return (
    <div className={styles.page}>
      {breadcrumb}
      <header className={styles.group}>
        <h1 className={styles.heading}>Decide: {attempt.checkpoint_label}</h1>
        <p className={styles.subject}>
          <strong>
            {detail.identifier} {detail.title}
          </strong>
        </p>
        <p className={styles.groupIntro}>
          {deciderText(who)} {who.length > 1 ? "decide" : "decides"}.
        </p>
        {back}
      </header>
      <section className={styles.panel} aria-label="Submission">
        <AttemptEvidence attempt={attempt} />
      </section>
      <section
        className={`${styles.panel} ${styles.response}`}
        aria-label="Your decision"
      >
        <h2 className={styles.sectionTitle}>
          {notDecider ? "Record the decision" : "Your decision"}
        </h2>
        {notice && (
          <p role="alert" className={styles.groupIntro}>
            {notice}
          </p>
        )}
        {reviewing ? (
          <p className={styles.groupIntro}>
            This submission is reviewed, not decided.{" "}
            <Link to={reviewPath(detail.identifier, attempt.id)}>
              Open the review
            </Link>
          </p>
        ) : attempt.can_decide ? (
          <DecisionForm
            attemptId={attempt.id}
            outcomes={attempt.outcomes}
            describe={(o) => describeOutcome(o, detail, checkpoint, definition)}
            authorities={attempt.authorities}
            decideAs={attempt.decide_as}
            submitLabel="Record decision"
            warning={
              overrideOnly
                ? "You are not one of the deciders. This is recorded as an override by an administrator and is logged."
                : null
            }
            blockedBy={attempt.blocked_by ?? checkpoint.blocked_by}
            criteria={attempt.criteria ?? []}
            explainUnticked={
              (attempt.rule ?? checkpoint.rule) === "team_records"
            }
            outcomeHint={attempt.outcome_hint}
            missing={missingOf(attempt, checkpoint)}
            onBehalfDefault={behalfDefault(attempt)}
            onSubmit={(body) =>
              recordCheckpointDecision(detail.identifier, checkpoint.key, body)
            }
            onDone={() => navigate(projectPath(detail.identifier))}
            onConflict={(message) => {
              setNotice(message);
              load();
            }}
          />
        ) : (
          <p className={styles.groupIntro}>
            {attempt.excluded_reason ??
              "You cannot record a decision on this submission."}
          </p>
        )}
      </section>
    </div>
  );
}

export default DecisionPage;
