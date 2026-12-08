import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getAttempt } from "../api/decisions";
import { EmptyState } from "../shared/EmptyState";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import {
  formatAnswer,
  reviewerName,
  submissionWording,
  type AnswerValue,
  type ReviewQuestion,
} from "./assessmentTypes";
import { Chip } from "./Chip";
import { ReviewStatusChips } from "./CheckpointStateBanner";
import { ObjectionClock } from "./ObjectionClock";
import { ReviewForm } from "./ReviewForm";
import { errorText, formatDate } from "./ProjectCommonSection";
import type { AttemptView } from "./decisionTypes";
import styles from "./Assessment.module.css";
import { projectPath, projectsPath } from "./paths";

type Diff = NonNullable<AttemptView["assessment"]>["diff"];

function ReviewQuestionCard({
  question,
  previous,
}: {
  question: ReviewQuestion;
  previous: { value: AnswerValue } | null;
}) {
  const flagged = question.evaluation === "flagged";
  return (
    <div
      className={`${styles.question} ${flagged ? styles.questionFlagged : ""}`}
      data-evaluation={question.evaluation}
    >
      <p className={styles.questionHeader}>
        <span>{question.text}</span>
        <span className={styles.required}>{question.questionnaire_label}</span>
      </p>
      {flagged && question.reviewer && (
        <p className={styles.teamLine}>
          <Chip tone="warning" title="The team that owns this question">
            {reviewerName(question.reviewer)}
          </Chip>
        </p>
      )}
      <p className={styles.plain}>
        Answer: <strong>{formatAnswer(question, question.answer)}</strong>
      </p>
      {flagged && question.safe_text && (
        <p className={styles.previous}>
          Answer that needs no review: {question.safe_text}
        </p>
      )}
      {question.note && <p className={styles.pre}>Note: {question.note}</p>}
      {previous && (
        <>
          <span className={`nd-status ${styles.changed}`} data-tone="info">
            Changed
          </span>
          <p className={styles.previous}>
            Previously: {formatAnswer(question, previous.value)}
          </p>
        </>
      )}
      {question.guidance && (
        <p className={styles.guidance}>
          {question.guidance}
          {question.guidance_url && (
            <>
              {" "}
              <a href={question.guidance_url} target="_blank" rel="noreferrer">
                More guidance
              </a>
            </>
          )}
        </p>
      )}
    </div>
  );
}

function previousOf(
  question: ReviewQuestion,
  diff: Diff,
): { value: AnswerValue } | null {
  const entry = diff.find(
    (d) =>
      d.questionnaire_key === question.questionnaire_key &&
      d.question_key === question.key,
  );
  if (entry) return { value: entry.before };
  return question.changed ? { value: question.previous_answer } : null;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The review of a self-assessment at `/projects/:identifier/review/:attemptId`. */
export function ReviewPage() {
  const { identifier = "", attemptId = "" } = useParams<{
    identifier: string;
    attemptId: string;
  }>();
  const [attempt, setAttempt] = useState<AttemptView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recorded, setRecorded] = useState(false);

  const load = useCallback(() => {
    getAttempt(attemptId)
      .then((a) => setAttempt(a))
      .catch((e: unknown) => setLoadError(errorText(e)));
  }, [attemptId]);

  useEffect(() => {
    setAttempt(null);
    setLoadError(null);
    load();
  }, [load]);

  const breadcrumb = (
    <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
      <Link to={projectsPath()}>Projects</Link>
      <span aria-hidden="true">›</span>
      <Link to={projectPath(identifier)}>{identifier}</Link>
      <span aria-hidden="true">›</span>
      <span>Review</span>
    </nav>
  );

  if (loadError) {
    return (
      <div className={styles.page}>
        {breadcrumb}
        <EmptyState>{loadError}</EmptyState>
      </div>
    );
  }
  if (!attempt) {
    return (
      <div className={styles.page}>
        {breadcrumb}
        <LoadingState block>Loading review…</LoadingState>
      </div>
    );
  }

  const assessment = attempt.assessment ?? null;
  const mine = new Set(
    (attempt.review_as ?? attempt.decide_as).map((d) => d.authority_key),
  );
  const flagged = assessment?.flagged ?? [];
  const forMyTeam = flagged.filter(
    (q) => q.reviewer && mine.has(q.reviewer.authority_key),
  );
  const forOthers = flagged.filter((q) => !forMyTeam.includes(q));
  const diff = assessment?.diff ?? [];
  const canReview = attempt.can_review ?? attempt.can_decide;
  const windowMode = attempt.review_mode === "window";
  const open = attempt.status === "open";
  const submission = submissionWording(attempt.attempt_no);

  return (
    <div className={styles.page}>
      {breadcrumb}
      <header className={styles.group}>
        <h1 className={styles.heading}>Review: {attempt.checkpoint_label}</h1>
        <p className={styles.subject}>
          <strong>
            {attempt.project.identifier} {attempt.project.title}
          </strong>
        </p>
        {attempt.ask && <p className={styles.plain}>{attempt.ask}</p>}
        {(submission || attempt.submitted_by_name || attempt.submitted_at) && (
          <p className={styles.groupIntro}>
            {[
              submission ? capitalise(submission) : null,
              attempt.submitted_by_name
                ? `Submitted by ${attempt.submitted_by_name}${
                    attempt.submitted_at
                      ? ` on ${formatDate(attempt.submitted_at)}`
                      : ""
                  }`
                : attempt.submitted_at
                  ? `Submitted on ${formatDate(attempt.submitted_at)}`
                  : null,
            ]
              .filter(Boolean)
              .join(". ")}
          </p>
        )}
        {open && (
          <ObjectionClock
            startAt={attempt.submitted_at}
            dueAt={attempt.due_at}
            remainingDays={attempt.remaining_days}
            paused={attempt.paused}
            audience="reviewer"
          />
        )}
        <ReviewStatusChips authorities={attempt.authorities} />
        <Link to={projectPath(attempt.project.identifier)}>
          Open the project
        </Link>
      </header>
      {recorded && (
        <StatusBanner variant="success" message="Your review was recorded." />
      )}
      {attempt.recommendation && (
        <section className={styles.panel} aria-label="Message from the team">
          <strong>Message from the team</strong>
          <p className={styles.pre}>{attempt.recommendation}</p>
        </section>
      )}
      {assessment && (
        <>
          {diff.length > 0 ? (
            <section className={styles.panel} aria-label="Changes">
              <h2 className={styles.sectionTitle}>
                Changed since the previous submission ({diff.length})
              </h2>
              <ul className={styles.missingList}>
                {diff.map((d) => (
                  <li key={`${d.questionnaire_key}/${d.question_key}`}>
                    {d.text}: {String(d.before ?? "no answer")} to{" "}
                    {String(d.after ?? "no answer")}
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            assessment.previous_attempt_id && (
              <p className={styles.groupIntro}>
                No answers changed since the previous submission.
              </p>
            )
          )}
          <section className={styles.group} aria-label="Flagged for your team">
            <h2 className={styles.sectionTitle}>
              Flagged for your team ({forMyTeam.length})
            </h2>
            {forMyTeam.length === 0 && (
              <p className={styles.groupIntro}>
                No flagged answers are assigned to your team.
              </p>
            )}
            {forMyTeam.map((q) => (
              <ReviewQuestionCard
                key={`${q.questionnaire_key}/${q.key}`}
                question={q}
                previous={previousOf(q, diff)}
              />
            ))}
          </section>
          {forOthers.length > 0 && (
            <section
              className={styles.group}
              aria-label="Flagged for other teams"
            >
              <h2 className={styles.sectionTitle}>
                Flagged for other teams ({forOthers.length})
              </h2>
              {forOthers.map((q) => (
                <ReviewQuestionCard
                  key={`${q.questionnaire_key}/${q.key}`}
                  question={q}
                  previous={previousOf(q, diff)}
                />
              ))}
            </section>
          )}
          <details className={styles.disclosure}>
            <summary>All other answers ({assessment.others.length})</summary>
            <div className={styles.group}>
              {assessment.others.map((q) => (
                <ReviewQuestionCard
                  key={`${q.questionnaire_key}/${q.key}`}
                  question={q}
                  previous={previousOf(q, diff)}
                />
              ))}
            </div>
          </details>
        </>
      )}
      <section
        className={`${styles.panel} ${styles.response}`}
        aria-label="Your review"
      >
        <h2 className={styles.sectionTitle}>
          {windowMode ? "Your response" : "Your review"}
        </h2>
        {canReview && open ? (
          <ReviewForm
            key={(attempt.review_as ?? attempt.decide_as)
              .map((d) => d.authority_key)
              .join(",")}
            attempt={attempt}
            onRecorded={(next) => {
              setAttempt(next);
              setRecorded(true);
            }}
            onConflict={load}
          />
        ) : attempt.can_object_late ? (
          <ReviewForm
            attempt={attempt}
            late
            onRecorded={setAttempt}
            onConflict={load}
          />
        ) : attempt.excluded_reason ? (
          <p className={styles.groupIntro}>{attempt.excluded_reason}</p>
        ) : (
          <p className={styles.groupIntro}>
            {recorded
              ? "Thank you. Nothing more is needed from you."
              : open
                ? "You cannot record a review on this submission."
                : "This review is closed."}
          </p>
        )}
      </section>
    </div>
  );
}

export default ReviewPage;
