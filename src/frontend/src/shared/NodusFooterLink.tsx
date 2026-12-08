import { useState } from "react";

export function NodusFooterLink() {
  const [hover, setHover] = useState(false);
  return (
    <a
      href="https://github.com/dennisbakhuis/nodus"
      target="_blank"
      rel="noopener noreferrer"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      aria-label={`Nodus v${__APP_VERSION__} on GitHub (opens in new tab)`}
      style={{
        flexShrink: 0,
        display: "flex",
        justifyContent: "space-between",
        gap: "var(--space-3)",
        padding: "var(--space-3) var(--space-4)",
        borderTop: "var(--rule)",
        background: "var(--color-white)",
        fontSize: "var(--font-size-xs)",
        color: hover ? "var(--color-link-text)" : "var(--color-muted-text)",
        fontFamily: "var(--font-family)",
        textDecoration: hover ? "underline" : "none",
        cursor: "pointer",
      }}
    >
      <span>© Nodus 2026</span>
      <span>v{__APP_VERSION__}</span>
    </a>
  );
}
