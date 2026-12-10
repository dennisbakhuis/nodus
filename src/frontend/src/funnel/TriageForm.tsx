import { Icon, type IconName } from "../shared/Icon";
import { Textarea } from "../shared/Textarea";
import {
  triageDetail,
  triageHeadline,
  type IntakeAnswers,
  type IntakeQuestion,
  type TriageResult,
} from "./proposalTypes";
import styles from "./Proposals.module.css";

type Props = {
  questions: IntakeQuestion[];
  answers: IntakeAnswers;
  onAnswer: (key: string, value: boolean) => void;
  result: TriageResult | null;
  checking?: boolean;
  justification: string;
  onJustification: (value: string) => void;
  justificationError?: string;
  disabled?: boolean;
  stopBlocks?: boolean;
};

/** The result of a triage in plain words, shown inline under the questions. */
export function TriageResultNote({ result }: { result: TriageResult }) {
  const headline = triageHeadline(result);
  if (!headline) return null;
  const detail = triageDetail(result);
  const [tone, icon]: [string, IconName] =
    result.kind === "stop"
      ? ["warning", "warning"]
      : result.kind === "method"
        ? ["info", "info"]
        : ["success", "check"];
  return (
    <div
      className={`nd-banner ${styles.result}`}
      data-tone={tone}
      role="status"
    >
      <Icon name={icon} />
      <div className={`nd-banner__text ${styles.resultBody}`}>
        <span className={styles.resultHeadline}>{headline}</span>
        {detail && <span>{detail}</span>}
        {result.missing.length > 0 && (
          <span className={styles.help}>
            {result.missing.length === 1
              ? "1 question is not answered yet."
              : `${result.missing.length} questions are not answered yet.`}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Yes/no intake questions with the computed triage result.
 *
 * With validated intake the result is advice: after a "stop" result a
 * justification is required to submit. With ``stopBlocks`` (direct intake)
 * a "stop" result does not start a project, so no justification is asked.
 */
export function TriageForm({
  questions,
  answers,
  onAnswer,
  result,
  checking = false,
  justification,
  onJustification,
  justificationError,
  disabled = false,
  stopBlocks = false,
}: Props) {
  return (
    <div className={styles.stack}>
      {questions.map((q) => {
        const value = answers[q.key];
        return (
          <fieldset key={q.key} className={styles.question}>
            <legend className={styles.questionText}>{q.text}</legend>
            {q.help && <p className={styles.help}>{q.help}</p>}
            <div className={styles.choices}>
              <label>
                <input
                  type="radio"
                  name={`intake-${q.key}`}
                  aria-label={`${q.text} Yes`}
                  checked={value === true}
                  disabled={disabled}
                  onChange={() => onAnswer(q.key, true)}
                />
                Yes
              </label>
              <label>
                <input
                  type="radio"
                  name={`intake-${q.key}`}
                  aria-label={`${q.text} No`}
                  checked={value === false}
                  disabled={disabled}
                  onChange={() => onAnswer(q.key, false)}
                />
                No
              </label>
            </div>
          </fieldset>
        );
      })}
      {result ? (
        <TriageResultNote result={result} />
      ) : checking ? (
        <p className={styles.help}>Checking…</p>
      ) : null}
      {result?.kind === "stop" && stopBlocks && (
        <p className={styles.stopNote}>
          With this result no project starts. Change the answers if they do not
          fit the idea, or save it as a draft.
        </p>
      )}
      {result?.kind === "stop" && !stopBlocks && (
        <Textarea
          label="Why do you want to propose it anyway?"
          value={justification}
          maxLength={2000}
          rows={3}
          disabled={disabled}
          onChange={(e) => onJustification(e.target.value)}
          error={justificationError}
          required
        />
      )}
    </div>
  );
}
