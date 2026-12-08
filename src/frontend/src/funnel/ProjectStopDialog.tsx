import { useState, type FormEvent } from "react";
import { Button } from "../shared/Button";
import { Modal } from "../shared/Modal";
import { Textarea } from "../shared/Textarea";
import { ErrorNote, useAction } from "./ProjectCommonSection";
import type { StopProjectBody } from "./projectTypes";
import styles from "./ProjectPage.module.css";

type Props = {
  open: boolean;
  onSubmit: (body: StopProjectBody) => Promise<unknown>;
  onClose: () => void;
};

/** Stop a project: a reason and one lesson learned are both required. */
export function ProjectStopDialog({ open, onSubmit, onClose }: Props) {
  const [reason, setReason] = useState("");
  const [lesson, setLesson] = useState("");
  const { busy, error, run } = useAction();
  const valid = reason.trim().length > 0 && lesson.trim().length > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const ok = await run(() =>
      onSubmit({ reason: reason.trim(), lesson_learned: lesson.trim() }),
    );
    if (ok) {
      setReason("");
      setLesson("");
      onClose();
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Stop project">
      <form className={styles.form} onSubmit={submit}>
        <p className={styles.note}>
          A stopped project stays visible and can be reopened later.
        </p>
        <Textarea
          label="Reason (required)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
        />
        <Textarea
          label="Lesson learned (required)"
          value={lesson}
          onChange={(e) => setLesson(e.target.value)}
          rows={3}
        />
        <ErrorNote message={error} />
        <div className="nd-dialog__actions">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={!valid || busy}>
            Stop project
          </Button>
        </div>
      </form>
    </Modal>
  );
}
