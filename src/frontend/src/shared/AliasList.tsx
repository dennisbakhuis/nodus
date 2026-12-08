import { useState, type CSSProperties } from "react";
import { Button } from "./Button";
import { Chip } from "./Chip";

type Props = {
  aliases: string[];
  onAdd: (alias: string) => void;
  onRemove: (alias: string) => void;
  disabled?: boolean;
  placeholder?: string;
  style?: CSSProperties;
};

export function normalizeAliasClient(name: string): string {
  return name
    .toLowerCase()
    .replace(/\p{P}/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

export function AliasList({
  aliases,
  onAdd,
  onRemove,
  disabled,
  placeholder = "Add alias…",
  style,
}: Props) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleAdd() {
    const trimmed = draft.trim();
    if (trimmed === "") return;
    const normalised = normalizeAliasClient(trimmed);
    if (normalised === "") {
      setError("Alias must contain at least one character");
      return;
    }
    const collision = aliases.find(
      (a) => normalizeAliasClient(a) === normalised,
    );
    if (collision != null) {
      setError(`"${trimmed}" duplicates existing "${collision}"`);
      return;
    }
    onAdd(trimmed);
    setDraft("");
    setError(null);
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-2)",
        ...style,
      }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-1)" }}>
        {aliases.map((alias) => (
          <Chip
            key={alias}
            onRemove={disabled === true ? undefined : () => onRemove(alias)}
            disabled={disabled}
          >
            {alias}
          </Chip>
        ))}
        {aliases.length === 0 && (
          <span
            style={{
              color: "var(--neutral-ink-muted)",
              fontSize: "var(--font-size-sm)",
            }}
          >
            No aliases yet
          </span>
        )}
      </div>
      <div style={{ display: "flex", gap: "var(--space-2)" }}>
        <input
          type="text"
          value={draft}
          disabled={disabled}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error !== null) setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder={placeholder}
          aria-label="New alias"
          className="nd-input"
          style={{ flex: 1, minWidth: 0 }}
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleAdd}
          disabled={disabled === true || draft.trim() === ""}
        >
          Add
        </Button>
      </div>
      {error !== null && (
        <span role="alert" className="nd-field__error">
          {error}
        </span>
      )}
    </div>
  );
}
