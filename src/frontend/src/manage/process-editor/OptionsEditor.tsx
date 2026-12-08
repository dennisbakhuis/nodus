import { AddInline } from "./AddInline";
import { useEditor } from "./context";
import { addItem, moveItem, renameItem, type ListRef } from "./operations";
import { KeyNote, LabelInput, RowActions } from "./ui";
import type { MethodOption } from "../../funnel/methodTypes";
import styles from "./ProcessEditor.module.css";

/** Edit the options of a select field or a choice question. */
export function OptionsEditor({
  list,
  options,
  what,
}: {
  list: ListRef;
  options: MethodOption[];
  what: string;
}) {
  const { apply, remove } = useEditor();
  return (
    <div>
      <span className={styles.subLabel}>Options of {what}</span>
      {options.length === 0 && (
        <p className={styles.empty}>No options yet. Add at least one.</p>
      )}
      {options.map((o, i) => (
        <div key={o.key} className={styles.inlineRow}>
          <LabelInput
            label={`Option ${i + 1}`}
            value={o.label}
            onChange={(v) =>
              apply((d) => renameItem(d, list, o.key, v), `opt:${o.key}`)
            }
          />
          <KeyNote value={o.key} />
          <RowActions
            what={`option ${o.label}`}
            onUp={() => apply((d) => moveItem(d, list, o.key, -1))}
            onDown={() => apply((d) => moveItem(d, list, o.key, 1))}
            upDisabled={i === 0}
            downDisabled={i === options.length - 1}
            onRemove={() => void remove(list, o.key, o.label)}
          />
        </div>
      ))}
      <AddInline
        label="Add option"
        nameLabel="Option"
        onAdd={(name) => apply((d) => addItem(d, list, name).definition)}
      />
    </div>
  );
}
