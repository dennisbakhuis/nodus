import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { Icon } from "../../shared/Icon";
import { Input } from "../../shared/Input";
import { AddInline } from "./AddInline";
import { useEditor } from "./context";
import styles from "./ProcessEditor.module.css";

export function Mark({ path }: { path: string }) {
  const { marks } = useEditor();
  const severity = marks.get(path);
  if (!severity) return null;
  return (
    <span
      className={severity === "error" ? styles.markError : styles.markWarning}
      role="img"
      aria-label={severity === "error" ? "Has errors" : "Has warnings"}
      title={severity === "error" ? "Has errors" : "Has warnings"}
    />
  );
}

const foldMemory = new Map<string, boolean>();

/** Forget which parts were opened or closed; for tests. */
export function resetFolds() {
  foldMemory.clear();
}

/**
 * A part of a long form that folds away to one line saying what is in it.
 *
 * Whether a part is open is remembered per `id` for the session, so the next
 * element of the same kind opens the same way. `paths` are the definition
 * paths edited inside; an issue on any of them is marked on the closed part.
 */
export function Fold({
  id,
  title,
  summary,
  defaultOpen = false,
  paths = [],
  children,
}: {
  id: string;
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  paths?: string[];
  children: ReactNode;
}) {
  const { issues } = useEditor();
  const [open, setOpen] = useState(() => foldMemory.get(id) ?? defaultOpen);
  const inside = issues.filter((i) =>
    paths.some((p) => i.path === p || i.path.startsWith(`${p}.`)),
  );
  const severity = inside.some((i) => i.severity === "error")
    ? "error"
    : inside.length > 0
      ? "warning"
      : null;
  return (
    <details
      className={styles.fold}
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        foldMemory.set(id, next);
        setOpen(next);
      }}
    >
      <summary>
        <span className={styles.foldTitle}>{title}</span>
        {severity && (
          <span
            className={
              severity === "error" ? styles.markError : styles.markWarning
            }
            role="img"
            aria-label={severity === "error" ? "Has errors" : "Has warnings"}
            title={severity === "error" ? "Has errors" : "Has warnings"}
          />
        )}
        {!open && summary && (
          <span className={styles.foldSummary}>
            {summary.charAt(0).toUpperCase() + summary.slice(1)}
          </span>
        )}
      </summary>
      <div className={styles.foldBody}>{children}</div>
    </details>
  );
}

export function KeyNote({ value }: { value: string }) {
  return (
    <details
      className={styles.keyNote}
      title="The key is generated once and never changes, so a rename never breaks a project."
    >
      <summary>Advanced</summary>
      Key <code>{value}</code> (fixed)
    </details>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className={styles.hint}>{children}</p>;
}

export function EmptyHint({ children }: { children: ReactNode }) {
  return <p className={styles.empty}>{children}</p>;
}

export function Section({
  title,
  children,
  actions,
  note,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  note?: ReactNode;
}) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <h3 className={styles.sectionTitle}>{title}</h3>
        {actions}
      </div>
      {note && <div className={styles.sectionNote}>{note}</div>}
      {children}
    </section>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <div className={styles.formRow}>{children}</div>;
}

type MoveControls = {
  onUp?: () => void;
  onDown?: () => void;
  upDisabled?: boolean;
  downDisabled?: boolean;
  onRemove?: () => void;
  what: string;
};

export function RowActions({
  onUp,
  onDown,
  upDisabled,
  downDisabled,
  onRemove,
  what,
}: MoveControls) {
  return (
    <span className={styles.rowActions}>
      {onUp && (
        <button
          type="button"
          className={styles.rowAction}
          onClick={onUp}
          disabled={upDisabled}
          aria-label={`Move ${what} up`}
          title="Move up"
        >
          <Icon name="arrow-up" />
        </button>
      )}
      {onDown && (
        <button
          type="button"
          className={styles.rowAction}
          onClick={onDown}
          disabled={downDisabled}
          aria-label={`Move ${what} down`}
          title="Move down"
        >
          <Icon name="arrow-down" />
        </button>
      )}
      {onRemove && (
        <button
          type="button"
          className={styles.rowAction}
          onClick={onRemove}
          aria-label={`Remove ${what}`}
          title="Remove"
        >
          <Icon name="close" />
        </button>
      )}
    </span>
  );
}

let dragged: { list: string; key: string } | null = null;

type DragProps = {
  list: string;
  itemKey: string;
  index: number;
  onMoveTo: (key: string, index: number) => void;
};

export function useDragReorder({ list, itemKey, index, onMoveTo }: DragProps) {
  const ref = useRef<HTMLDivElement>(null);
  return {
    ref,
    handle: {
      draggable: true,
      onDragStart: (e: DragEvent) => {
        dragged = { list, key: itemKey };
        e.dataTransfer.effectAllowed = "move";
        if (ref.current) e.dataTransfer.setDragImage(ref.current, 8, 8);
      },
      onDragEnd: () => {
        dragged = null;
      },
    },
    target: {
      onDragOver: (e: DragEvent) => {
        if (dragged?.list === list) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        }
      },
      onDrop: (e: DragEvent) => {
        if (dragged?.list !== list) return;
        e.preventDefault();
        onMoveTo(dragged.key, index);
        dragged = null;
      },
    },
  };
}

export function DragHandle({
  props,
  what,
}: {
  props: ReturnType<typeof useDragReorder>["handle"];
  what: string;
}) {
  return (
    <span
      {...props}
      className={styles.dragHandle}
      role="img"
      aria-label={`Drag to reorder ${what}`}
      title="Drag to reorder, or use the arrow buttons"
    >
      <Icon name="drag-handle" />
    </span>
  );
}

type CardProps = {
  id: string;
  path: string;
  title: ReactNode;
  summary?: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  level?: "phase" | "step" | "checkpoint" | "plain";
  lead?: ReactNode;
  dragRef?: React.Ref<HTMLDivElement>;
  dragTarget?: ReturnType<typeof useDragReorder>["target"];
};

export function Card({
  id,
  path,
  title,
  summary,
  badges,
  actions,
  children,
  level = "plain",
  lead,
  dragRef,
  dragTarget,
}: CardProps) {
  const { isOpen, toggle } = useEditor();
  const open = isOpen(id);
  return (
    <div
      ref={dragRef}
      className={`${styles.card} ${styles[`card_${level}`] ?? ""}`}
      data-path={path}
      {...dragTarget}
    >
      <div className={styles.cardHead}>
        {lead}
        <button
          type="button"
          className={styles.cardToggle}
          aria-expanded={open}
          onClick={() => toggle(id)}
        >
          <Icon
            name="chevron-right"
            size={14}
            className={`nd-chevron ${styles.chevron}`}
          />
          <span className={styles.cardTitle}>{title}</span>
          <Mark path={path} />
          {badges}
        </button>
        {actions}
      </div>
      {summary && !open && <div className={styles.cardSummary}>{summary}</div>}
      {open && <div className={styles.cardBody}>{children}</div>}
    </div>
  );
}

export function LabelInput({
  label,
  value,
  onChange,
  placeholder,
  disabled,
  list,
  type,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  list?: string;
  type?: string;
}) {
  return (
    <Input
      label={label}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      list={list}
      type={type}
      style={{ height: 32 }}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export type PickOption = { value: string; label: string; hint?: string };

export function MultiPick({
  legend,
  options,
  selected,
  onChange,
  empty,
  createLabel,
  onCreate,
}: {
  legend: string;
  options: PickOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  empty?: string;
  /** With `onCreate`: a button that makes a new option here and ticks it. */
  createLabel?: string;
  onCreate?: (name: string) => void;
}) {
  return (
    <fieldset className={styles.pick}>
      <legend>{legend}</legend>
      {options.length === 0 ? (
        <span className={styles.muted}>{empty ?? "Nothing to pick yet."}</span>
      ) : (
        <div className={styles.pickList}>
          {options.map((o) => (
            <label key={o.value} className={styles.pickItem} title={o.hint}>
              <input
                type="checkbox"
                checked={selected.includes(o.value)}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? [...selected, o.value]
                      : selected.filter((k) => k !== o.value),
                  )
                }
              />
              {o.label}
            </label>
          ))}
        </div>
      )}
      {onCreate && createLabel && (
        <div className={styles.pickCreate}>
          <AddInline label={createLabel} onAdd={onCreate} />
        </div>
      )}
    </fieldset>
  );
}

export function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={styles.check}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}
