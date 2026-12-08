import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export type StatusBannerVariant = "success" | "error" | "info" | "warning";

type Props = {
  variant: StatusBannerVariant;
  /**
   * Banner message. Pass `null` to hide. Hidden banners still render an empty
   * `aria-live` region so screen-reader announcements fire when a message
   * later appears.
   */
  message: ReactNode | null;
  onDismiss?: () => void;
};

const VARIANTS: Record<
  StatusBannerVariant,
  { icon: IconName; role: "status" | "alert" }
> = {
  success: { icon: "check", role: "status" },
  info: { icon: "info", role: "status" },
  warning: { icon: "warning", role: "status" },
  error: { icon: "warning", role: "alert" },
};

/**
 * Single source of truth for save / error / info banners.
 *
 * Wraps every visible status update in a polite live region so screen-reader
 * users hear the change without breaking flow. `error` variant uses
 * `role="alert"` (assertive) so users hear it immediately.
 */
export function StatusBanner({ variant, message, onDismiss }: Props) {
  const v = VARIANTS[variant];
  return (
    <div
      role={v.role}
      aria-live={v.role === "alert" ? "assertive" : "polite"}
      className={message != null ? "nd-banner" : undefined}
      data-tone={variant}
    >
      {message != null && <Icon name={v.icon} />}
      {message != null && <span className="nd-banner__text">{message}</span>}
      {message != null && onDismiss !== undefined && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="nd-banner__close"
        >
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  );
}
