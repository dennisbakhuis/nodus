import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "../shared/Button";
import { Modal } from "../shared/Modal";
import { Textarea } from "../shared/Textarea";
import { ErrorNote, useAction } from "./ProjectCommonSection";
import styles from "./ProjectPage.module.css";

type Props = {
  open: boolean;
  title: string;
  label: string;
  confirmLabel: string;
  required?: boolean;
  description?: string;
  extra?: ReactNode;
  extraValid?: boolean;
  onSubmit: (reason: string) => Promise<unknown>;
  onClose: () => void;
};

/** Small dialog asking for one reason, used by hold, resume, reopen and similar actions. */
export function ProjectReasonDialog({
  open,
  title,
  label,
  confirmLabel,
  required = true,
  description,
  extra,
  extraValid = true,
  onSubmit,
  onClose,
}: Props) {
  const [reason, setReason] = useState("");
  const { busy, error, run } = useAction();
  const valid = (!required || reason.trim().length > 0) && extraValid;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const ok = await run(() => onSubmit(reason.trim()));
    if (ok) {
      setReason("");
      onClose();
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <form className={styles.form} onSubmit={submit}>
        {description && <p className={styles.note}>{description}</p>}
        {extra}
        <Textarea
          label={required ? `${label} (required)` : label}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
        />
        <ErrorNote message={error} />
        <div className="nd-dialog__actions">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!valid || busy}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
