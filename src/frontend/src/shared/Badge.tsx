import { type ReactNode, type CSSProperties } from "react";

type Variant =
  | "default"
  | "primary"
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "neutral";

type Props = {
  variant?: Variant;
  children: ReactNode;
  style?: CSSProperties;
};

const TONES: Record<Variant, string> = {
  default: "neutral",
  primary: "current",
  success: "success",
  warning: "warning",
  danger: "danger",
  info: "info",
  neutral: "quiet",
};

/** A short state as plain text behind a small mark, never a pill. */
export function Badge({ variant = "default", children, style }: Props) {
  return (
    <span className="nd-status" data-tone={TONES[variant]} style={style}>
      {children}
    </span>
  );
}
