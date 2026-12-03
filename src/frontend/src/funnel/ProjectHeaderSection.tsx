import { useState, type FormEvent } from "react";
import { Button } from "../shared/Button";
import { Select } from "../shared/Select";
import {
  ErrorNote,
  formatDate,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import { ProjectReasonDialog } from "./ProjectReasonDialog";
import { ProjectStatusChip } from "./ProjectStatusChip";
import { ProjectStopDialog } from "./ProjectStopDialog";
import {
  archiveProject,
  correctProjectPhase,
  holdProject,
  markProjectReviewed,
  patchProject,
  reopenProject,
  resumeProject,
  stopProject,
  unarchiveProject,
} from "../api/funnel";
import styles from "./ProjectPage.module.css";

type DialogKind = "hold" | "resume" | "stop" | "reopen" | "archive" | "phase";

function ProjectTitle({ detail, apply }: SectionProps) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(detail.title);
  const { busy, error, run } = useAction();
  const canEdit = detail.permissions.can_edit && !detail.archived_at;

  async function save(event: FormEvent) {
    event.preventDefault();
    const title = value.trim();
    if (!title) return;
    const ok = await run(() =>
      apply(patchProject(detail.identifier, { title })),
    );
    if (ok) setEditing(false);
  }

  if (editing) {
    return (
      <form className={styles.row} onSubmit={save}>
        <input
          aria-label="Title"
          className={styles.input}
          value={value}
          maxLength={200}
          onChange={(e) => setValue(e.target.value)}
          style={{ width: 420 }}
        />
        <Button type="submit" size="sm" disabled={busy || !value.trim()}>
          Save title
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => setEditing(false)}
        >
          Cancel
        </Button>
        <ErrorNote message={error} />
      </form>
    );
  }
  return (
    <>
      <h1 className={styles.title}>{detail.title}</h1>
      {canEdit && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            setValue(detail.title);
            setEditing(true);
          }}
        >
          Edit title
        </Button>
      )}
    </>
  );
}

/** Identifier, title, status, ownership, review state and the actions menu. */
export function ProjectHeaderSection({ detail, apply }: SectionProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [phaseKey, setPhaseKey] = useState("");
  const { busy, error, run } = useAction();
  const p = detail.permissions;
  const id = detail.identifier;
  const archived = Boolean(detail.archived_at);

  const items: { label: string; show: boolean; onClick: () => void }[] = [
    {
      label: "Put on hold",
      show: p.can_hold,
      onClick: () => setDialog("hold"),
    },
    { label: "Resume", show: p.can_resume, onClick: () => setDialog("resume") },
    {
      label: "Stop project",
      show: p.can_stop,
      onClick: () => setDialog("stop"),
    },
    { label: "Reopen", show: p.can_reopen, onClick: () => setDialog("reopen") },
    {
      label: "Archive",
      show: p.can_archive && !archived,
      onClick: () => setDialog("archive"),
    },
    {
      label: "Unarchive",
      show: p.can_unarchive && archived,
      onClick: () => void run(() => apply(unarchiveProject(id))),
    },
    {
      label: "Admin: correct phase",
      show: p.can_correct_phase,
      onClick: () => {
        setPhaseKey("");
        setDialog("phase");
      },
    },
  ];
  const visible = items.filter((i) => i.show);
  const close = () => setDialog(null);
  const owner = detail.grants.owner ?? detail.owner;

  return (
    <section className={styles.card} aria-label="Project header">
      <div className={styles.cardHeader}>
        <div className={styles.titleRow}>
          <span className={styles.identifier}>{detail.identifier}</span>
          <ProjectTitle detail={detail} apply={apply} />
          <ProjectStatusChip status={detail.status} />
          {archived && <span className={styles.chip}>Archived</span>}
        </div>
        <div className={styles.row}>
          {p.can_edit && !archived && (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void run(() => apply(markProjectReviewed(id)))}
            >
              Mark as reviewed
            </Button>
          )}
          {visible.length > 0 && (
            <div className={styles.menu}>
              <Button
                size="sm"
                variant="secondary"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((o) => !o)}
              >
                Actions ▾
              </Button>
              {menuOpen && (
                <div role="menu" className={styles.menuList}>
                  {visible.map((item) => (
                    <button
                      key={item.label}
                      role="menuitem"
                      type="button"
                      className={styles.menuItem}
                      onClick={() => {
                        setMenuOpen(false);
                        item.onClick();
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className={styles.chips}>
        {detail.track_label && (
          <span className={styles.chip}>Track: {detail.track_label}</span>
        )}
        {detail.path_labels.map((path) => (
          <span
            key={`${path.group_key}:${path.path_key}`}
            className={styles.chip}
          >
            {path.group_label}: {path.path_label}
          </span>
        ))}
        {detail.status_reason && detail.status === "on_hold" && (
          <span className={styles.note}>On hold: {detail.status_reason}</span>
        )}
        {detail.end_state_label && (
          <span className={styles.chip}>{detail.end_state_label}</span>
        )}
      </div>

      <dl className={styles.meta}>
        <div>
          <dt>Division</dt>
          <dd>{detail.division ?? "Not set"}</dd>
        </div>
        <div>
          <dt>Business owner</dt>
          <dd>{detail.business_owner?.name ?? "Not set"}</dd>
        </div>
        <div>
          <dt>Owner</dt>
          <dd>{owner?.name ?? "No owner"}</dd>
        </div>
        <div>
          <dt>Maintainer</dt>
          <dd>{detail.maintainer?.name ?? "Not set"}</dd>
        </div>
        <div>
          <dt>Last reviewed</dt>
          <dd>
            {detail.last_reviewed_at
              ? formatDate(detail.last_reviewed_at)
              : "Never"}
            {detail.is_stale && (
              <span className={styles.note}> Needs review</span>
            )}
          </dd>
        </div>
      </dl>
      {detail.status === "stopped" && detail.stop_reason && (
        <p className={styles.note}>
          Stopped: {detail.stop_reason}
          {detail.lesson_learned && ` Lesson learned: ${detail.lesson_learned}`}
        </p>
      )}
      <ErrorNote message={error} />

      <ProjectReasonDialog
        open={dialog === "hold"}
        title="Put on hold"
        label="Reason"
        confirmLabel="Put on hold"
        onSubmit={(reason) => apply(holdProject(id, reason))}
        onClose={close}
      />
      <ProjectReasonDialog
        open={dialog === "resume"}
        title="Resume project"
        label="Note"
        required={false}
        confirmLabel="Resume"
        onSubmit={(note) => apply(resumeProject(id, note || undefined))}
        onClose={close}
      />
      <ProjectReasonDialog
        open={dialog === "reopen"}
        title="Reopen project"
        label="Reason"
        confirmLabel="Reopen"
        onSubmit={(reason) => apply(reopenProject(id, reason))}
        onClose={close}
      />
      <ProjectReasonDialog
        open={dialog === "archive"}
        title="Archive project"
        label="Reason"
        required={false}
        description="Archived projects become read-only and leave the funnel views."
        confirmLabel="Archive"
        onSubmit={(reason) => apply(archiveProject(id, reason || undefined))}
        onClose={close}
      />
      <ProjectReasonDialog
        open={dialog === "phase"}
        title="Correct phase"
        label="Reason"
        confirmLabel="Correct phase"
        description="An administrative correction. It is logged in the activity."
        extra={
          <Select
            label="Phase"
            value={phaseKey}
            onChange={(e) => setPhaseKey(e.target.value)}
            options={[
              { value: "", label: "Choose a phase" },
              ...detail.phases.map((ph) => ({
                value: ph.key,
                label: ph.label,
              })),
            ]}
          />
        }
        extraValid={phaseKey !== ""}
        onSubmit={(reason) =>
          apply(correctProjectPhase(id, { phase_key: phaseKey, reason }))
        }
        onClose={close}
      />
      <ProjectStopDialog
        open={dialog === "stop"}
        onSubmit={(body) => apply(stopProject(id, body))}
        onClose={close}
      />
    </section>
  );
}
