export type FontOption = { key: string; label: string; stack: string };

const FALLBACK = '"Helvetica Neue", Helvetica, Arial, sans-serif';

/**
 * Typefaces an administrator can choose from. The first entry is the default.
 * The two bundled families are self-hosted; the browser fetches only the
 * files of the family in use.
 */
export const FONT_OPTIONS: FontOption[] = [
  {
    key: "source-sans",
    label: "Source Sans 3",
    stack: `"Source Sans 3 Variable", ${FALLBACK}`,
  },
  {
    key: "barlow",
    label: "Barlow",
    stack: `"Barlow", ${FALLBACK}`,
  },
  {
    key: "system",
    label: "System (Helvetica, Arial)",
    stack: FALLBACK,
  },
];

export const DEFAULT_FONT: FontOption = FONT_OPTIONS[0]!;

/** The font stack for a settings key, or the default when the key is unknown. */
export function fontStackFor(key: string | null | undefined): string {
  return (FONT_OPTIONS.find((f) => f.key === key) ?? DEFAULT_FONT).stack;
}
