import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  getAssessment,
  saveAssessment,
  submitAssessment,
} from "../api/assessments";
import { Button } from "../shared/Button";
import { EmptyState } from "../shared/EmptyState";
import { LoadingState } from "../shared/LoadingState";
import { Modal } from "../shared/Modal";
import { Textarea } from "../shared/Textarea";
import { HelpMarkdown } from "../help/HelpMarkdown";
import { AssessmentQuestion } from "./AssessmentQuestion";
import { Chip } from "./Chip";
import {
  addWorkingDays,
  hasChanges,
  isAnswered,
  mergeAnswers,
  questionAnchor,
  questionCount,
  reviewerName,
  submissionWording,
  type AnswerValue,
  type AnswersBody,
  type AssessmentQuestion as QuestionData,
  type AssessmentQuestionnaire,
  type AssessmentView,
  type MissingQuestion,
} from "./assessmentTypes";
import { ErrorNote, errorText, formatDate } from "./ProjectCommonSection";
import styles from "./Assessment.module.css";
import { projectPath, projectsPath } from "./paths";

const AUTOSAVE_DELAY_MS = 800;
const DEFAULT_WAIT_DAYS = 5;

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "error"; message: string };

function localKey(questionnaireKey: string, questionKey: string): string {
  return `${questionnaireKey}/${questionKey}`;
}

function missingFromError(error: unknown): MissingQuestion[] | null {
  if (!(error instanceof ApiError)) return null;
  const detail = error.detail as { missing?: MissingQuestion[] } | undefined;
  return detail && Array.isArray(detail.missing) ? detail.missing : null;
}

function groupBySection(questionnaire: AssessmentQuestionnaire) {
  const known = new Set(questionnaire.sections.map((s) => s.key));
  const loose = questionnaire.questions.filter(
    (q) => q.section === null || !known.has(q.section),
  );
  const groups: {
    key: string;
    label: string;
    description: string;
    questions: QuestionData[];
  }[] = [];
  if (loose.length > 0) {
    groups.push({ key: "", label: "", description: "", questions: loose });
  }
  for (const section of questionnaire.sections) {
    const questions = questionnaire.questions.filter(
      (q) => q.section === section.key,
    );
    if (questions.length > 0) groups.push({ ...section, questions });
  }
  return groups;
}

function sectionAnchor(questionnaireKey: string, sectionKey: string): string {
  return `section-${questionnaireKey}-${sectionKey || "general"}`;
}

type RailEntry = {
  anchor: string;
  label: string;
  answered: number;
  total: number;
  flagged: boolean;
};

function scrollToAnchor(anchor: string) {
  document.getElementById(anchor)?.scrollIntoView?.({ block: "start" });
}

function SectionRail({ entries }: { entries: RailEntry[] }) {
  return (
    <nav className={styles.rail} aria-label="Sections">
      <ul className={styles.railList}>
        {entries.map((entry) => (
          <li key={entry.anchor}>
            <a
              href={`#${entry.anchor}`}
              className={styles.railLink}
              onClick={(e) => {
                e.preventDefault();
                scrollToAnchor(entry.anchor);
              }}
            >
              <span className={styles.railLabel}>{entry.label}</span>
              {entry.flagged && (
                <span
                  className={styles.railDot}
                  role="img"
                  aria-label="Has answers that need review"
                />
              )}
              <span
                className={`${styles.railCount} ${entry.answered === entry.total ? styles.railDone : ""}`}
              >
                {entry.answered}/{entry.total}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function useStuck() {
  const sentinel = useRef<HTMLDivElement | null>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      setStuck(Boolean(entry) && !entry!.isIntersecting);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { sentinel, stuck };
}

function SubmitSummary({ view }: { view: AssessmentView }) {
  const flagged = view.questionnaires.flatMap((qn) =>
    qn.questions.filter((q) => q.evaluation === "flagged"),
  );
  if (view.outcome_preview === "pass") {
    return <p>No answers need a review: this checkpoint passes right away.</p>;
  }
  const targets = view.would_send_to.map((t) => {
    const count = flagged.filter(
      (q) => q.reviewer?.authority_key === t.authority_key,
    ).length;
    const name = reviewerName(t);
    return count > 0 ? `${name} (${questionCount(count)})` : name;
  });
  const passDate = formatDate(
    addWorkingDays(new Date(), view.wait_days ?? DEFAULT_WAIT_DAYS),
  );
  return (
    <>
      <p>Goes to: {targets.join(", ")}</p>
      {view.outcome_preview === "window" ? (
        <p>Will pass on {passDate} unless a reviewer objects.</p>
      ) : (
        <p>
          Each of these teams records a decision before this checkpoint passes.
        </p>
      )}
    </>
  );
}

/** The self-assessment form of a checkpoint at `/projects/:identifier/assess/:checkpointKey`. */
export function AssessmentPage() {
  const { identifier = "", checkpointKey = "" } = useParams<{
    identifier: string;
    checkpointKey: string;
  }>();
  const navigate = useNavigate();
  const [view, setView] = useState<AssessmentView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [local, setLocal] = useState<Record<string, AnswerValue>>({});
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [confirming, setConfirming] = useState(false);
  const [recommendation, setRecommendation] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitMissing, setSubmitMissing] = useState<MissingQuestion[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const { sentinel, stuck } = useStuck();
  const pending = useRef<AnswersBody>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    let cancelled = false;
    getAssessment(identifier, checkpointKey)
      .then((v) => {
        if (!cancelled) setView(v);
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [identifier, checkpointKey]);

  const run = useCallback(async (): Promise<boolean> => {
    while (hasChanges(pending.current)) {
      const body = pending.current;
      pending.current = {};
      setSave({ kind: "saving" });
      try {
        setView(await saveAssessment(identifier, checkpointKey, body));
      } catch (e) {
        pending.current = mergeAnswers(body, pending.current);
        setSave({ kind: "error", message: errorText(e) });
        return false;
      }
    }
    setSave({ kind: "saved" });
    setDirty(new Set());
    return true;
  }, [identifier, checkpointKey]);

  const flush = useCallback((): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (inflight.current) return inflight.current;
    const promise = run().finally(() => {
      inflight.current = null;
    });
    inflight.current = promise;
    return promise;
  }, [run]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (hasChanges(pending.current)) void flush();
    },
    [flush],
  );

  function change(
    questionnaireKey: string,
    questionKey: string,
    field: "answers" | "notes",
    value: AnswerValue | string | null,
  ) {
    const key = localKey(questionnaireKey, questionKey);
    if (field === "answers") {
      setLocal((prev) => ({ ...prev, [key]: value as AnswerValue }));
      setDirty((prev) => new Set(prev).add(key));
    }
    pending.current = mergeAnswers(pending.current, {
      [field]: { [questionnaireKey]: { [questionKey]: value } },
    } as AnswersBody);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
  }

  const questionnaires = useMemo(() => {
    if (!view) return [];
    return view.questionnaires.map((qn) => ({
      ...qn,
      questions: qn.questions.map((q) => {
        const key = localKey(qn.key, q.key);
        const answer = key in local ? (local[key] ?? null) : q.answer;
        return {
          ...q,
          answer,
          evaluation: dirty.has(key) ? ("unanswered" as const) : q.evaluation,
        };
      }),
    }));
  }, [view, local, dirty]);

  async function startSubmit() {
    setSubmitError(null);
    setSubmitMissing([]);
    if (!(await flush())) return;
    setConfirming(true);
  }

  async function submit() {
    setSubmitting(true);
    setSubmitError(null);
    try {
      await submitAssessment(identifier, checkpointKey, {
        recommendation: recommendation.trim() || undefined,
      });
      navigate({
        pathname: projectPath(identifier),
        hash: `#checkpoint-${checkpointKey}`,
      });
    } catch (e) {
      const missing = missingFromError(e);
      if (missing) setSubmitMissing(missing);
      setSubmitError(
        missing
          ? "Answer every required question before submitting"
          : errorText(e),
      );
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  }

  const breadcrumb = (
    <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
      <Link to={projectsPath()}>Projects</Link>
      <span aria-hidden="true">›</span>
      <Link to={projectPath(identifier)}>{identifier}</Link>
      <span aria-hidden="true">›</span>
      <span>Self-assessment</span>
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
  if (!view) {
    return (
      <div className={styles.page}>
        {breadcrumb}
        <LoadingState block>Loading self-assessment…</LoadingState>
      </div>
    );
  }

  const readOnly = !view.can_edit;
  const missingList =
    submitMissing.length > 0 ? submitMissing : view.missing_questions;
  const needReview =
    view.flagged === 1 ? "1 needs review" : `${view.flagged} need review`;
  const submission = submissionWording(view.attempt_no);
  const progressPercent =
    view.total > 0 ? Math.round((view.answered / view.total) * 100) : 0;
  const railEntries: RailEntry[] = questionnaires.flatMap((qn) =>
    groupBySection(qn).map((group) => ({
      anchor: sectionAnchor(qn.key, group.key),
      label: group.label || qn.label,
      answered: group.questions.filter(
        (q) => q.required && isAnswered(q.answer),
      ).length,
      total: group.questions.filter((q) => q.required).length,
      flagged: group.questions.some((q) => q.evaluation === "flagged"),
    })),
  );
  const showRail = railEntries.length > 1;
  const earlier =
    view.previous_checkpoint_key &&
    view.previous_checkpoint_key !== view.checkpoint_key
      ? (view.previous_checkpoint_label ?? view.previous_checkpoint_key)
      : null;
  const changedLabel = earlier
    ? `Changed since the ${earlier}`
    : "Changed since last time";

  return (
    <div className={`${styles.page} ${showRail ? styles.pageWide : ""}`}>
      {breadcrumb}
      <h1 className={styles.heading}>{view.checkpoint_label}</h1>
      <p className={styles.groupIntro}>
        Answer each question. Answers that need no review need nothing more;
        other answers are reviewed by a specialist team. You see the result of
        each answer straight away and nothing is sent until you submit.
        {submission ? ` This is your ${submission}.` : ""}
      </p>
      {view.prefilled && (
        <p className={styles.groupIntro}>
          {earlier
            ? `Filled in from your ${earlier}.`
            : "Filled in from your earlier answers."}{" "}
          Nothing is sent until you submit.
        </p>
      )}
      {questionnaires.map((qn) =>
        qn.help ? (
          <div key={qn.key} className={styles.help}>
            <HelpMarkdown source={qn.help} variant="compact" />
          </div>
        ) : null,
      )}
      {readOnly && (
        <p className={styles.notice} role="status">
          <span>
            {view.status === "open"
              ? "This self-assessment has been submitted and is waiting for review. It is read-only; answer questions from reviewers on the project page."
              : view.status === "decided" || view.status === "withdrawn"
                ? "This self-assessment is closed and read-only."
                : "You can read this self-assessment but not change it."}
          </span>
          <Link to={`${projectPath(identifier)}#checkpoint-${checkpointKey}`}>
            Back to the project
          </Link>
        </p>
      )}
      <div ref={sentinel} className={styles.sentinel} aria-hidden="true" />
      <div
        className={`${styles.progressWrap} ${stuck ? styles.stuck : ""}`}
        data-stuck={stuck}
      >
        <div className={styles.progress} role="status" aria-label="Progress">
          <div className={styles.progressRow}>
            <span className={styles.progressText}>
              {view.answered} of {view.total} answered
            </span>
            {view.flagged > 0 && <Chip tone="warning">{needReview}</Chip>}
            {!readOnly && (
              <span
                className={`${styles.saveState} ${save.kind === "error" ? styles.saveError : ""}`}
              >
                {save.kind === "saving" && "Saving…"}
                {save.kind === "saved" && "Saved"}
                {save.kind === "error" && (
                  <>
                    Could not save: {save.message}{" "}
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      onClick={() => void flush()}
                    >
                      Retry
                    </Button>
                  </>
                )}
              </span>
            )}
          </div>
          <div
            className={styles.track}
            role="progressbar"
            aria-label="Answered questions"
            aria-valuemin={0}
            aria-valuemax={view.total}
            aria-valuenow={view.answered}
          >
            <div
              className={styles.trackFill}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </div>
      <div className={showRail ? styles.withRail : undefined}>
        {showRail && <SectionRail entries={railEntries} />}
        <div className={styles.main}>
          {questionnaires.map((qn) => (
            <section
              key={qn.key}
              className={styles.group}
              aria-label={qn.label}
            >
              {qn.label !== view.checkpoint_label && (
                <h2 className={styles.sectionTitle}>{qn.label}</h2>
              )}
              {qn.intro && <p className={styles.groupIntro}>{qn.intro}</p>}
              {groupBySection(qn).map((group) => (
                <div
                  key={group.key}
                  id={sectionAnchor(qn.key, group.key)}
                  className={`${styles.group} ${styles.anchored}`}
                >
                  {group.label && (
                    <>
                      <h3 className={styles.sectionTitle}>{group.label}</h3>
                      {group.description && (
                        <p className={styles.groupIntro}>{group.description}</p>
                      )}
                    </>
                  )}
                  {group.questions.map((q) => (
                    <AssessmentQuestion
                      key={q.key}
                      questionnaireKey={qn.key}
                      question={q}
                      readOnly={readOnly}
                      changedLabel={changedLabel}
                      onAnswer={(value) =>
                        change(qn.key, q.key, "answers", value)
                      }
                      onNote={(note) => change(qn.key, q.key, "notes", note)}
                    />
                  ))}
                </div>
              ))}
            </section>
          ))}
          {missingList.length > 0 && (
            <section className={styles.panel} aria-label="Still to answer">
              <h2 className={styles.sectionTitle}>
                Still to answer ({missingList.length})
              </h2>
              <ul className={styles.missingList}>
                {missingList.map((m) => (
                  <li key={`${m.questionnaire_key}/${m.question_key}`}>
                    <a
                      href={`#${questionAnchor(m.questionnaire_key, m.question_key)}`}
                      onClick={(e) => {
                        e.preventDefault();
                        document
                          .getElementById(
                            questionAnchor(m.questionnaire_key, m.question_key),
                          )
                          ?.scrollIntoView?.({ block: "center" });
                      }}
                    >
                      {m.text}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <ErrorNote message={submitError} />
          {!readOnly && (
            <div className={styles.actionsRow}>
              <Button
                type="button"
                disabled={
                  !view.can_submit || save.kind === "saving" || submitting
                }
                onClick={() => void startSubmit()}
              >
                Submit self-assessment
              </Button>
              <Link
                to={`${projectPath(identifier)}#checkpoint-${checkpointKey}`}
                className="nd-action"
              >
                Back to the project
              </Link>
            </div>
          )}
        </div>
      </div>
      {confirming && (
        <Modal
          open
          onClose={() => setConfirming(false)}
          title="Submit self-assessment"
        >
          <div className={styles.group}>
            <SubmitSummary view={view} />
            {view.outcome_preview !== "pass" && (
              <Textarea
                label="Message for the reviewers (optional)"
                rows={3}
                value={recommendation}
                onChange={(e) => setRecommendation(e.target.value)}
              />
            )}
            <div className="nd-dialog__actions">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setConfirming(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={submitting}
                onClick={() => void submit()}
              >
                Confirm and submit
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default AssessmentPage;
