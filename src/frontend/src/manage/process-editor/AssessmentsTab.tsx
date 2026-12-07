import type {
  MethodQuestion,
  MethodQuestionnaire,
  NumberRange,
  QuestionType,
} from "../../funnel/methodTypes";
import { Select } from "../../shared/Select";
import { Textarea } from "../../shared/Textarea";
import { AddInline } from "./AddInline";
import { useEditor } from "./context";
import { EditorNote, HelpField } from "./HelpInputs";
import { questionnaireUses } from "./describe";
import { openId } from "./issues";
import {
  REFS,
  addItem,
  addQuestion,
  addQuestionnaire,
  moveItem,
  renameItem,
} from "./operations";
import { OptionsEditor } from "./OptionsEditor";
import {
  Card,
  EmptyHint,
  Hint,
  KeyNote,
  LabelInput,
  MultiPick,
  Row,
  RowActions,
  Section,
} from "./ui";
import styles from "./ProcessEditor.module.css";

const QUESTION_TYPES: { value: QuestionType; label: string }[] = [
  { value: "yes_no", label: "Yes or no" },
  { value: "choice", label: "Choice" },
  { value: "number", label: "Number" },
  { value: "text", label: "Text" },
];

function SafeEditor({ q, qs }: { q: MethodQuestion; qs: MethodQuestionnaire }) {
  const { update } = useEditor();
  const ref = REFS.questions(qs.key);
  if (q.type === "text") {
    return <Hint>A text question is never flagged.</Hint>;
  }
  if (q.type === "yes_no") {
    const value = q.safe === true ? "true" : q.safe === false ? "false" : "";
    return (
      <Select
        label="Safe answer"
        style={{ height: 32 }}
        value={value}
        onChange={(e) =>
          update(ref, q.key, {
            safe: e.target.value === "" ? null : e.target.value === "true",
          })
        }
        options={[
          { value: "", label: "No safe answer (never flagged)" },
          { value: "true", label: "Yes is safe" },
          { value: "false", label: "No is safe" },
        ]}
      />
    );
  }
  if (q.type === "choice") {
    return (
      <MultiPick
        legend="Safe options (any other answer is flagged)"
        options={(q.options ?? []).map((o) => ({
          value: o.key,
          label: o.label,
        }))}
        selected={Array.isArray(q.safe) ? q.safe : []}
        empty="Add options first."
        onChange={(next) =>
          update(ref, q.key, { safe: next.length > 0 ? next : null })
        }
      />
    );
  }
  const range: NumberRange =
    q.safe && typeof q.safe === "object" && !Array.isArray(q.safe)
      ? q.safe
      : {};
  function setBound(bound: "min" | "max", raw: string) {
    const next: NumberRange = {
      ...range,
      [bound]: raw === "" ? null : Number(raw),
    };
    const empty = next.min == null && next.max == null;
    update(ref, q.key, { safe: empty ? null : next }, `safe:${q.key}`);
  }
  return (
    <div className={styles.formGrid}>
      <LabelInput
        label="Safe from (minimum)"
        type="number"
        value={range.min == null ? "" : String(range.min)}
        onChange={(v) => setBound("min", v)}
      />
      <LabelInput
        label="Safe up to (maximum)"
        type="number"
        value={range.max == null ? "" : String(range.max)}
        onChange={(v) => setBound("max", v)}
      />
    </div>
  );
}

function QuestionCard({
  qs,
  qsIndex,
  q,
  index,
  count,
}: {
  qs: MethodQuestionnaire;
  qsIndex: number;
  q: MethodQuestion;
  index: number;
  count: number;
}) {
  const { def, apply, update, remove } = useEditor();
  const ref = REFS.questions(qs.key);

  function changeType(type: QuestionType) {
    update(ref, q.key, {
      type,
      safe: type === "yes_no" ? true : null,
      options: type === "choice" ? (q.options ?? []) : [],
    });
  }

  return (
    <Card
      id={openId.question(qs.key, q.key)}
      path={`questionnaires.${qsIndex}.questions.${index}`}
      level="step"
      title={<>{q.text}</>}
      summary={`${QUESTION_TYPES.find((t) => t.value === q.type)?.label ?? q.type}${q.required ? ", required" : ""}`}
      actions={
        <RowActions
          what={`question ${q.text}`}
          onUp={() => apply((d) => moveItem(d, ref, q.key, -1))}
          onDown={() => apply((d) => moveItem(d, ref, q.key, 1))}
          upDisabled={index === 0}
          downDisabled={index === count - 1}
          onRemove={() => void remove(ref, q.key, q.text)}
        />
      }
    >
      <Textarea
        label="Question text"
        value={q.text}
        style={{ minHeight: 56 }}
        onChange={(e) =>
          apply((d) => renameItem(d, ref, q.key, e.target.value), `qt:${q.key}`)
        }
      />
      <div className={styles.formGrid}>
        <Select
          label="Answer type"
          style={{ height: 32 }}
          value={q.type}
          onChange={(e) => changeType(e.target.value as QuestionType)}
          options={QUESTION_TYPES}
        />
        <Select
          label="Section"
          style={{ height: 32 }}
          value={q.section ?? ""}
          onChange={(e) =>
            update(ref, q.key, { section: e.target.value || null })
          }
          options={[
            { value: "", label: "No section" },
            ...(qs.sections ?? []).map((s) => ({
              value: s.key,
              label: s.label,
            })),
          ]}
        />
        <Select
          label="Reviewing authority (overrides the default)"
          style={{ height: 32 }}
          value={q.authority ?? ""}
          onChange={(e) =>
            update(ref, q.key, { authority: e.target.value || null })
          }
          options={[
            { value: "", label: "Use the self-assessment's authority" },
            ...(def.authorities ?? []).map((a) => ({
              value: a.key,
              label: a.label,
            })),
          ]}
        />
        <KeyNote value={q.key} />
      </div>
      {q.type === "choice" && (
        <OptionsEditor
          list={REFS.questionOptions(qs.key, q.key)}
          options={q.options ?? []}
          what="this question"
        />
      )}
      <SafeEditor q={q} qs={qs} />
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={q.required ?? false}
          onChange={(e) => update(ref, q.key, { required: e.target.checked })}
        />
        Answer required
      </label>
      <Textarea
        label="Guidance for the person answering"
        value={q.guidance ?? ""}
        style={{ minHeight: 48 }}
        onChange={(e) =>
          update(ref, q.key, { guidance: e.target.value }, `qg:${q.key}`)
        }
      />
      <LabelInput
        label="Guidance link (https)"
        value={q.guidance_url ?? ""}
        onChange={(v) =>
          update(
            ref,
            q.key,
            { guidance_url: v === "" ? null : v },
            `qu:${q.key}`,
          )
        }
      />
    </Card>
  );
}

function QuestionnaireCard({
  qs,
  index,
}: {
  qs: MethodQuestionnaire;
  index: number;
}) {
  const { def, apply, update, remove } = useEditor();
  const ref = REFS.questionnaires;
  const uses = questionnaireUses(def, qs.key);
  const questions = qs.questions ?? [];
  const sections = qs.sections ?? [];
  const sectionRef = REFS.sections(qs.key);
  const authorityOptions = (def.authorities ?? []).map((a) => ({
    value: a.key,
    label: a.label,
  }));

  return (
    <Card
      id={openId.questionnaire(qs.key)}
      path={`questionnaires.${index}`}
      level="phase"
      title={qs.label}
      summary={`${questions.length} question${questions.length === 1 ? "" : "s"}. ${uses.length > 0 ? `Used at ${uses.join(", ")}.` : "Not used at any checkpoint yet."}`}
      actions={
        <RowActions
          what={`self-assessment ${qs.label}`}
          onUp={() => apply((d) => moveItem(d, ref, qs.key, -1))}
          onDown={() => apply((d) => moveItem(d, ref, qs.key, 1))}
          upDisabled={index === 0}
          downDisabled={index === (def.questionnaires ?? []).length - 1}
          onRemove={() => void remove(ref, qs.key, qs.label)}
        />
      }
    >
      <p className={styles.usedLine}>
        {uses.length > 0
          ? `Used at: ${uses.join(", ")}.`
          : "Not used at any checkpoint yet. Pick it in a checkpoint's form."}
      </p>
      <div className={styles.formGrid}>
        <LabelInput
          label="Self-assessment label"
          value={qs.label}
          onChange={(v) =>
            apply((d) => renameItem(d, ref, qs.key, v), `l:${qs.key}`)
          }
        />
        <KeyNote value={qs.key} />
      </div>
      <Textarea
        label="Introduction"
        value={qs.intro ?? ""}
        style={{ minHeight: 56 }}
        onChange={(e) =>
          update(ref, qs.key, { intro: e.target.value }, `i:${qs.key}`)
        }
      />
      <HelpField
        itemKey={qs.key}
        path={`questionnaires.${index}`}
        value={qs.help}
        onChange={(help) => update(ref, qs.key, { help }, `help:${qs.key}`)}
      />
      <EditorNote
        value={qs.editor_note}
        onChange={(editor_note) =>
          update(ref, qs.key, { editor_note }, `note:${qs.key}`)
        }
      />
      <fieldset className={styles.part}>
        <legend>What happens with the answers</legend>
        <div className={styles.formGrid}>
          <Select
            label="Default reviewing authority"
            style={{ height: 32 }}
            value={qs.authority ?? ""}
            onChange={(e) =>
              update(ref, qs.key, { authority: e.target.value || null })
            }
            options={[{ value: "", label: "None" }, ...authorityOptions]}
          />
          <Select
            label="When every answer is safe (on safe)"
            style={{ height: 32 }}
            value={qs.on_safe ?? "pass"}
            onChange={(e) => update(ref, qs.key, { on_safe: e.target.value })}
            options={[
              { value: "pass", label: "Pass at once" },
              { value: "notify_wait", label: "Notify and wait" },
            ]}
          />
          <Select
            label="When an answer is flagged (on flagged)"
            style={{ height: 32 }}
            value={qs.on_flagged ?? "decide"}
            onChange={(e) =>
              update(ref, qs.key, { on_flagged: e.target.value })
            }
            options={[
              { value: "decide", label: "The authority decides" },
              { value: "objection_window", label: "Objection window" },
            ]}
          />
          <LabelInput
            label="Waiting days (working days)"
            type="number"
            value={qs.wait_days == null ? "" : String(qs.wait_days)}
            onChange={(v) =>
              update(
                ref,
                qs.key,
                { wait_days: v === "" ? null : Number(v) },
                `w:${qs.key}`,
              )
            }
          />
        </div>
        <MultiPick
          legend="Always review (these authorities review every attempt)"
          options={authorityOptions}
          selected={qs.always_review ?? []}
          empty="No authorities yet."
          onChange={(next) => update(ref, qs.key, { always_review: next })}
        />
      </fieldset>
      <fieldset className={styles.part}>
        <legend>Sections</legend>
        {sections.length === 0 && <EmptyHint>No sections. Optional.</EmptyHint>}
        {sections.map((s, i) => (
          <div key={s.key} className={styles.inlineRow}>
            <LabelInput
              label={`Section ${i + 1}`}
              value={s.label}
              onChange={(v) =>
                apply((d) => renameItem(d, sectionRef, s.key, v), `s:${s.key}`)
              }
            />
            <KeyNote value={s.key} />
            <RowActions
              what={`section ${s.label}`}
              onUp={() => apply((d) => moveItem(d, sectionRef, s.key, -1))}
              onDown={() => apply((d) => moveItem(d, sectionRef, s.key, 1))}
              upDisabled={i === 0}
              downDisabled={i === sections.length - 1}
              onRemove={() => void remove(sectionRef, s.key, s.label)}
            />
          </div>
        ))}
        <AddInline
          label="Add section"
          nameLabel="Section"
          onAdd={(name) =>
            apply((d) => addItem(d, sectionRef, name).definition)
          }
        />
      </fieldset>
      <fieldset className={styles.part}>
        <legend>Questions</legend>
        {questions.length === 0 && (
          <EmptyHint>
            No questions yet. A self-assessment needs at least one.
          </EmptyHint>
        )}
        {questions.map((q, i) => (
          <QuestionCard
            key={q.key}
            qs={qs}
            qsIndex={index}
            q={q}
            index={i}
            count={questions.length}
          />
        ))}
        <AddInline
          label="Add question"
          nameLabel="Question"
          onAdd={(name) =>
            apply((d) => addQuestion(d, qs.key, name).definition)
          }
        />
      </fieldset>
    </Card>
  );
}

export function AssessmentsTab() {
  const { def, apply, openAfterAdd } = useEditor();
  const list = def.questionnaires ?? [];
  return (
    <Section
      title="Self-assessments"
      note={
        <Hint>
          A self-assessment is a set of questions the team answers at a
          checkpoint. An answer outside the safe answer flags its question and
          the reviewing authority looks at it.
        </Hint>
      }
    >
      {list.length === 0 && (
        <EmptyHint>
          No self-assessments yet. Add one, then pick it in a checkpoint of the
          Flow tab.
        </EmptyHint>
      )}
      {list.map((qs, i) => (
        <QuestionnaireCard key={qs.key} qs={qs} index={i} />
      ))}
      <Row>
        <AddInline
          label="Add self-assessment"
          nameLabel="Self-assessment"
          variant="primary"
          onAdd={(name) => {
            const result = addQuestionnaire(def, name);
            apply(() => result.definition);
            openAfterAdd(openId.questionnaire(result.key));
          }}
        />
      </Row>
    </Section>
  );
}
