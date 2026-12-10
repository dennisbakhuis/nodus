import { MarkdownEditor } from "../../help/MarkdownEditor";
import { Textarea } from "../../shared/Textarea";
import { useEditor } from "./context";
import {
  NOTE_MAX_LENGTH,
  OVERVIEW_MAX_LENGTH,
  blankToAbsent,
  helpStatus,
  wordCount,
} from "./HelpInputs";
import { helpId } from "./issues";
import { alwaysVisibleWords } from "./textLimits";
import { Hint, Mark, Section } from "./ui";
import styles from "./ProcessEditor.module.css";

type Missing = { path: string; open: string[] };

type Completeness = {
  steps: { total: number; done: number; first: Missing | null };
  checkpoints: { total: number; done: number; first: Missing | null };
};

/** How many steps and checkpoints have help, and where the first gap is. */
export function helpCompleteness(
  def: ReturnType<typeof useEditor>["def"],
): Completeness {
  const result: Completeness = {
    steps: { total: 0, done: 0, first: null },
    checkpoints: { total: 0, done: 0, first: null },
  };
  def.phases.forEach((phase, pi) => {
    (phase.steps ?? []).forEach((step, si) => {
      result.steps.total += 1;
      if (wordCount(step.help) > 0) result.steps.done += 1;
      else if (!result.steps.first) {
        result.steps.first = {
          path: `phases.${pi}.steps.${si}`,
          open: [`phase:${phase.key}`, `step:${step.key}`, helpId(step.key)],
        };
      }
    });
    (phase.checkpoints ?? []).forEach((cp, ci) => {
      result.checkpoints.total += 1;
      if (wordCount(cp.help) > 0) result.checkpoints.done += 1;
      else if (!result.checkpoints.first) {
        result.checkpoints.first = {
          path: `phases.${pi}.checkpoints.${ci}`,
          open: [`phase:${phase.key}`, `cp:${cp.key}`, helpId(cp.key)],
        };
      }
    });
  });
  return result;
}

/** The method-level overview and note, and how much help is written. */
export function OverviewTab() {
  const { def, apply, jumpTo } = useEditor();
  const completeness = helpCompleteness(def);
  const visible = alwaysVisibleWords(def);

  function setMeta(
    patch: Record<string, string | undefined>,
    coalesce: string,
  ) {
    apply((d) => {
      const meta: Record<string, unknown> = { ...d.meta, ...patch };
      for (const name of Object.keys(patch)) {
        if (meta[name] === undefined) delete meta[name];
      }
      return { ...d, meta: meta as typeof d.meta };
    }, coalesce);
  }

  const { steps, checkpoints } = completeness;
  return (
    <Section
      title="Overview"
      note={
        <Hint>
          This text opens the &quot;How the process works&quot; page for
          everyone. Write it in markdown; help for single phases, steps and
          checkpoints is written in their own forms on the Flow tab.
        </Hint>
      }
    >
      <div data-path="meta.overview">
        <MarkdownEditor
          label="Overview of the process"
          value={def.meta.overview ?? ""}
          maxLength={OVERVIEW_MAX_LENGTH}
          rows={16}
          hint="Opens the How the process works page for everyone. Markdown; add a built-in figure with the figure menu."
          onChange={(v) => setMeta({ overview: blankToAbsent(v) }, "overview")}
        />
        <Mark path="meta.overview" />
      </div>
      <div data-path="meta.editor_note">
        <Textarea
          label="Note for editors (never shown on project pages)"
          value={def.meta.editor_note ?? ""}
          maxLength={NOTE_MAX_LENGTH}
          style={{ minHeight: 64 }}
          onChange={(e) =>
            setMeta({ editor_note: blankToAbsent(e.target.value) }, "note")
          }
        />
      </div>
      <p className={styles.completeness} aria-label="Help completeness">
        <span>
          {helpStatus(def.meta.overview).replace("Help", "Overview")}.
        </span>
        <span>
          Help written for {steps.done} of {steps.total} steps,{" "}
          {checkpoints.done} of {checkpoints.total} checkpoints.
        </span>
        {steps.first && (
          <button
            type="button"
            className={styles.linkButton}
            onClick={() => jumpTo(steps.first!.path, steps.first!.open)}
          >
            Go to the first step without help
          </button>
        )}
        {checkpoints.first && (
          <button
            type="button"
            className={styles.linkButton}
            onClick={() =>
              jumpTo(checkpoints.first!.path, checkpoints.first!.open)
            }
          >
            Go to the first checkpoint without help
          </button>
        )}
      </p>
      <div aria-label="Always-visible words">
        <p className={styles.hint}>
          Always-visible words per phase: the phase, step and checkpoint short
          lines. Role descriptions and field help ({visible.method} words) count
          once for the whole method.
        </p>
        <ul className={styles.wordsPerPhase}>
          {visible.phases.map((p) => (
            <li key={p.key}>
              {p.label}: {p.words} {p.words === 1 ? "word" : "words"}
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}
