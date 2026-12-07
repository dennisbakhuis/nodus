import { useId, useState, type ReactNode } from "react";
import { Button } from "../shared/Button";
import lower from "./ProjectLower.module.css";

type Props = {
  label: string;
  children: (close: () => void) => ReactNode;
};

/**
 * A "+ Add" button that reveals its inputs on demand instead of showing them
 * as an always-open empty row.
 *
 * Parameters
 * ----------
 * label
 *     Text after the plus sign, for example "Add editor".
 * children
 *     Render function for the inputs; receives a function that hides them.
 */
export function ProjectAddReveal({ label, children }: Props) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className={lower.addRow}>
      <Button
        type="button"
        size="xs"
        variant="secondary"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? "Cancel" : `+ ${label}`}
      </Button>
      {open && (
        <div id={panelId} className={lower.reveal}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
