import type { MethodDefinition } from "../../funnel/methodTypes";
import { wordCount } from "./HelpInputs";

/** Soft targets, in characters, for the texts that are always shown. */
export const TEXT_TARGETS = {
  phase: 240,
  step: 140,
  checkpoint: 140,
  role: 140,
  fieldHelp: 90,
} as const;

const ABBREVIATIONS = new Set([
  "e.g",
  "i.e",
  "etc",
  "vs",
  "cf",
  "approx",
  "incl",
  "fig",
  "no",
  "nr",
  "ca",
  "dr",
  "mr",
  "mrs",
  "ms",
  "inc",
  "ltd",
  "st",
]);

/** The word before the dot at `index`, with its inner dots, lower-cased. */
function wordBefore(text: string, index: number): string {
  let start = index;
  while (start > 0 && /[A-Za-z0-9.]/.test(text.charAt(start - 1))) start -= 1;
  return text.slice(start, index).toLowerCase();
}

function isBalanced(text: string): boolean {
  const count = (char: string) => text.split(char).length - 1;
  return (
    count("(") === count(")") &&
    count("[") === count("]") &&
    count('"') % 2 === 0
  );
}

/**
 * Split a text after its first sentence, or return null when no safe split exists.
 *
 * A sentence ends at a full stop, question mark or exclamation mark that is
 * followed by whitespace and a capital letter. Abbreviations such as "e.g.",
 * single letters, numbers and ends inside brackets or quotes never count.
 */
export function splitFirstSentence(
  text: string,
): { first: string; rest: string } | null {
  const source = text.trim();
  for (let i = 0; i < source.length; i += 1) {
    const char = source.charAt(i);
    if (char !== "." && char !== "!" && char !== "?") continue;
    const after = source.slice(i + 1);
    const gap = /^\s+/.exec(after);
    if (!gap || !/^[A-Z]/.test(after.slice(gap[0].length))) continue;
    if (char === ".") {
      const word = wordBefore(source, i);
      if (
        word.length <= 1 ||
        /^[\d.]+$/.test(word) ||
        ABBREVIATIONS.has(word)
      ) {
        continue;
      }
    }
    const first = source.slice(0, i + 1);
    if (!isBalanced(first)) continue;
    const rest = after.trim();
    return rest === "" ? null : { first, rest };
  }
  return null;
}

/** Append `rest` to a help text as a new paragraph. */
export function appendToHelp(
  help: string | null | undefined,
  rest: string,
): string {
  const current = (help ?? "").trim();
  return current === "" ? rest : `${current}\n\n${rest}`;
}

/** Words that are always visible, per phase, plus the ones the method adds once. */
export type VisibleWords = {
  phases: { key: string; label: string; words: number }[];
  method: number;
};

/** Count the always-visible words per phase and for roles and field help. */
export function alwaysVisibleWords(def: MethodDefinition): VisibleWords {
  return {
    phases: def.phases.map((phase) => ({
      key: phase.key,
      label: phase.label,
      words:
        wordCount(phase.description) +
        (phase.steps ?? []).reduce(
          (sum, step) => sum + wordCount(step.description),
          0,
        ) +
        (phase.checkpoints ?? []).reduce(
          (sum, cp) => sum + wordCount(cp.description),
          0,
        ),
    })),
    method:
      (def.roles ?? []).reduce(
        (sum, role) => sum + wordCount(role.description),
        0,
      ) + (def.fields ?? []).reduce((sum, f) => sum + wordCount(f.help), 0),
  };
}
