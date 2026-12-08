import { type CSSProperties } from "react";

type Props = {
  name: string;
  slug: string;
  size?: "sm" | "md";
  style?: CSSProperties;
};

const TINTS: ReadonlyArray<string> = [
  "var(--data-party-1)",
  "var(--data-party-2)",
  "var(--data-party-3)",
  "var(--data-party-4)",
  "var(--data-party-5)",
  "var(--data-party-6)",
];

function tintFor(slug: string): string {
  let hash = 0;
  for (let i = 0; i < slug.length; i += 1) {
    hash = (hash * 31 + slug.charCodeAt(i)) | 0;
  }
  const index = Math.abs(hash) % TINTS.length;
  return TINTS[index]!;
}

/** An organisation's name behind a small square in its own tint. */
export function PartyBadge({ name, slug, size = "md", style }: Props) {
  return (
    <span
      data-slug={slug}
      data-size={size}
      aria-label={`Party: ${name}`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        fontSize: size === "sm" ? "var(--font-size-xs)" : "var(--font-size-sm)",
        lineHeight: 1.4,
        color: "var(--neutral-ink)",
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          flex: "none",
          width: 8,
          height: 8,
          borderRadius: "var(--radius-sm)",
          backgroundColor: tintFor(slug),
        }}
      />
      {name}
    </span>
  );
}
