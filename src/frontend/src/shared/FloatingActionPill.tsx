/**
 * Floating action pill.
 *
 * A button that floats above another surface (typically the radar drawing
 * or a map). Currently used for the "All segments" focus escape; future
 * surfaces can land here so the style stays consistent across the app.
 */

import type { CSSProperties, ReactNode } from "react";

type Props = {
  onClick: () => void;
  ariaLabel: string;
  children: ReactNode;
  /**
   * Absolute placement relative to the parent positioned container.
   * Defaults to top-left ({ top: 130, left: "var(--space-3)" }).
   */
  position?: Pick<CSSProperties, "top" | "right" | "bottom" | "left">;
};

const DEFAULT_POSITION: Pick<CSSProperties, "top" | "left"> = {
  top: 130,
  left: "var(--space-3)",
};

export function FloatingActionPill({
  onClick,
  ariaLabel,
  children,
  position,
}: Props) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className="nd-float-btn"
      style={{
        position: "absolute",
        ...(position ?? DEFAULT_POSITION),
        zIndex: 20,
      }}
    >
      {children}
    </button>
  );
}
