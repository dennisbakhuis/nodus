import styles from "./Landing.module.css";

type Props = {
  onClick: () => void;
  disabled?: boolean;
};

/** The single export entry point of a projects view, shown in the view header. */
export function ExportButton({ onClick, disabled = false }: Props) {
  return (
    <button
      type="button"
      className={styles.secondary}
      onClick={onClick}
      disabled={disabled}
      title="Download the projects shown as CSV"
    >
      Export
    </button>
  );
}
