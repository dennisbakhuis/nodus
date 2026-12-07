import { useState } from "react";
import { Chip } from "./Chip";
import {
  formatAnswer,
  questionAnchor,
  reviewerName,
  type AnswerValue,
  type AssessmentQuestion as QuestionData,
} from "./assessmentTypes";
import styles from "./Assessment.module.css";

type Props = {
  questionnaireKey: string;
  question: QuestionData;
  readOnly?: boolean;
  onAnswer?: (value: AnswerValue) => void;
  onNote?: (note: string | null) => void;
};

function Control({
  question,
  readOnly,
  onAnswer,
}: {
  question: QuestionData;
  readOnly: boolean;
  onAnswer: (value: AnswerValue) => void;
}) {
  const [draft, setDraft] = useState(
    question.type === "number" || question.type === "text"
      ? question.answer === null
        ? ""
        : String(question.answer)
      : "",
  );
  const name = `answer-${question.key}`;
  if (question.type === "yes_no") {
    return (
      <fieldset className={styles.choices} aria-label={question.text}>
        {[
          { label: "Yes", value: true },
          { label: "No", value: false },
        ].map((o) => (
          <label key={o.label} className={styles.choice}>
            <input
              type="radio"
              name={name}
              disabled={readOnly}
              checked={question.answer === o.value}
              onChange={() => onAnswer(o.value)}
            />
            {o.label}
          </label>
        ))}
      </fieldset>
    );
  }
  if (question.type === "choice") {
    return (
      <fieldset className={styles.choices} aria-label={question.text}>
        {question.options.map((o) => (
          <label key={o.key} className={styles.choice}>
            <input
              type="radio"
              name={name}
              disabled={readOnly}
              checked={question.answer === o.key}
              onChange={() => onAnswer(o.key)}
            />
            {o.label}
          </label>
        ))}
      </fieldset>
    );
  }
  if (question.type === "number") {
    return (
      <input
        type="number"
        className={styles.input}
        aria-label={question.text}
        disabled={readOnly}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Number(e.target.value);
          onAnswer(
            e.target.value.trim() === "" || !Number.isFinite(n) ? null : n,
          );
        }}
      />
    );
  }
  return (
    <textarea
      className={styles.input}
      style={{ maxWidth: "none" }}
      rows={3}
      aria-label={question.text}
      disabled={readOnly}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        onAnswer(e.target.value === "" ? null : e.target.value);
      }}
    />
  );
}

/** What the current answer means for the submitter: no review needed, or who will review it. */
export function EvaluationNote({ question }: { question: QuestionData }) {
  if (question.evaluation === "safe") {
    return (
      <p className={`${styles.evaluation} ${styles.safe}`}>
        <span aria-hidden="true">✓</span> No review needed
      </p>
    );
  }
  if (question.evaluation === "flagged") {
    return (
      <p className={`${styles.evaluation} ${styles.flagNote}`}>
        <strong>Will be reviewed by {reviewerName(question.reviewer)}</strong>
        {question.safe_text
          ? `. Answer that needs no review: ${question.safe_text}`
          : ""}
      </p>
    );
  }
  return null;
}

/** One question of a self-assessment: input by type, guidance, note and the live evaluation. */
export function AssessmentQuestion({
  questionnaireKey,
  question,
  readOnly = false,
  onAnswer,
  onNote,
}: Props) {
  const [noteOpen, setNoteOpen] = useState(Boolean(question.note));
  const [noteDraft, setNoteDraft] = useState(question.note ?? "");
  const flagged = question.evaluation === "flagged";
  const showNote = noteOpen || Boolean(question.note);
  return (
    <div
      id={questionAnchor(questionnaireKey, question.key)}
      className={`${styles.question} ${flagged ? styles.questionFlagged : ""}`}
      data-evaluation={question.evaluation}
    >
      <p className={styles.questionHeader}>
        <span>{question.text}</span>
        {!question.required && <Chip>Optional</Chip>}
      </p>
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
      <Control
        question={question}
        readOnly={readOnly || !onAnswer}
        onAnswer={(value) => onAnswer?.(value)}
      />
      {question.changed && (
        <>
          <span className={styles.changed}>Changed since last time</span>
          <p className={styles.previous}>
            Previously: {formatAnswer(question, question.previous_answer)}
          </p>
        </>
      )}
      <EvaluationNote question={question} />
      {showNote ? (
        <label className={styles.noteField}>
          Note
          <textarea
            className={styles.input}
            style={{ maxWidth: "none" }}
            rows={2}
            disabled={readOnly || !onNote}
            value={noteDraft}
            onChange={(e) => {
              setNoteDraft(e.target.value);
              onNote?.(e.target.value === "" ? null : e.target.value);
            }}
          />
        </label>
      ) : (
        !readOnly && (
          <button
            type="button"
            className={styles.noteField}
            style={{
              alignSelf: "flex-start",
              background: "none",
              border: "none",
              padding: 0,
              color: "var(--color-brand-dark-blue)",
              cursor: "pointer",
              textDecoration: "underline",
              font: "inherit",
            }}
            onClick={() => setNoteOpen(true)}
          >
            Add a note
          </button>
        )
      )}
    </div>
  );
}
