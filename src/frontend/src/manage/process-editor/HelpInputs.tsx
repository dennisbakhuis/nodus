import { MarkdownEditor } from "../../help/MarkdownEditor";
import { Icon } from "../../shared/Icon";
import { Textarea } from "../../shared/Textarea";
import { useEditor } from "./context";
import { helpId } from "./issues";
import { Mark } from "./ui";
import styles from "./ProcessEditor.module.css";

export const HELP_MAX_LENGTH = 8000;
export const NOTE_MAX_LENGTH = 4000;
export const OVERVIEW_MAX_LENGTH = 40000;
export const HELP_LABEL = "Explanation (shown on demand)";

/** Number of words in a markdown text. */
export function wordCount(text: string | null | undefined): number {
  const trimmed = (text ?? "").trim();
  return trimmed === "" ? 0 : trimmed.split(/\s+/).length;
}

/** A blank text is sent as absent, never as an empty string. */
export function blankToAbsent(value: string): string | undefined {
  return value.trim() === "" ? undefined : value;
}

/** Short status of a help text, for example "Help: 62 words". */
export function helpStatus(text: string | null | undefined): string {
  const words = wordCount(text);
  if (words === 0) return "Help: none";
  return `Help: ${words} ${words === 1 ? "word" : "words"}`;
}

type HelpFieldProps = {
  itemKey: string;
  path: string;
  value: string | null | undefined;
  onChange: (value: string | undefined) => void;
};

/** Collapsed "Explanation" markdown input of one element, shown on demand. */
export function HelpField({ itemKey, path, value, onChange }: HelpFieldProps) {
  const { isOpen, toggle } = useEditor();
  const id = helpId(itemKey);
  const open = isOpen(id);
  return (
    <div className={styles.helpField} data-path={`${path}.help`}>
      <button
        type="button"
        className={styles.helpToggle}
        aria-expanded={open}
        onClick={() => toggle(id)}
      >
        <Icon
          name="chevron-right"
          size={14}
          className={`nd-chevron ${styles.chevron}`}
        />
        {HELP_LABEL}
        <span className={styles.helpStatus}>{helpStatus(value)}</span>
        <Mark path={`${path}.help`} />
      </button>
      {open && (
        <MarkdownEditor
          label={HELP_LABEL}
          value={value ?? ""}
          maxLength={HELP_MAX_LENGTH}
          rows={6}
          hint="Shown on project pages when a reader asks for it. Written in markdown; add a built-in figure with the figure menu."
          onChange={(next) => onChange(blankToAbsent(next))}
        />
      )}
    </div>
  );
}

type NoteProps = {
  value: string | null | undefined;
  onChange: (value: string | undefined) => void;
};

/** Plain-text note for editors that no project page ever shows. */
export function EditorNote({ value, onChange }: NoteProps) {
  return (
    <Textarea
      label="Note for editors (never shown on project pages)"
      value={value ?? ""}
      maxLength={NOTE_MAX_LENGTH}
      style={{ minHeight: 48 }}
      onChange={(e) => onChange(blankToAbsent(e.target.value))}
    />
  );
}
