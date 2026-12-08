import { formatDate } from "./ProjectCommonSection";

/**
 * The chosen date next to a native date input, in the "3 Dec 2026" format.
 *
 * @param value - The input's `YYYY-MM-DD` value; nothing is shown when empty.
 */
export function ChosenDate({ value }: { value: string | null | undefined }) {
  if (!value) return null;
  return (
    <span
      style={{
        fontSize: "var(--font-size-sm)",
        color: "var(--neutral-ink-muted)",
        whiteSpace: "nowrap",
      }}
    >
      {formatDate(value)}
    </span>
  );
}
