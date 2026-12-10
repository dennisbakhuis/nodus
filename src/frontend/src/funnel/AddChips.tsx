import {
  createContext,
  useContext,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import styles from "./AddChips.module.css";

type Slots = { chips: HTMLElement | null; forms: HTMLElement | null };

const SlotsContext = createContext<Slots>({ chips: null, forms: null });

/**
 * One row of add chips for the empty groups of a section, with the open add
 * forms below it. Wrap the groups of a section in it: each empty group that
 * uses `AddChip` puts its chip in the row and its form under it. The row
 * stays out of the way while it has no chips.
 *
 * Parameters
 * ----------
 * children
 *     The groups. The row and the forms render after them.
 */
export function AddChipsRow({ children }: { children: ReactNode }) {
  const [chips, setChips] = useState<HTMLElement | null>(null);
  const [forms, setForms] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => ({ chips, forms }), [chips, forms]);
  return (
    <SlotsContext.Provider value={slots}>
      {children}
      <div className={styles.row} ref={setChips} />
      <div className={styles.forms} ref={setForms} />
    </SlotsContext.Provider>
  );
}

type ChipProps = {
  /** The target, for example "Technology"; shown as "+ Technology". */
  label: string;
  /** Position in the row; chips sort by it whatever order they mount in. */
  order?: number;
  /** Render function for the add form; receives a function that closes it. */
  children?: (close: () => void) => ReactNode;
  /** For a chip that does something at once instead of opening a form. */
  onClick?: () => void;
};

/**
 * A "+ Label" chip for an empty group. Opens the group's add form under the
 * row of chips, or runs `onClick`. Without an `AddChipsRow` around it, the
 * chip and its form render in place.
 */
export function AddChip({ label, order = 0, children, onClick }: ChipProps) {
  const { chips, forms } = useContext(SlotsContext);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const chip = (
    <button
      type="button"
      className={styles.chip}
      style={{ order }}
      aria-expanded={children ? open : undefined}
      aria-controls={children && open ? panelId : undefined}
      onClick={onClick ?? (() => setOpen((v) => !v))}
    >
      + {label}
    </button>
  );
  const form =
    children && open ? (
      <div id={panelId} className={styles.form}>
        {children(() => setOpen(false))}
      </div>
    ) : null;
  if (!chips) {
    return (
      <div className={styles.forms}>
        {chip}
        {form}
      </div>
    );
  }
  return (
    <>
      {createPortal(chip, chips)}
      {form && forms ? createPortal(form, forms) : null}
    </>
  );
}
