import { Icon } from "../shared/Icon";

type Props = {
  onClick: () => void;
  disabled?: boolean;
};

/** The single export entry point of a projects view, shown in the view header. */
export function ExportButton({ onClick, disabled = false }: Props) {
  return (
    <button
      type="button"
      className="nd-btn nd-btn--secondary"
      style={{
        height: "var(--control-sm)",
        padding: "0 var(--space-3)",
        fontSize: "var(--font-size-sm)",
      }}
      onClick={onClick}
      disabled={disabled}
      title="Download the projects shown as CSV"
    >
      <Icon name="download" size={14} />
      Export
    </button>
  );
}
