import { useState } from "react";
import { Button } from "../../shared/Button";
import { Input } from "../../shared/Input";
import { Icon } from "../../shared/Icon";
import styles from "./ProcessEditor.module.css";

export type PaletteItem = {
  id: string;
  label: string;
  hint: string;
  defaultName: string;
};

type Props = {
  title: string;
  items: PaletteItem[];
  onAdd: (id: string, name: string) => void;
};

/** A row of presets; picking one asks for a name, then adds it. */
export function Palette({ title, items, onAdd }: Props) {
  const [picked, setPicked] = useState<PaletteItem | null>(null);
  const [name, setName] = useState("");

  function submit() {
    const trimmed = name.trim();
    if (!picked || !trimmed) return;
    onAdd(picked.id, trimmed);
    setPicked(null);
  }

  return (
    <div className={styles.palette} role="group" aria-label={title}>
      <span className={styles.paletteTitle}>{title}</span>
      {items.map((item) => (
        <Button
          key={item.id}
          size="xs"
          variant="secondary"
          className={picked?.id === item.id ? styles.picked : undefined}
          title={item.hint}
          aria-pressed={picked?.id === item.id}
          onClick={() => {
            setPicked(item);
            setName(item.defaultName);
          }}
        >
          <Icon name="plus" />
          {item.label}
        </Button>
      ))}
      {picked && (
        <form
          className={styles.addInline}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Input
            label={`Name of the new ${picked.label.toLowerCase()}`}
            value={name}
            autoFocus
            style={{ height: 32 }}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setPicked(null);
            }}
          />
          <Button
            size="sm"
            variant="secondary"
            type="submit"
            disabled={!name.trim()}
          >
            Add
          </Button>
          <Button
            size="sm"
            variant="ghost"
            type="button"
            onClick={() => setPicked(null)}
          >
            Cancel
          </Button>
        </form>
      )}
    </div>
  );
}
