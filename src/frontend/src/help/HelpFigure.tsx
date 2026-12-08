import { Icon } from "../shared/Icon";
import { useHelpFigureContext } from "./HelpFigureContext";
import { getFigure, parseFigureSrc } from "./figures/registry";

const FORCED_COLOURS = `
.help-figure > details.nd-disclosure > summary::before { content: none; display: none; }
@media (forced-colors: active) {
  .help-figure svg [fill]:not([fill="none"]) { fill: Canvas; }
  .help-figure svg [stroke]:not([stroke="none"]) { stroke: CanvasText; }
  .help-figure svg text[fill] { fill: CanvasText; stroke: none; }
}
`;

const figureStyle = {
  margin: "var(--space-4) 0",
  padding: 0,
} as const;

const captionStyle = {
  fontSize: "var(--font-size-sm)",
  color: "var(--neutral-ink-muted)",
  lineHeight: 1.4,
} as const;

/**
 * Render the figure named by a `figure:` source with a visible caption and,
 * when the figure offers one, a text alternative behind a disclosure.
 */
export function HelpFigure({ src, alt }: { src: string; alt?: string }) {
  const context = useHelpFigureContext();
  const { name, params } = parseFigureSrc(src);
  const definition = getFigure(name);

  if (!definition) {
    if (!import.meta.env.DEV) return null;
    return (
      <p
        role="note"
        style={{
          ...captionStyle,
          border: "1px dashed var(--neutral-control-border)",
          borderRadius: "var(--radius-md)",
          padding: "var(--space-2) var(--space-3)",
        }}
      >
        Figure “{name}” is not available.
      </p>
    );
  }

  const Component = definition.component;
  const missingMethod = definition.needsMethod && !context.method;
  const text = missingMethod
    ? null
    : definition.textAlternative?.({ params, context });

  return (
    <figure className="help-figure" style={figureStyle}>
      {missingMethod ? (
        <p
          role="note"
          style={{
            ...captionStyle,
            border: "1px dashed var(--neutral-control-border)",
            borderRadius: "var(--radius-md)",
            padding: "var(--space-3)",
            margin: 0,
          }}
        >
          This diagram is drawn from the published process, which is not
          available here.
        </p>
      ) : (
        <Component params={params} context={context} />
      )}
      {alt ? <figcaption style={captionStyle}>{alt}</figcaption> : null}
      {text ? (
        <details
          className="nd-disclosure"
          style={{ ...captionStyle, marginTop: "var(--space-1)" }}
        >
          <summary
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "var(--space-1)",
            }}
          >
            <Icon name="chevron-right" size={12} className="nd-chevron" />
            Show as text
          </summary>
          <p style={{ margin: "var(--space-1) 0 0 0" }}>{text}</p>
        </details>
      ) : null}
      <style>{FORCED_COLOURS}</style>
    </figure>
  );
}
