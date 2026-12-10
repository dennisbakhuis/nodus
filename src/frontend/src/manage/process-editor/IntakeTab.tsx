import type {
  IntakeResult,
  IntakeMode,
  IntakeResultKind,
  IntakeRule,
  IntakeStarter,
  MethodDefinition,
} from "../../funnel/methodTypes";
import { Select } from "../../shared/Select";
import { Textarea } from "../../shared/Textarea";
import { AddInline } from "./AddInline";
import { useEditor } from "./context";
import {
  INTAKE_DEFAULTS,
  REFS,
  addIntakeQuestion,
  addIntakeRule,
  addItem,
  getList,
  moveItem,
  renameItem,
  setIntakeSetting,
} from "./operations";
import {
  EmptyHint,
  Hint,
  KeyNote,
  LabelInput,
  Mark,
  MultiPick,
  Row,
  RowActions,
  Section,
} from "./ui";
import styles from "./ProcessEditor.module.css";

const RESULT_KINDS: { value: IntakeResultKind; label: string; hint: string }[] =
  [
    {
      value: "proceed",
      label: "Proceed",
      hint: "Enter this method (a method without tracks).",
    },
    {
      value: "track",
      label: "Enter on a track",
      hint: "Enter this method on one track.",
    },
    {
      value: "paired",
      label: "Paired projects",
      hint: "Two related projects, on two tracks.",
    },
    {
      value: "method",
      label: "Hand over to another method",
      hint: "Another method takes the item.",
    },
    {
      value: "stop",
      label: "Decline with advice",
      hint: "The item is declined.",
    },
  ];

const MODES: { value: IntakeMode; label: string }[] = [
  {
    value: "direct",
    label:
      "Directly: submitting the intake starts the project in the first phase",
  },
  {
    value: "validated",
    label:
      "After validation: a writer or admin accepts or declines the proposal first",
  },
];

const STARTERS: { value: IntakeStarter; label: string }[] = [
  { value: "reader", label: "Any signed-in reader" },
  { value: "writer", label: "Writers and admins only" },
];

function Radio({
  name,
  label,
  checked,
  onChange,
}: {
  name: string;
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className={styles.check}>
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      <span>{label}</span>
    </label>
  );
}

function isDefaultRule(rule: IntakeRule): boolean {
  return (rule.conditions ?? []).length === 0 && !rule.min_yes;
}

function RuleRow({
  rule,
  index,
  count,
  def,
}: {
  rule: IntakeRule;
  index: number;
  count: number;
  def: MethodDefinition;
}) {
  const { apply, update, remove } = useEditor();
  const ref = REFS.intakeRules;
  const questions = def.intake?.questions ?? [];
  const results = def.intake?.results ?? [];
  const last = index === count - 1;
  const conditions = rule.conditions ?? [];

  function setCondition(question: string, answer: string) {
    const rest = conditions.filter((c) => c.question !== question);
    const next =
      answer === "" ? rest : [...rest, { question, answer: answer === "yes" }];
    update(ref, rule.key, { conditions: next });
  }

  return (
    <li className={styles.ruleRow} data-path={`intake.rules.${index}`}>
      <div className={styles.inlineRow}>
        <Mark path={`intake.rules.${index}`} />
        <span className={styles.number}>{index + 1}</span>
        <LabelInput
          label="Rule label"
          value={rule.label}
          onChange={(v) =>
            apply((d) => renameItem(d, ref, rule.key, v), `l:${rule.key}`)
          }
        />
        <Select
          label="Then the result is"
          style={{ height: 32 }}
          value={rule.result}
          onChange={(e) => update(ref, rule.key, { result: e.target.value })}
          options={[
            { value: "", label: "Pick a result" },
            ...results.map((r) => ({ value: r.key, label: r.label })),
          ]}
        />
        <KeyNote value={rule.key} />
        <RowActions
          what={`rule ${rule.label}`}
          onUp={() => apply((d) => moveItem(d, ref, rule.key, -1))}
          onDown={() => apply((d) => moveItem(d, ref, rule.key, 1))}
          upDisabled={index === 0}
          downDisabled={last}
          onRemove={() => void remove(ref, rule.key, rule.label)}
        />
      </div>
      {last && !isDefaultRule(rule) && (
        <p className={styles.warnText}>
          The last rule is the default and should have no conditions, so that it
          always matches.
        </p>
      )}
      {last && isDefaultRule(rule) && (
        <p className={styles.usedLine}>
          Default rule: no conditions, so it matches whatever is left.
        </p>
      )}
      {!isDefaultRule(rule) || !last ? (
        <div className={styles.conditions}>
          {questions.map((q) => {
            const c = conditions.find((x) => x.question === q.key);
            return (
              <Select
                key={q.key}
                label={q.text}
                style={{ height: 32 }}
                value={c ? (c.answer ? "yes" : "no") : ""}
                onChange={(e) => setCondition(q.key, e.target.value)}
                options={[
                  { value: "", label: "Any answer" },
                  { value: "yes", label: "Yes" },
                  { value: "no", label: "No" },
                ]}
              />
            );
          })}
          <LabelInput
            label="At least this many yes answers (0 for none)"
            type="number"
            value={rule.min_yes ? String(rule.min_yes.count) : "0"}
            onChange={(v) => {
              const n = Number(v);
              update(
                ref,
                rule.key,
                {
                  min_yes:
                    n > 0
                      ? { count: n, questions: rule.min_yes?.questions ?? null }
                      : null,
                },
                `my:${rule.key}`,
              );
            }}
          />
          {rule.min_yes && (
            <MultiPick
              legend="Counted questions (none ticked: all questions)"
              options={questions.map((q) => ({ value: q.key, label: q.text }))}
              selected={rule.min_yes.questions ?? []}
              onChange={(next) =>
                update(ref, rule.key, {
                  min_yes: {
                    count: rule.min_yes?.count ?? 1,
                    questions: next.length > 0 ? next : null,
                  },
                })
              }
            />
          )}
        </div>
      ) : null}
    </li>
  );
}

function ResultRow({ result, index }: { result: IntakeResult; index: number }) {
  const { def, apply, update, remove } = useEditor();
  const ref = REFS.intakeResults;
  const tracks = (def.tracks ?? []).map((t) => ({
    value: t.key,
    label: t.label,
  }));
  const pair = result.tracks ?? [];
  return (
    <div className={styles.pathRow} data-path={`intake.results.${index}`}>
      <div className={styles.inlineRow}>
        <Mark path={`intake.results.${index}`} />
        <LabelInput
          label={`Result ${index + 1}`}
          value={result.label}
          onChange={(v) =>
            apply((d) => renameItem(d, ref, result.key, v), `l:${result.key}`)
          }
        />
        <Select
          label="Kind"
          style={{ height: 32 }}
          value={result.kind}
          onChange={(e) =>
            update(ref, result.key, {
              kind: e.target.value,
              track: null,
              tracks: [],
              method: null,
            })
          }
          options={RESULT_KINDS.map((k) => ({
            value: k.value,
            label: k.label,
          }))}
        />
        <KeyNote value={result.key} />
        <RowActions
          what={`result ${result.label}`}
          onUp={() => apply((d) => moveItem(d, ref, result.key, -1))}
          onDown={() => apply((d) => moveItem(d, ref, result.key, 1))}
          upDisabled={index === 0}
          downDisabled={index === (def.intake?.results ?? []).length - 1}
          onRemove={() => void remove(ref, result.key, result.label)}
        />
      </div>
      <p className={styles.explain}>
        {RESULT_KINDS.find((k) => k.value === result.kind)?.hint}
      </p>
      {result.kind === "track" && (
        <Select
          label="Track"
          style={{ height: 32 }}
          value={result.track ?? ""}
          onChange={(e) =>
            update(ref, result.key, { track: e.target.value || null })
          }
          options={[{ value: "", label: "Pick a track" }, ...tracks]}
        />
      )}
      {result.kind === "paired" && (
        <div className={styles.formGrid}>
          {[0, 1].map((i) => (
            <Select
              key={i}
              label={`Track of project ${i + 1}`}
              style={{ height: 32 }}
              value={pair[i] ?? ""}
              onChange={(e) => {
                const next = [pair[0] ?? "", pair[1] ?? ""];
                next[i] = e.target.value;
                update(ref, result.key, { tracks: next.filter(Boolean) });
              }}
              options={[{ value: "", label: "Pick a track" }, ...tracks]}
            />
          ))}
        </div>
      )}
      {result.kind === "method" && (
        <LabelInput
          label="Key of the other method"
          value={result.method ?? ""}
          onChange={(v) =>
            update(
              ref,
              result.key,
              { method: v === "" ? null : v },
              `m:${result.key}`,
            )
          }
        />
      )}
      {result.kind === "stop" && (
        <Textarea
          label="Advice shown to the person"
          value={result.advice ?? ""}
          style={{ minHeight: 56 }}
          onChange={(e) =>
            update(
              ref,
              result.key,
              { advice: e.target.value },
              `a:${result.key}`,
            )
          }
        />
      )}
    </div>
  );
}

export function IntakeTab() {
  const { def, apply, update, remove } = useEditor();
  const questions = def.intake?.questions ?? [];
  const rules = getList<IntakeRule>(def, REFS.intakeRules);
  const results = def.intake?.results ?? [];
  const qref = REFS.intakeQuestions;
  const mode = def.intake?.mode ?? INTAKE_DEFAULTS.mode;
  const starter = def.intake?.who_may_start ?? INTAKE_DEFAULTS.who_may_start;
  return (
    <>
      <Section
        title="How a project starts"
        note={
          <Hint>
            These settings apply with or without triage questions. With triage,
            a result that declines the item stops a direct start and shows its
            advice.
          </Hint>
        }
      >
        <fieldset className={styles.pick}>
          <legend>How a project starts</legend>
          {MODES.map((m) => (
            <Radio
              key={m.value}
              name="intake-mode"
              label={m.label}
              checked={mode === m.value}
              onChange={() =>
                apply((d) => setIntakeSetting(d, "mode", m.value))
              }
            />
          ))}
        </fieldset>
        <fieldset className={styles.pick}>
          <legend>Who may start a project</legend>
          {STARTERS.map((s) => (
            <Radio
              key={s.value}
              name="intake-who"
              label={s.label}
              checked={starter === s.value}
              onChange={() =>
                apply((d) => setIntakeSetting(d, "who_may_start", s.value))
              }
            />
          ))}
        </fieldset>
      </Section>

      <Section
        title="Triage questions"
        note={
          <Hint>
            Yes or no questions asked before a project starts. The rules below
            turn the answers into a result. Leave everything empty to skip
            triage.
          </Hint>
        }
      >
        {questions.length === 0 && (
          <EmptyHint>
            No triage questions. Projects start without triage.
          </EmptyHint>
        )}
        {questions.map((q, i) => (
          <div
            key={q.key}
            className={styles.pathRow}
            data-path={`intake.questions.${i}`}
          >
            <div className={styles.gridRow}>
              <Mark path={`intake.questions.${i}`} />
              <LabelInput
                label={`Question ${i + 1}`}
                value={q.text}
                onChange={(v) =>
                  apply((d) => renameItem(d, qref, q.key, v), `l:${q.key}`)
                }
              />
              <LabelInput
                label="Help text"
                value={q.help ?? ""}
                onChange={(v) => update(qref, q.key, { help: v }, `h:${q.key}`)}
              />
              <RowActions
                what={`question ${q.text}`}
                onUp={() => apply((d) => moveItem(d, qref, q.key, -1))}
                onDown={() => apply((d) => moveItem(d, qref, q.key, 1))}
                upDisabled={i === 0}
                downDisabled={i === questions.length - 1}
                onRemove={() => void remove(qref, q.key, q.text)}
              />
              <KeyNote value={q.key} />
            </div>
          </div>
        ))}
        <Row>
          <AddInline
            label="Add triage question"
            nameLabel="Question"
            onAdd={(name) =>
              apply((d) => addIntakeQuestion(d, name).definition)
            }
          />
        </Row>
      </Section>

      <Section
        title="Rules"
        note={
          <Hint>
            Rules are tried from the top and the first rule that matches wins. A
            rule matches when all its conditions hold and, if set, enough
            answers are yes. The last rule is the default: it has no conditions,
            so it always matches.
          </Hint>
        }
      >
        {rules.length === 0 && (
          <EmptyHint>
            No rules yet. Add a result first, then a rule that points to it.
          </EmptyHint>
        )}
        <ol className={styles.ruleList}>
          {rules.map((r, i) => (
            <RuleRow
              key={r.key}
              rule={r}
              index={i}
              count={rules.length}
              def={def}
            />
          ))}
        </ol>
        <Row>
          <AddInline
            label="Add rule"
            nameLabel="Rule"
            onAdd={(name) => {
              const last = rules[rules.length - 1];
              const index =
                last && isDefaultRule(last) ? rules.length - 1 : undefined;
              apply((d) => addIntakeRule(d, name, index).definition);
            }}
          />
        </Row>
      </Section>

      <Section
        title="Results"
        note={<Hint>What a rule decides: where the item goes.</Hint>}
      >
        {results.length === 0 && <EmptyHint>No results yet.</EmptyHint>}
        {results.map((r, i) => (
          <ResultRow key={r.key} result={r} index={i} />
        ))}
        <Row>
          <AddInline
            label="Add result"
            nameLabel="Result"
            onAdd={(name) =>
              apply((d) => addItem(d, REFS.intakeResults, name).definition)
            }
          />
        </Row>
      </Section>
    </>
  );
}
