import type { DragEvent } from "react";
import type { PaletteItem } from "../Palette";
import { SECTIONS, type SectionTab } from "./SidePanel";
import { Icon } from "../../../shared/Icon";
import styles from "./Canvas.module.css";

export const BLOCK_MIME = "application/x-nodus-block";

type Props = {
  items: PaletteItem[];
  onAdd: (id: string) => void;
  active: SectionTab | null;
  marks: Map<string, "error" | "warning">;
  onOpenSection: (tab: SectionTab) => void;
};

/** The block palette and the method settings, in a narrow column. */
export function LeftColumn({
  items,
  onAdd,
  active,
  marks,
  onOpenSection,
}: Props) {
  return (
    <nav className={styles.leftColumn} aria-label="Workspace tools">
      <div className={styles.leftGroup} role="group" aria-label="Palette">
        <h2 className={styles.leftTitle}>Add</h2>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={styles.block}
            draggable
            title={item.hint}
            onDragStart={(event: DragEvent<HTMLButtonElement>) => {
              event.dataTransfer.setData(BLOCK_MIME, item.id);
              event.dataTransfer.effectAllowed = "copy";
            }}
            onClick={() => onAdd(item.id)}
          >
            <Icon name="plus" />
            {item.label}
          </button>
        ))}
        <p className={styles.leftHint}>
          Drag a block onto the diagram, or select a phase or step and click a
          block to add it there.
        </p>
      </div>
      <div
        className={styles.leftGroup}
        role="group"
        aria-label="Method settings"
      >
        <h2 className={styles.leftTitle}>Method settings</h2>
        {SECTIONS.map((s) => {
          const mark = marks.get(s.id);
          return (
            <button
              key={s.id}
              type="button"
              className={
                active === s.id ? styles.settingActive : styles.setting
              }
              aria-pressed={active === s.id}
              onClick={() => onOpenSection(s.id)}
            >
              <span>{s.label}</span>
              {mark && (
                <span
                  className={
                    mark === "error" ? styles.dotError : styles.dotWarning
                  }
                  role="img"
                  aria-label={mark === "error" ? "Has errors" : "Has warnings"}
                />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
