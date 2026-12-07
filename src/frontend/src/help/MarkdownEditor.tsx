import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { HelpMarkdown } from "./HelpMarkdown";
import { figureNames, getFigure } from "./figures/registry";

type Props = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  maxLength: number;
  rows?: number;
  hint?: string;
};

type Edit = { text: string; start: number; end: number };

const NARROW_QUERY = "(max-width: 760px)";
const WARN_RATIO = 0.9;

const buttonStyle: CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "var(--radius-sm)",
  background: "var(--color-white)",
  color: "var(--color-brand-dark-blue)",
  padding: "var(--space-1) var(--space-3)",
  fontSize: "var(--font-size-sm)",
  cursor: "pointer",
};

function wrapSelection(
  value: string,
  start: number,
  end: number,
  before: string,
  after: string,
  placeholder: string,
): Edit {
  const selected = value.slice(start, end) || placeholder;
  const text =
    value.slice(0, start) + before + selected + after + value.slice(end);
  return {
    text,
    start: start + before.length,
    end: start + before.length + selected.length,
  };
}

function prefixLines(value: string, start: number, end: number): Edit {
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const found = value.indexOf("\n", end);
  const lineEnd = found === -1 ? value.length : found;
  const block = value.slice(lineStart, lineEnd) || "item";
  const list = block
    .split("\n")
    .map((line) => (line.startsWith("- ") ? line : `- ${line}`))
    .join("\n");
  return {
    text: value.slice(0, lineStart) + list + value.slice(lineEnd),
    start: lineStart,
    end: lineStart + list.length,
  };
}

function insertFigure(
  value: string,
  start: number,
  end: number,
  name: string,
): Edit {
  const caption = getFigure(name)?.title ?? "Caption";
  const snippet = `\n\n![${caption}](figure:${name})\n\n`;
  return {
    text: value.slice(0, start) + snippet + value.slice(end),
    start: start + snippet.length,
    end: start + snippet.length,
  };
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(NARROW_QUERY);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}

/**
 * Controlled markdown textarea with a character counter, a small toolbar
 * (bold, list, link, insert figure) and a live preview rendered by
 * `HelpMarkdown`. The preview sits beside the text at wide widths and behind
 * a Write / Preview tab pair when narrow.
 */
export function MarkdownEditor({
  value,
  onChange,
  label,
  maxLength,
  rows = 8,
  hint,
}: Props) {
  const uid = useId();
  const textareaId = `${uid}-text`;
  const hintId = `${uid}-hint`;
  const counterId = `${uid}-count`;
  const menuId = `${uid}-menu`;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const pendingSelection = useRef<{ start: number; end: number } | null>(null);
  const narrow = useNarrow();
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const selection = pendingSelection.current;
    const area = textareaRef.current;
    if (selection && area) {
      area.focus();
      area.setSelectionRange(selection.start, selection.end);
      pendingSelection.current = null;
    }
  }, [value]);

  const apply = useCallback(
    (build: (text: string, start: number, end: number) => Edit) => {
      const area = textareaRef.current;
      const start = area?.selectionStart ?? value.length;
      const end = area?.selectionEnd ?? value.length;
      const edit = build(value, start, end);
      if (edit.text.length > maxLength) return;
      pendingSelection.current = { start: edit.start, end: edit.end };
      onChange(edit.text);
    },
    [value, maxLength, onChange],
  );

  const remaining = maxLength - value.length;
  const nearLimit = value.length >= maxLength * WARN_RATIO;
  const showWrite = !narrow || tab === "write";
  const showPreview = !narrow || tab === "preview";
  const names = figureNames();

  const onMenuKey = (event: KeyboardEvent<HTMLUListElement>) => {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    );
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      setMenuOpen(false);
      menuButtonRef.current?.focus();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(index + 1) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(index - 1 + items.length) % items.length]?.focus();
    }
  };

  return (
    <div className="markdown-editor">
      <label
        htmlFor={textareaId}
        style={{
          display: "block",
          fontWeight: "var(--font-weight-bold)",
          marginBottom: "var(--space-1)",
        }}
      >
        {label}
      </label>
      {hint ? (
        <p
          id={hintId}
          style={{
            margin: "0 0 var(--space-2) 0",
            fontSize: "var(--font-size-sm)",
            color: "var(--color-muted-text)",
          }}
        >
          {hint}
        </p>
      ) : null}

      {narrow ? (
        <div
          role="tablist"
          aria-label={`${label} view`}
          style={{
            display: "flex",
            gap: "var(--space-1)",
            marginBottom: "var(--space-2)",
          }}
        >
          {(["write", "preview"] as const).map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              onClick={() => setTab(name)}
              style={{
                ...buttonStyle,
                fontWeight:
                  tab === name ? "var(--font-weight-bold)" : undefined,
              }}
            >
              {name === "write" ? "Write" : "Preview"}
            </button>
          ))}
        </div>
      ) : null}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: narrow ? "1fr" : "1fr 1fr",
          gap: "var(--space-4)",
          alignItems: "start",
        }}
      >
        {showWrite ? (
          <div>
            <div
              role="toolbar"
              aria-label={`${label} formatting`}
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "var(--space-1)",
                marginBottom: "var(--space-1)",
                position: "relative",
              }}
            >
              <button
                type="button"
                style={{
                  ...buttonStyle,
                  fontWeight: "var(--font-weight-bold)",
                }}
                onClick={() =>
                  apply((t, s, e) =>
                    wrapSelection(t, s, e, "**", "**", "bold text"),
                  )
                }
              >
                Bold
              </button>
              <button
                type="button"
                style={buttonStyle}
                onClick={() => apply(prefixLines)}
              >
                List
              </button>
              <button
                type="button"
                style={buttonStyle}
                onClick={() =>
                  apply((t, s, e) =>
                    wrapSelection(t, s, e, "[", "](https://)", "link text"),
                  )
                }
              >
                Link
              </button>
              <button
                ref={menuButtonRef}
                type="button"
                style={buttonStyle}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-controls={menuOpen ? menuId : undefined}
                onClick={() => setMenuOpen((open) => !open)}
              >
                Insert figure
              </button>
              {menuOpen ? (
                <ul
                  id={menuId}
                  role="menu"
                  aria-label="Figures"
                  onKeyDown={onMenuKey}
                  style={{
                    position: "absolute",
                    top: "100%",
                    right: 0,
                    zIndex: 5,
                    margin: 0,
                    padding: "var(--space-1)",
                    listStyle: "none",
                    background: "var(--color-white)",
                    border: "1px solid var(--color-border)",
                    borderRadius: "var(--radius-md)",
                    boxShadow: "var(--shadow-panel)",
                    minWidth: 220,
                  }}
                >
                  {names.map((name, i) => (
                    <li key={name} role="none">
                      <button
                        type="button"
                        role="menuitem"
                        ref={(node) => {
                          if (node && i === 0) node.focus();
                        }}
                        onClick={() => {
                          setMenuOpen(false);
                          apply((t, s, e) => insertFigure(t, s, e, name));
                        }}
                        style={{
                          ...buttonStyle,
                          width: "100%",
                          textAlign: "left",
                          border: "none",
                        }}
                      >
                        {getFigure(name)?.title ?? name}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <textarea
              id={textareaId}
              ref={textareaRef}
              value={value}
              rows={rows}
              maxLength={maxLength}
              onChange={(event) => onChange(event.target.value)}
              aria-describedby={[hint ? hintId : null, counterId]
                .filter(Boolean)
                .join(" ")}
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "var(--space-2)",
                font: "inherit",
                border: "1px solid var(--color-border)",
                borderRadius: "var(--radius-md)",
                resize: "vertical",
              }}
            />
            <p
              id={counterId}
              style={{
                margin: "var(--space-1) 0 0 0",
                fontSize: "var(--font-size-sm)",
                textAlign: "right",
                color: nearLimit
                  ? "var(--color-danger)"
                  : "var(--color-muted-text)",
              }}
            >
              {value.length} / {maxLength} characters
              <span
                role="status"
                style={{
                  position: "absolute",
                  width: 1,
                  height: 1,
                  overflow: "hidden",
                  clip: "rect(0 0 0 0)",
                }}
              >
                {nearLimit ? `${remaining} characters left` : ""}
              </span>
            </p>
          </div>
        ) : null}
        {showPreview ? (
          <section
            aria-label={`${label} preview`}
            style={{
              border: "1px solid var(--color-border)",
              borderRadius: "var(--radius-md)",
              padding: "var(--space-3)",
              minHeight: 80,
              background: "var(--color-brand-near-white)",
              overflowWrap: "anywhere",
            }}
          >
            {value.trim() ? (
              <HelpMarkdown source={value} />
            ) : (
              <p style={{ margin: 0, color: "var(--color-muted-text)" }}>
                Nothing to preview yet.
              </p>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
}
