import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { pairProject } from "../api/funnel";
import { Button } from "../shared/Button";
import { Input } from "../shared/Input";
import { Modal } from "../shared/Modal";
import { Select } from "../shared/Select";
import { ErrorNote, useAction } from "./ProjectCommonSection";
import { projectPath } from "./paths";
import type { ProjectDetail } from "./projectTypes";
import styles from "./ProjectPage.module.css";

type Props = { open: boolean; detail: ProjectDetail; onClose: () => void };

/** Dialog that creates the second project of a pair on another track. */
export function PairDialog({ open, detail, onClose }: Props) {
  const navigate = useNavigate();
  const options = detail.pair_options ?? [];
  const [trackKey, setTrackKey] = useState(options[0]?.key ?? "");
  const [editedTitle, setEditedTitle] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const chosen = options.find((o) => o.key === trackKey) ?? options[0];
  const title = editedTitle ?? `${detail.title} (${chosen?.label ?? ""})`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!chosen || !title.trim()) return;
    const result = { identifier: "" };
    const ok = await run(async () => {
      const created = await pairProject(detail.identifier, {
        track_key: chosen.key,
        title: title.trim(),
      });
      result.identifier = created.identifier;
    });
    if (ok) {
      onClose();
      navigate(projectPath(result.identifier));
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Add the second track">
      <form className={styles.form} onSubmit={submit}>
        <p className={styles.note}>
          This creates a second project on the other track and links it to this
          one as a pair. Both projects are decided together.
        </p>
        {options.length > 1 && (
          <Select
            label="Track"
            value={chosen?.key ?? ""}
            onChange={(e) => {
              setTrackKey(e.target.value);
              setEditedTitle(null);
            }}
            options={options.map((o) => ({ value: o.key, label: o.label }))}
          />
        )}
        {options.length === 1 && chosen && (
          <p className={styles.note}>Track: {chosen.label}</p>
        )}
        <Input
          label="Title of the new project"
          value={title}
          maxLength={200}
          onChange={(e) => setEditedTitle(e.target.value)}
        />
        <ErrorNote message={error} />
        <div className="nd-dialog__actions">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !title.trim() || !chosen}>
            Create the pair
          </Button>
        </div>
      </form>
    </Modal>
  );
}
