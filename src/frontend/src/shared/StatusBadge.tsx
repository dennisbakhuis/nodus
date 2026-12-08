import { type CSSProperties } from "react";

type RegistryStatus = "OnRadar" | "Backlog" | "Adopted" | "Archive";

type Props = {
  status: RegistryStatus | string;
  style?: CSSProperties;
};

type StatusDef = {
  tone: "on-radar" | "neutral" | "success" | "quiet";
  label: string;
};

function statusDef(status: string): StatusDef {
  switch (status) {
    case "OnRadar":
      return { tone: "on-radar", label: "On Radar" };
    case "Backlog":
      return { tone: "neutral", label: "Backlog" };
    case "Adopted":
      return { tone: "success", label: "Adopted" };
    case "Archive":
      return { tone: "quiet", label: "Archive" };
    default:
      return { tone: "quiet", label: status };
  }
}

/** Where a technology stands, as text behind a small mark. */
export function StatusBadge({ status, style }: Props) {
  const { tone, label } = statusDef(status);

  return (
    <span
      aria-label={`Status: ${label}`}
      className="nd-status"
      data-tone={tone}
      style={style}
    >
      {label}
    </span>
  );
}
