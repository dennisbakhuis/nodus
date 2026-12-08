import { useId, useState, type ReactNode } from "react";
import { Button } from "../shared/Button";
import lower from "./ProjectLower.module.css";

type Props = {
  label: string;
  children: (close: () => void) => ReactNode;
};

/**
 * A quiet add action that reveals its inputs on demand instead of showing them
 * as an always-open empty row.
 *
 * Parameters
 * ----------
 * label
 *     The action, for example "Add editor"; read out with a leading plus.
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
        variant="ghost"
        aria-label={open ? undefined : `+ ${label}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? "Cancel" : label}
      </Button>
      {open && (
        <div id={panelId} className={lower.reveal}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
