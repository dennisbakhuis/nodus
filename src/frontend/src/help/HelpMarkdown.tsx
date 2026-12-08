import { useMemo, type CSSProperties, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { Link, useInRouterContext } from "react-router-dom";
import remarkGfm from "remark-gfm";
import { HelpFigure } from "./HelpFigure";
import { isFigureSrc } from "./figures/registry";

export type HelpMarkdownVariant = "default" | "compact";

type Props = {
  source: string;
  /** When true, h2/h3 get a slugified `id` so they can be linked to (used by
   * the Guide page's chapter side-menu). */
  withAnchors?: boolean;
  /** `compact` tightens type and spacing for use inside cards. */
  variant?: HelpMarkdownVariant;
  /** Called with the slug of a `[text](help:slug)` link. When absent, such
   * links open the Guide instead. */
  onHelpLink?: (slug: string) => void;
};

const HELP_PREFIX = "help:";
const GUIDE_PATH = "/guide";

/** The slug a `help:` link points at, or null for any other URL. */
export function helpLinkSlug(href: string | undefined): string | null {
  if (typeof href !== "string" || !href.startsWith(HELP_PREFIX)) return null;
  const slug = href.slice(HELP_PREFIX.length).trim();
  return /^[a-z0-9][a-z0-9-]*$/.test(slug) ? slug : null;
}

/** Keep only the URLs help text may use; everything else becomes empty. */
export function helpUrlTransform(url: string): string {
  if (isFigureSrc(url) || helpLinkSlug(url) !== null) return url;
  if (/^(https?:|mailto:)/i.test(url)) return url;
  if (url.startsWith("#") || (url.startsWith("/") && !url.startsWith("//"))) {
    return url;
  }
  return "";
}

/** Slugify heading text into a stable anchor id, matching the Guide TOC. */
export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

function nodeText(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number") {
    return String(children);
  }
  if (Array.isArray(children)) return children.map(nodeText).join("");
  if (
    children &&
    typeof children === "object" &&
    "props" in children &&
    (children as { props?: { children?: ReactNode } }).props
  ) {
    return nodeText(
      (children as { props: { children?: ReactNode } }).props.children,
    );
  }
  return "";
}

const styles = {
  h1: {
    fontSize: "var(--font-size-2xl)",
    fontWeight: "var(--font-weight-semibold)",
    color: "var(--neutral-ink)",
    margin: "0 0 var(--space-3) 0",
    lineHeight: 1.2,
  },
  h2: {
    fontSize: "var(--type-section)",
    fontWeight: "var(--font-weight-semibold)",
    color: "var(--neutral-ink)",
    margin: "var(--space-6) 0 var(--space-2) 0",
    lineHeight: 1.3,
  },
  h3: {
    fontSize: "var(--type-body)",
    fontWeight: "var(--font-weight-semibold)",
    color: "var(--neutral-ink)",
    margin: "var(--space-4) 0 var(--space-2) 0",
  },
  p: {
    fontSize: "var(--type-body)",
    lineHeight: 1.55,
    margin: "0 0 var(--space-3) 0",
    color: "var(--neutral-ink)",
  },
  ul: {
    listStyle: "disc",
    margin: "0 0 var(--space-3) 0",
    paddingLeft: "var(--space-5)",
  },
  ol: {
    listStyle: "decimal",
    margin: "0 0 var(--space-3) 0",
    paddingLeft: "var(--space-5)",
  },
  li: {
    fontSize: "var(--type-body)",
    lineHeight: 1.55,
    marginBottom: "var(--space-1)",
    color: "var(--neutral-ink)",
  },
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
  pre: {
    backgroundColor: "var(--surface-code)",
    borderRadius: "var(--radius-md)",
    padding: "var(--space-3)",
    overflowX: "auto",
    margin: "0 0 var(--space-3) 0",
    fontSize: "0.9em",
    lineHeight: 1.5,
  },
  blockquote: {
    margin: "0 0 var(--space-3) 0",
    padding: "0 0 0 var(--space-4)",
    borderLeft: "1px solid var(--neutral-control-border)",
    color: "var(--neutral-ink-muted)",
  },
  img: {
    maxWidth: "100%",
    height: "auto",
    display: "block",
    margin: "var(--space-3) 0",
    borderRadius: "var(--radius-md)",
    border: "1px solid var(--neutral-hairline)",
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
    margin: "var(--space-5) 0",
  },
} satisfies Record<string, CSSProperties>;

const compactStyles = {
  h1: {
    ...styles.h1,
    fontSize: "var(--type-section)",
    margin: "0 0 var(--space-2) 0",
  },
  h2: {
    ...styles.h2,
    fontSize: "var(--type-body)",
    margin: "var(--space-3) 0 var(--space-1) 0",
  },
  h3: {
    ...styles.h3,
    fontSize: "var(--font-size-sm)",
    margin: "var(--space-2) 0 var(--space-1) 0",
  },
  p: {
    ...styles.p,
    fontSize: "var(--font-size-sm)",
    margin: "0 0 var(--space-2) 0",
  },
  ul: {
    ...styles.ul,
    margin: "0 0 var(--space-2) 0",
    paddingLeft: "var(--space-4)",
  },
  ol: {
    ...styles.ol,
    margin: "0 0 var(--space-2) 0",
    paddingLeft: "var(--space-4)",
  },
  li: { ...styles.li, fontSize: "var(--font-size-sm)", marginBottom: 0 },
  blockquote: {
    ...styles.blockquote,
    margin: "0 0 var(--space-2) 0",
    padding: "var(--space-1) var(--space-3)",
  },
  table: { ...styles.table, margin: "0 0 var(--space-2) 0" },
} satisfies Partial<Record<keyof typeof styles, CSSProperties>>;

type LinkProps = {
  href?: string;
  children?: ReactNode;
  style: CSSProperties;
  onHelpLink?: (slug: string) => void;
};

function HelpLink({ href, children, style, onHelpLink }: LinkProps) {
  const inRouter = useInRouterContext();
  const slug = helpLinkSlug(href);

  if (slug !== null) {
    if (onHelpLink) {
      return (
        <a
          href={`${GUIDE_PATH}`}
          style={style}
          onClick={(event) => {
            event.preventDefault();
            onHelpLink(slug);
          }}
        >
          {children}
        </a>
      );
    }
    return inRouter ? (
      <Link to={GUIDE_PATH} style={style}>
        {children}
      </Link>
    ) : (
      <a href={GUIDE_PATH} style={style}>
        {children}
      </a>
    );
  }

  if (!href) return <span>{children}</span>;

  if (/^https?:/i.test(href)) {
    return (
      <a href={href} style={style} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  }

  if (href.startsWith("/") && inRouter) {
    return (
      <Link to={href} style={style}>
        {children}
      </Link>
    );
  }

  return (
    <a href={href} style={style}>
      {children}
    </a>
  );
}

type ElementNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: { src?: unknown };
  children?: ElementNode[];
};

function isFigureOnly(node: ElementNode | undefined): boolean {
  const kids = (node?.children ?? []).filter(
    (child) => !(child.type === "text" && !child.value?.trim()),
  );
  const only = kids[0];
  return (
    kids.length === 1 &&
    only?.type === "element" &&
    only.tagName === "img" &&
    isFigureSrc(only.properties?.src as string | undefined)
  );
}

function buildComponents(
  variant: HelpMarkdownVariant,
  withAnchors: boolean,
  onHelpLink?: (slug: string) => void,
): Components {
  const st: Record<keyof typeof styles, CSSProperties> =
    variant === "compact" ? { ...styles, ...compactStyles } : styles;
  return {
    h1: ({ children }) => <h1 style={st.h1}>{children}</h1>,
    h2: ({ children }) => (
      <h2
        id={withAnchors ? slugifyHeading(nodeText(children)) : undefined}
        style={st.h2}
      >
        {children}
      </h2>
    ),
    h3: ({ children }) => (
      <h3
        id={withAnchors ? slugifyHeading(nodeText(children)) : undefined}
        style={st.h3}
      >
        {children}
      </h3>
    ),
    p: ({ node, children }) =>
      isFigureOnly(node as ElementNode | undefined) ? (
        <>{children}</>
      ) : (
        <p style={st.p}>{children}</p>
      ),
    ul: ({ children }) => <ul style={st.ul}>{children}</ul>,
    ol: ({ children }) => <ol style={st.ol}>{children}</ol>,
    li: ({ children }) => <li style={st.li}>{children}</li>,
    a: ({ href, children }) => (
      <HelpLink href={href} style={st.a} onHelpLink={onHelpLink}>
        {children}
      </HelpLink>
    ),
    code: ({ children }) => <code style={st.code}>{children}</code>,
    pre: ({ children }) => <pre style={st.pre}>{children}</pre>,
    blockquote: ({ children }) => (
      <blockquote style={st.blockquote}>{children}</blockquote>
    ),
    img: ({ src, alt }) =>
      isFigureSrc(typeof src === "string" ? src : undefined) ? (
        <HelpFigure src={src as string} alt={alt} />
      ) : (
        <>{alt ?? ""}</>
      ),
    table: ({ children }) => <table style={st.table}>{children}</table>,
    th: ({ children }) => <th style={st.th}>{children}</th>,
    td: ({ children }) => <td style={st.td}>{children}</td>,
    hr: () => <hr style={st.hr} />,
  };
}

/**
 * The single markdown renderer for help pages, guide chapters, method help
 * and editor previews. Raw HTML, remote images and unknown link schemes are
 * never rendered.
 */
export function HelpMarkdown({
  source,
  withAnchors = false,
  variant = "default",
  onHelpLink,
}: Props) {
  const components = useMemo(
    () => buildComponents(variant, withAnchors, onHelpLink),
    [variant, withAnchors, onHelpLink],
  );
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={components}
      urlTransform={helpUrlTransform}
    >
      {source}
    </ReactMarkdown>
  );
}
