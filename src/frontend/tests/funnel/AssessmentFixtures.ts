import type {
  AssessmentQuestion,
  AssessmentQuestionnaire,
  AssessmentView,
  ReviewQuestion,
} from "../../src/funnel/assessmentTypes";
import type { AttemptView } from "../../src/funnel/decisionTypes";
import { attemptView, authority, outcomes } from "./DecisionFixtures";

export function question(
  overrides: Partial<AssessmentQuestion> = {},
): AssessmentQuestion {
  return {
    key: "q1",
    text: "Does it process personal data?",
    type: "yes_no",
    options: [],
    safe: false,
    safe_text: "No",
    required: true,
    section: null,
    guidance: "Think of names and e-mail addresses.",
    guidance_url: null,
    answer: null,
    note: null,
    evaluation: "missing",
    reviewer: {
      authority_key: "security",
      label: "Security",
      team_name: "Security team",
    },
    previous_answer: null,
    changed: false,
    ...overrides,
  };
}

export function questionnaire(
  questions: AssessmentQuestion[],
  overrides: Partial<AssessmentQuestionnaire> = {},
): AssessmentQuestionnaire {
  return {
    key: "sec",
    label: "Security questions",
    intro: "Answer for the pilot environment.",
    sections: [],
    on_safe: "pass",
    on_flagged: "objection_window",
    wait_days: 5,
    questions,
    answered: 0,
    total: questions.length,
    flagged: 0,
    missing: 0,
    ...overrides,
  };
}

export function assessmentView(
  overrides: Partial<AssessmentView> = {},
): AssessmentView {
  const questions = [question()];
  return {
    checkpoint_key: "pilot-check",
    checkpoint_label: "Pilot check",
    attempt_id: null,
    status: "new",
    attempt_no: null,
    questionnaires: [questionnaire(questions)],
    answered: 0,
    total: 1,
    flagged: 0,
    missing: 1,
    missing_questions: [
      {
        questionnaire_key: "sec",
        question_key: "q1",
        text: questions[0]!.text,
      },
    ],
    would_send_to: [],
    outcome_preview: "pass",
    wait_days: null,
    previous_attempt_id: null,
    changed_questions: [],
    snapshot_taken_at: null,
    updated_at: null,
    can_edit: true,
    can_submit: false,
    ...overrides,
  };
}

export function reviewQuestion(
  overrides: Partial<ReviewQuestion> = {},
): ReviewQuestion {
  return {
    ...question({ answer: true, evaluation: "flagged" }),
    questionnaire_key: "sec",
    questionnaire_label: "Security questions",
    ...overrides,
  };
}

export function reviewAttempt(
  overrides: Partial<AttemptView> = {},
): AttemptView {
  return attemptView({
    id: "rev1",
    checkpoint_key: "pilot-check",
    checkpoint_label: "Pilot check",
    ask: "Security team: review Pilot check",
    review_mode: "decide",
    due_at: null,
    paused: false,
    remaining_days: null,
    flagged_count: 1,
    awaiting: ["Security team"],
    authorities: [
      authority({
        key: "security",
        label: "Security",
        team: { id: "t2", name: "Security team" },
      }),
    ],
    outcomes,
    decide_as: [{ authority_key: "security", mode: "member" }],
    review_as: [{ authority_key: "security", mode: "member" }],
    can_decide: true,
    can_review: true,
    assessment: {
      flagged: [reviewQuestion()],
      others: [],
      diff: [],
      previous_attempt_id: null,
    },
    ...overrides,
  });
}
