type Props = {
  /** Zero-based position of the phase in the method. */
  index: number;
  label: string;
};

/** Neutral outline chip showing the phase number and name, e.g. "2 · Exploration". */
export function PhaseChip({ index, label }: Props) {
  return (
    <span
      style={{
        display: "inline-block",
        padding: "1px 8px",
        borderRadius: 999,
        border: "1px solid #9fb3cf",
        background: "#f4f7fb",
        color: "#26405f",
        fontSize: "var(--font-size-xs)",
        fontWeight: "var(--font-weight-medium)",
        whiteSpace: "nowrap",
      }}
    >
      {index + 1} · {label}
    </span>
  );
}
