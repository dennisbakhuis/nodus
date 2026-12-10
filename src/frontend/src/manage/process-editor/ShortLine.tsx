import { useState } from "react";
import { Input } from "../../shared/Input";
import { Textarea } from "../../shared/Textarea";
import { appendToHelp, splitFirstSentence } from "./textLimits";
import { Mark } from "./ui";
import styles from "./ProcessEditor.module.css";

export const SHORT_LINE_LABEL = "Short line (always shown)";

type Props = {
  label: string;
  value: string;
  target: number;
  path: string;
  field?: "description" | "help";
  multiline?: boolean;
  help?: string | null;
  onChange: (value: string) => void;
  onMove?: (shortLine: string, help: string) => void;
};

/**
 * A text that is always shown, with a live counter against its soft target.
 *
 * Going over the target only changes the counter's style. When `onMove` is
 * given and the text is over target, a button keeps the first sentence here
 * and appends the rest to the explanation.
 */
export function ShortLine({
  label,
  value,
  target,
  path,
  field = "description",
  multiline = false,
  help,
  onChange,
  onMove,
}: Props) {
  const [noSplit, setNoSplit] = useState(false);
  const length = value.length;
  const over = length > target;

  function move() {
    const parts = splitFirstSentence(value);
    if (!parts) {
      setNoSplit(true);
      return;
    }
    setNoSplit(false);
    onMove?.(parts.first, appendToHelp(help, parts.rest));
  }

  return (
    <div className={styles.shortLine} data-path={`${path}.${field}`}>
      {multiline ? (
        <Textarea
          label={label}
          value={value}
          style={{ minHeight: 56 }}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <Input
          label={label}
          value={value}
          style={{ height: 32 }}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      <div className={styles.counterRow}>
        <span
          className={over ? styles.counterOver : styles.counter}
          data-over={over ? "true" : "false"}
          aria-live="polite"
        >
          {length} / {target} characters{over ? ", over the target" : ""}
        </span>
        {over && onMove && (
          <button type="button" className={styles.linkButton} onClick={move}>
            Move to explanation
          </button>
        )}
        <Mark path={`${path}.${field}`} />
      </div>
      {noSplit && (
        <p className={styles.hint} role="status">
          No safe place to split this text. Shorten it by hand or move it to the
          explanation yourself.
        </p>
      )}
    </div>
  );
}
