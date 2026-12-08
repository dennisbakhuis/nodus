import type { CSSProperties, ReactNode } from "react";

/**
 * The one icon set: 16px line icons on a 16 unit grid, 1.5 stroke, round
 * joins, drawn in the current text colour.
 */
export type IconName =
  | "chevron-right"
  | "chevron-down"
  | "chevron-left"
  | "plus"
  | "minus"
  | "close"
  | "check"
  | "search"
  | "home"
  | "reset"
  | "download"
  | "arrow-right"
  | "panel-left"
  | "menu"
  | "play"
  | "pause"
  | "help"
  | "chevron-up"
  | "arrow-left"
  | "arrow-up"
  | "arrow-down"
  | "sort"
  | "warning"
  | "info"
  | "external-link"
  | "expand"
  | "edit"
  | "delete"
  | "upload"
  | "drag-handle"
  | "more"
  | "copy"
  | "link"
  | "lock"
  | "globe"
  | "image"
  | "user"
  | "calendar"
  | "filter"
  | "settings"
  | "star"
  | "undo"
  | "stop"
  | "circle"
  | "dot";

const PATHS: Record<IconName, ReactNode> = {
  "chevron-right": <path d="M6 3.5 10.5 8 6 12.5" />,
  "chevron-down": <path d="M3.5 6 8 10.5 12.5 6" />,
  "chevron-left": <path d="M10 3.5 5.5 8 10 12.5" />,
  plus: <path d="M8 3.25v9.5M3.25 8h9.5" />,
  minus: <path d="M3.25 8h9.5" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  check: <path d="M3.5 8.5 6.5 11.5 12.5 4.75" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.25 10.25 13.5 13.5" />
    </>
  ),
  home: (
    <>
      <path d="M2.75 7.5 8 3l5.25 4.5" />
      <path d="M4.25 6.75v6h7.5v-6" />
    </>
  ),
  reset: (
    <>
      <path d="M3.25 8a4.75 4.75 0 1 0 1.6-3.55" />
      <path d="M3 2.75v2.5h2.5" />
    </>
  ),
  download: (
    <>
      <path d="M8 2.75v7.5M4.75 7.25 8 10.5l3.25-3.25" />
      <path d="M3 13.25h10" />
    </>
  ),
  "arrow-right": <path d="M3 8h10M9.25 4.25 13 8l-3.75 3.75" />,
  "panel-left": (
    <>
      <rect x="2.25" y="3" width="11.5" height="10" rx="1.5" />
      <path d="M6 3v10" />
    </>
  ),
  menu: <path d="M2.75 4.5h10.5M2.75 8h10.5M2.75 11.5h10.5" />,
  play: <path d="M5 3.5v9l7-4.5z" />,
  pause: <path d="M5.5 3.5v9M10.5 3.5v9" />,
  help: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M6.4 6.4a1.7 1.7 0 1 1 2.4 1.55c-.5.25-.8.6-.8 1.15" />
      <path d="M8 11.2v.05" />
    </>
  ),
  "chevron-up": <path d="M3.5 10 8 5.5 12.5 10" />,
  "arrow-left": <path d="M13 8H3M6.75 4.25 3 8l3.75 3.75" />,
  "arrow-up": <path d="M8 13V3M4.25 6.75 8 3l3.75 3.75" />,
  "arrow-down": <path d="M8 3v10M4.25 9.25 8 13l3.75-3.75" />,
  sort: <path d="M5 6.25 8 3.25l3 3M5 9.75l3 3 3-3" />,
  warning: (
    <>
      <path d="M8 2.5 14 13H2z" />
      <path d="M8 6.5v3M8 11.25v.05" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 7.25v3.5M8 5.2v.05" />
    </>
  ),
  "external-link": (
    <>
      <path d="M9.25 2.75h4v4M13.25 2.75 7.5 8.5" />
      <path d="M11.5 9.5v2.75a1 1 0 0 1-1 1h-6.75a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1H6.5" />
    </>
  ),
  expand: (
    <path d="M9.75 2.75h3.5v3.5M13.25 2.75 9.5 6.5M6.25 13.25h-3.5v-3.5M2.75 13.25 6.5 9.5" />
  ),
  edit: (
    <>
      <path d="M10.75 2.75 13.25 5.25 5.5 13H3v-2.5z" />
      <path d="M9.25 4.25l2.5 2.5" />
    </>
  ),
  delete: (
    <>
      <path d="M2.75 4.25h10.5M6.25 4.25v-1.5h3.5v1.5" />
      <path d="M4 4.25l.6 9h6.8l.6-9M6.6 7v3.5M9.4 7v3.5" />
    </>
  ),
  upload: (
    <>
      <path d="M8 10.25v-7.5M4.75 6 8 2.75 11.25 6" />
      <path d="M3 13.25h10" />
    </>
  ),
  "drag-handle": (
    <g fill="currentColor" stroke="none">
      <circle cx="6" cy="4" r="1.1" />
      <circle cx="10" cy="4" r="1.1" />
      <circle cx="6" cy="8" r="1.1" />
      <circle cx="10" cy="8" r="1.1" />
      <circle cx="6" cy="12" r="1.1" />
      <circle cx="10" cy="12" r="1.1" />
    </g>
  ),
  more: (
    <g fill="currentColor" stroke="none">
      <circle cx="3.5" cy="8" r="1.2" />
      <circle cx="8" cy="8" r="1.2" />
      <circle cx="12.5" cy="8" r="1.2" />
    </g>
  ),
  copy: (
    <>
      <rect x="5.5" y="5.5" width="7.75" height="7.75" rx="1.25" />
      <path d="M10.5 5.5V4a1.25 1.25 0 0 0-1.25-1.25H4A1.25 1.25 0 0 0 2.75 4v5.25A1.25 1.25 0 0 0 4 10.5h1.5" />
    </>
  ),
  link: (
    <>
      <path d="M6.9 9.1a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.9.9" />
      <path d="M9.1 6.9a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.9-.9" />
    </>
  ),
  lock: (
    <>
      <rect x="3.25" y="7" width="9.5" height="6.25" rx="1.25" />
      <path d="M5.25 7V5.25a2.75 2.75 0 0 1 5.5 0V7" />
    </>
  ),
  globe: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M2.25 8h11.5M8 2.25c1.6 1.5 2.4 3.4 2.4 5.75S9.6 12.25 8 13.75C6.4 12.25 5.6 10.35 5.6 8S6.4 3.75 8 2.25z" />
    </>
  ),
  image: (
    <>
      <rect x="2.25" y="3" width="11.5" height="10" rx="1.5" />
      <path d="M2.5 11 5.75 7.75 8.5 10.5l1.75-1.75 3.25 3.25" />
      <path d="M10.5 5.9v.05" />
    </>
  ),
  user: (
    <>
      <circle cx="8" cy="5.5" r="2.75" />
      <path d="M2.75 13.25c.5-2.4 2.6-3.5 5.25-3.5s4.75 1.1 5.25 3.5" />
    </>
  ),
  calendar: (
    <>
      <rect x="2.5" y="3.5" width="11" height="9.75" rx="1.5" />
      <path d="M2.5 6.75h11M5.5 2.25v2.5M10.5 2.25v2.5" />
    </>
  ),
  filter: <path d="M2.75 4.25h10.5M4.75 8h6.5M6.75 11.75h2.5" />,
  settings: (
    <>
      <path d="M2.75 5h4.5M10.75 5h2.5M2.75 11h2.5M8.75 11h4.5" />
      <circle cx="9" cy="5" r="1.75" />
      <circle cx="7" cy="11" r="1.75" />
    </>
  ),
  star: (
    <path d="M8 2.5l1.7 3.5 3.8.5-2.8 2.65.7 3.8L8 11.1l-3.4 1.85.7-3.8L2.5 6.5l3.8-.5z" />
  ),
  undo: (
    <>
      <path d="M5.75 3.25 2.75 6.25l3 3" />
      <path d="M2.75 6.25h6.5a3.5 3.5 0 0 1 0 7H6" />
    </>
  ),
  stop: <rect x="4" y="4" width="8" height="8" rx="1" />,
  circle: <circle cx="8" cy="8" r="4.75" />,
  dot: <circle cx="8" cy="8" r="3" fill="currentColor" stroke="none" />,
};

type Props = {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
  /** Accessible name, for an icon that stands alone without visible text. */
  label?: string;
};

/**
 * A line icon. It is decorative by default, so the control around it carries
 * the label; pass `label` when the icon is the only thing that says it.
 */
export function Icon({ name, size = 16, className, style, label }: Props) {
  return (
    <svg
      aria-hidden={label == null ? "true" : undefined}
      role={label == null ? undefined : "img"}
      aria-label={label}
      focusable="false"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: "inline-block", flex: "none", ...style }}
    >
      {PATHS[name]}
    </svg>
  );
}
