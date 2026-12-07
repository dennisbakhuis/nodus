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
import { AssessmentQuestion } from "./AssessmentQuestion";
import {
  addWorkingDays,
  hasChanges,
  mergeAnswers,
  questionAnchor,
  questionCount,
  reviewerName,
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

function SubmitSummary({ view }: { view: AssessmentView }) {
  const flagged = view.questionnaires.flatMap((qn) =>
    qn.questions.filter((q) => q.evaluation === "flagged"),
  );
  if (view.outcome_preview === "pass") {
    return (
      <p>
        All answers are in the safe range: this checkpoint passes right away.
      </p>
    );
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
    view.flagged === 1
      ? "1 answer needs a review"
      : `${view.flagged} answers need a review`;

  return (
    <div className={styles.page}>
      {breadcrumb}
      <h1 className={styles.heading}>
        Self-assessment: {view.checkpoint_label}
      </h1>
      <p className={styles.groupIntro}>
        Answer each question. Answers in the safe range need nothing more; other
        answers are reviewed by a specialist team. You see the result of each
        answer straight away and nothing is sent until you submit.
        {view.attempt_no ? ` This is attempt ${view.attempt_no}.` : ""}
      </p>
      {readOnly && (
        <p className={styles.panel} role="status">
          {view.status === "open"
            ? "This self-assessment has been submitted and is waiting for review. It is read-only; answer questions from reviewers on the project page."
            : view.status === "decided" || view.status === "withdrawn"
              ? "This self-assessment is closed and read-only."
              : "You can read this self-assessment but not change it."}{" "}
          <Link to={`${projectPath(identifier)}#checkpoint-${checkpointKey}`}>
            Back to the project
          </Link>
        </p>
      )}
      <div className={styles.progress} role="status" aria-label="Progress">
        <span>
          {view.answered} of {view.total} answered
          {view.flagged > 0 ? ` · ${needReview}` : ""}
        </span>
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
      {questionnaires.map((qn) => (
        <section key={qn.key} className={styles.group} aria-label={qn.label}>
          <h2 className={styles.sectionTitle}>{qn.label}</h2>
          {qn.intro && <p className={styles.groupIntro}>{qn.intro}</p>}
          {groupBySection(qn).map((group) => (
            <div key={group.key} className={styles.group}>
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
                  onAnswer={(value) => change(qn.key, q.key, "answers", value)}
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
            disabled={!view.can_submit || save.kind === "saving" || submitting}
            onClick={() => void startSubmit()}
          >
            Submit self-assessment
          </Button>
          <Link
            to={`${projectPath(identifier)}#checkpoint-${checkpointKey}`}
            className={`${styles.linkButton} ${styles.linkSecondary}`}
          >
            Back to the project
          </Link>
        </div>
      )}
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
            <div className={styles.actionsRow}>
              <Button
                type="button"
                disabled={submitting}
                onClick={() => void submit()}
              >
                Confirm and submit
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setConfirming(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default AssessmentPage;
