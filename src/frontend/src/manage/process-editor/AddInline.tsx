import { useState } from "react";
import { Button } from "../../shared/Button";
import { Input } from "../../shared/Input";
import styles from "./ProcessEditor.module.css";

type Props = {
  label: string;
  defaultName?: string;
  nameLabel?: string;
  onAdd: (name: string) => void;
  hint?: string;
  variant?: "primary" | "secondary";
};

/** A button that opens a one-line form asking for a name, then adds. */
export function AddInline({
  label,
  defaultName = "",
  nameLabel = "Name",
  onAdd,
  hint,
  variant = "secondary",
}: Props) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(defaultName);

  function submit() {
    const trimmed = name.trim();
    if (!trimmed) return;
    onAdd(trimmed);
    setOpen(false);
  }

  if (!open) {
    return (
      <Button
        variant={variant}
        size="sm"
        title={hint}
        onClick={() => {
          setName(defaultName);
          setOpen(true);
        }}
      >
        {label}
      </Button>
    );
  }
  return (
    <form
      className={styles.addInline}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Input
        label={`${nameLabel} for ${label.replace(/^\+\s*/, "").toLowerCase()}`}
        value={name}
        autoFocus
        style={{ height: 32 }}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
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
        onClick={() => setOpen(false)}
      >
        Cancel
      </Button>
    </form>
  );
}
