/**
 * Types of the self-assessment API (`/api/funnel`) and the wording and date
 * helpers the assessment and review screens share.
 */

export type AnswerValue = boolean | string | number | string[] | null;
export type Evaluation = "safe" | "flagged" | "missing" | "unanswered";
export type QuestionType = "yes_no" | "choice" | "number" | "text";
export type ReviewResult =
  | "approve"
  | "approve_with_conditions"
  | "reject"
  | "more_info";

export type QuestionReviewer = {
  authority_key: string;
  label: string;
  team_name: string | null;
};

export type AssessmentQuestion = {
  key: string;
  text: string;
  type: QuestionType;
  options: { key: string; label: string }[];
  safe: boolean | string[] | { min: number | null; max: number | null } | null;
  safe_text: string | null;
  required: boolean;
  section: string | null;
  guidance: string;
  guidance_url: string | null;
  answer: AnswerValue;
  note: string | null;
  evaluation: Evaluation;
  reviewer: QuestionReviewer | null;
  previous_answer: AnswerValue;
  changed: boolean;
};

export type ReviewQuestion = AssessmentQuestion & {
  questionnaire_key: string;
  questionnaire_label: string;
};

export type AssessmentQuestionnaire = {
  key: string;
  label: string;
  intro: string;
  help?: string | null;
  sections: { key: string; label: string; description: string }[];
  on_safe: "pass" | "notify_wait";
  on_flagged: "decide" | "objection_window";
  wait_days: number | null;
  questions: AssessmentQuestion[];
  answered: number;
  total: number;
  flagged: number;
  missing: number;
};

export type AssessmentStatus =
  | "new"
  | "draft"
  | "open"
  | "decided"
  | "withdrawn";
export type OutcomePreview = "pass" | "window" | "decide";

export type MissingQuestion = {
  questionnaire_key: string;
  question_key: string;
  text: string;
};

export type AssessmentView = {
  checkpoint_key: string;
  checkpoint_label: string;
  attempt_id: string | null;
  status: AssessmentStatus;
  attempt_no: number | null;
  questionnaires: AssessmentQuestionnaire[];
  answered: number;
  total: number;
  flagged: number;
  missing: number;
  missing_questions: MissingQuestion[];
  would_send_to: QuestionReviewer[];
  outcome_preview: OutcomePreview;
  wait_days: number | null;
  previous_attempt_id: string | null;
  previous_checkpoint_key?: string | null;
  previous_checkpoint_label?: string | null;
  /** True when a new or draft assessment started from earlier answers. */
  prefilled?: boolean;
  changed_questions: { questionnaire_key: string; question_key: string }[];
  snapshot_taken_at: string | null;
  updated_at: string | null;
  can_edit: boolean;
  can_submit: boolean;
};

export type AnswersBody = {
  answers?: Record<string, Record<string, AnswerValue>>;
  notes?: Record<string, Record<string, string | null>>;
};

export type AssessmentSubmitBody = {
  recommendation?: string;
  evidence?: { label: string; url: string }[];
};

export type ReplyBody = AnswersBody & { text: string };

export type ReviewCondition = {
  text: string;
  owner_name?: string | null;
  due_date?: string | null;
};

export type ReviewBody = {
  result: ReviewResult;
  authority_key?: string | null;
  outcome_key?: string | null;
  rationale?: string | null;
  conditions?: ReviewCondition[];
  stop_reason?: string | null;
  lesson_learned?: string | null;
  on_behalf?: string | null;
};

export type ReviewsWaitingScope = "mine" | "all";

/**
 * Merge two autosave bodies; values of the second win.
 *
 * @param first - The earlier changes.
 * @param second - The later changes.
 */
export function mergeAnswers(
  first: AnswersBody,
  second: AnswersBody,
): AnswersBody {
  const merged: AnswersBody = {};
  for (const field of ["answers", "notes"] as const) {
    const a = first[field] ?? {};
    const b = second[field] ?? {};
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    if (keys.size === 0) continue;
    const out: Record<string, Record<string, never>> = {};
    for (const key of keys) {
      out[key] = { ...a[key], ...b[key] } as Record<string, never>;
    }
    (merged as Record<string, unknown>)[field] = out;
  }
  return merged;
}

/**
 * Whether an autosave body carries any change.
 *
 * @param body - The pending changes.
 */
export function hasChanges(body: AnswersBody): boolean {
  return (
    Object.keys(body.answers ?? {}).length > 0 ||
    Object.keys(body.notes ?? {}).length > 0
  );
}

/**
 * An answer as the reader would say it.
 *
 * @param question - The question the value answers.
 * @param value - The stored answer.
 */
export function formatAnswer(
  question: Pick<AssessmentQuestion, "type" | "options">,
  value: AnswerValue,
): string {
  if (value === null || value === undefined || value === "") {
    return "No answer";
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    return value.map((v) => formatAnswer(question, v)).join(", ");
  }
  if (question.type === "choice") {
    return (
      question.options.find((o) => o.key === value)?.label ?? String(value)
    );
  }
  return String(value);
}

/**
 * Name of the team (else the authority) that reviews a question.
 *
 * @param reviewer - The reviewer of the question, when there is one.
 */
export function reviewerName(reviewer: QuestionReviewer | null): string {
  return reviewer ? (reviewer.team_name ?? reviewer.label) : "a reviewer";
}

function isoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isWeekday(date: Date): boolean {
  const day = date.getDay();
  return day !== 0 && day !== 6;
}

/**
 * The date that lies a number of working days after a start date.
 *
 * @param start - The first day to count from; it is not counted itself.
 * @param days - Working days to add (weekends are skipped).
 * @returns The date as `YYYY-MM-DD`.
 */
export function addWorkingDays(start: Date, days: number): string {
  const date = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  let left = days;
  while (left > 0) {
    date.setDate(date.getDate() + 1);
    if (isWeekday(date)) left -= 1;
  }
  return isoDate(date);
}

/**
 * Working days from a start date to a due date (negative when past).
 *
 * @param dueAt - A `YYYY-MM-DD` date or ISO timestamp.
 * @param now - The day to count from.
 */
export function workingDaysLeft(dueAt: string, now: Date): number {
  const due = new Date(dueAt.length === 10 ? `${dueAt}T00:00:00` : dueAt);
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const to = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  if (to.getTime() === from.getTime()) return 0;
  const step = to > from ? 1 : -1;
  let count = 0;
  const cursor = new Date(from);
  while (cursor.getTime() !== to.getTime()) {
    cursor.setDate(cursor.getDate() + step);
    if (isWeekday(cursor)) count += step;
  }
  return count;
}

/**
 * "1 question" or "3 questions".
 *
 * @param count - How many questions.
 */
export function questionCount(count: number): string {
  return count === 1 ? "1 question" : `${count} questions`;
}

/**
 * Anchor id of a question on the assessment page.
 *
 * @param questionnaireKey - Key of the questionnaire.
 * @param questionKey - Key of the question.
 */
export function questionAnchor(
  questionnaireKey: string,
  questionKey: string,
): string {
  return `question-${questionnaireKey}-${questionKey}`;
}

const ORDINALS = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
];

/**
 * "second submission" and so on; nothing for the first submission.
 *
 * @param attemptNo - Number of the attempt, counted from 1.
 * @returns The wording, or null for the first or an unknown attempt.
 */
export function submissionWording(
  attemptNo: number | null | undefined,
): string | null {
  if (!attemptNo || attemptNo < 2) return null;
  const ordinal = ORDINALS[attemptNo - 1];
  return ordinal ? `${ordinal} submission` : `submission ${attemptNo}`;
}

/**
 * Whether an answer has been given.
 *
 * @param value - The stored or local answer.
 */
export function isAnswered(value: AnswerValue | undefined): boolean {
  if (value === null || value === undefined || value === "") return false;
  return !Array.isArray(value) || value.length > 0;
}
