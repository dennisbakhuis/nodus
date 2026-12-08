import { useState, type FormEvent } from "react";
import { nominateTechnology } from "../api/funnelRadar";
import { Button } from "../shared/Button";
import { Input } from "../shared/Input";
import { Modal } from "../shared/Modal";
import { StatusBanner } from "../shared/StatusBanner";
import type { ProjectDetail } from "./projectTypes";
import styles from "./RadarLinks.module.css";

type Props = {
  open: boolean;
  projectIdentifier: string;
  initialName?: string;
  onClose: () => void;
  onNominated: (detail: ProjectDetail) => void;
};

function errorText(error: unknown): string {
  const detail = (error as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  return error instanceof Error
    ? error.message
    : "Could not nominate the technology";
}

function NominateForm({
  projectIdentifier,
  initialName = "",
  onClose,
  onNominated,
}: Omit<Props, "open">) {
  const [name, setName] = useState(initialName);
  const [summary, setSummary] = useState("");
  const [relevance, setRelevance] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !relevance.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const detail = await nominateTechnology(projectIdentifier, {
        name: name.trim(),
        summary: summary.trim(),
        relevance: relevance.trim(),
      });
      onNominated(detail);
    } catch (e) {
      setError(errorText(e));
      setSubmitting(false);
    }
  }

  return (
    <form className={styles.stack} onSubmit={submit} noValidate>
      <StatusBanner variant="error" message={error} />
      <p className={styles.note}>
        The technology goes to the curators&apos; Backlog for triage and is
        linked to this project right away. It does not appear on the radar until
        the curators place it.
      </p>
      <Input
        label="Name"
        value={name}
        maxLength={200}
        onChange={(e) => setName(e.target.value)}
        required
      />
      <label className={styles.fieldLabel}>
        Short description
        <textarea
          className="nd-input nd-input--md"
          rows={2}
          maxLength={1000}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
        />
      </label>
      <label className={styles.fieldLabel}>
        Why is it relevant to this project? (required)
        <textarea
          className="nd-input nd-input--md"
          rows={2}
          maxLength={500}
          value={relevance}
          onChange={(e) => setRelevance(e.target.value)}
        />
      </label>
      <div className="nd-dialog__actions">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={submitting || !name.trim() || !relevance.trim()}
        >
          {submitting ? "Nominating…" : "Nominate"}
        </Button>
      </div>
    </form>
  );
}

/** Dialog that nominates a technology missing from the radar. */
export function NominateTechnologyDialog({ open, ...rest }: Props) {
  return (
    <Modal open={open} onClose={rest.onClose} title="Nominate a technology">
      {open && <NominateForm {...rest} />}
    </Modal>
  );
}
