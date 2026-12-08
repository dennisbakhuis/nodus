import type { CSSProperties } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

type Props = {
  source: string;
};

/** Body copy: prose at the reading size, on a measure that stays readable. */
const body: CSSProperties = {
  fontSize: "var(--type-body)",
  lineHeight: 1.6,
  color: "var(--neutral-ink)",
  maxWidth: "72ch",
  margin: "0 0 var(--space-3) 0",
};

const styles: Record<string, CSSProperties> = {
  p: body,
  ul: {
    listStyle: "disc",
    margin: "0 0 var(--space-3) 0",
    paddingLeft: "var(--space-5)",
    maxWidth: "72ch",
  },
  ol: {
    listStyle: "decimal",
    margin: "0 0 var(--space-3) 0",
    paddingLeft: "var(--space-5)",
    maxWidth: "72ch",
  },
  li: { ...body, margin: "0 0 var(--space-1) 0" },
  strong: { fontWeight: "var(--font-weight-semibold)" },
  a: {
    color: "var(--brand-link)",
    textDecoration: "underline",
    textUnderlineOffset: "3px",
  },
  code: {
    backgroundColor: "var(--surface-code)",
    borderRadius: "var(--radius-sm)",
    padding: "1px 6px",
    fontFamily: "var(--font-family-mono)",
    fontSize: "0.92em",
  },
  blockquote: {
    margin: "0 0 var(--space-3) 0",
    padding: "0 0 0 var(--space-4)",
    borderLeft: "1px solid var(--neutral-control-border)",
    color: "var(--neutral-ink-muted)",
  },
  heading: {
    fontSize: "var(--type-body)",
    fontWeight: "var(--font-weight-semibold)",
    color: "var(--neutral-ink)",
    margin: "var(--space-3) 0 var(--space-1) 0",
  },
  table: {
    borderCollapse: "collapse",
    width: "100%",
    margin: "0 0 var(--space-3) 0",
    fontSize: "var(--font-size-sm)",
  },
  th: {
    textAlign: "left",
    padding: "var(--space-2)",
    borderBottom: "1px solid var(--table-head-rule)",
    color: "var(--table-head-ink)",
    fontWeight: "var(--font-weight-medium)",
  },
  td: {
    padding: "var(--space-2)",
    borderBottom: "1px solid var(--table-row-rule)",
    verticalAlign: "top",
  },
  hr: {
    border: "none",
    borderTop: "1px solid var(--neutral-hairline)",
    margin: "var(--space-4) 0",
  },
};

const components: Components = {
  p: ({ children }) => <p style={styles.p}>{children}</p>,
  ul: ({ children }) => <ul style={styles.ul}>{children}</ul>,
  ol: ({ children }) => <ol style={styles.ol}>{children}</ol>,
  li: ({ children }) => <li style={styles.li}>{children}</li>,
  strong: ({ children }) => <strong style={styles.strong}>{children}</strong>,
  a: ({ href, children }) => (
    <a
      href={href}
      style={styles.a}
      target={href?.startsWith("http") ? "_blank" : undefined}
      rel={href?.startsWith("http") ? "noopener noreferrer" : undefined}
    >
      {children}
    </a>
  ),
  code: ({ children }) => <code style={styles.code}>{children}</code>,
  blockquote: ({ children }) => (
    <blockquote style={styles.blockquote}>{children}</blockquote>
  ),
  // Curators write field-level prose, not documents, so every heading level
  // renders at body weight rather than growing the page's heading hierarchy.
  h1: ({ children }) => <p style={styles.heading}>{children}</p>,
  h2: ({ children }) => <p style={styles.heading}>{children}</p>,
  h3: ({ children }) => <p style={styles.heading}>{children}</p>,
  h4: ({ children }) => <p style={styles.heading}>{children}</p>,
  h5: ({ children }) => <p style={styles.heading}>{children}</p>,
  h6: ({ children }) => <p style={styles.heading}>{children}</p>,
  table: ({ children }) => <table style={styles.table}>{children}</table>,
  th: ({ children }) => <th style={styles.th}>{children}</th>,
  td: ({ children }) => <td style={styles.td}>{children}</td>,
  hr: () => <hr style={styles.hr} />,
  // Factsheet prose is typed by curators, not authored as a document; an
  // embedded remote image would be an unreviewed external request, so the
  // alt text is shown instead.
  img: ({ alt }) => <span style={styles.p}>{alt ?? ""}</span>,
};

/**
 * Render a factsheet text field as Markdown.
 *
 * `remarkBreaks` is deliberate: these fields were plain text rendered with
 * `white-space: pre-wrap`, so existing content relies on single newlines being
 * visible line breaks. Standard Markdown would reflow those into one paragraph
 * and silently reformat every factsheet written so far.
 */
export function FactsheetMarkdown({ source }: Props) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkBreaks]}
      components={components}
    >
      {source}
    </ReactMarkdown>
  );
}
