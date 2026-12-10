import { useState, type FormEvent } from "react";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { Input } from "../shared/Input";
import { Select } from "../shared/Select";
import { Chip } from "./Chip";
import {
  ErrorNote,
  formatDate,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import { ProjectReasonDialog } from "./ProjectReasonDialog";
import { ProjectStatusChip } from "./ProjectStatusChip";
import { ProjectStopDialog } from "./ProjectStopDialog";
import { PersonSearch, searchMembers } from "./ProjectTeamSection";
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
import type { ProjectDetail } from "./projectTypes";
import type { ViewerMode } from "./viewerMode";
import styles from "./ProjectPage.module.css";

type DialogKind = "hold" | "resume" | "stop" | "reopen" | "archive" | "phase";

/**
 * Says whether the business owner can record checkpoint decisions themselves.
 *
 * Only shown when a checkpoint of the method is decided by that role.
 */
export function ownerDecisionHint(detail: ProjectDetail): string | undefined {
  const decision = detail.business_owner_decision;
  if (!detail.business_owner || !decision) return undefined;
  return decision.has_account
    ? "Decides checkpoints for this project"
    : "Has no Nodus account: a writer or admin records their decision";
}

function PersonFact({
  role,
  name,
  hint,
}: {
  role: string;
  name: string;
  hint?: string;
}) {
  return (
    <li className={styles.fact}>
      <span className={styles.factLabel}>{role}</span>
      <span className={styles.factValue}>{name}</span>
      {hint && <span className={styles.factHint}>{hint}</span>}
    </li>
  );
}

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
          className={`${styles.input} ${styles.titleInput}`}
          value={value}
          maxLength={200}
          onChange={(e) => setValue(e.target.value)}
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
    <div className={styles.titleLine}>
      <h1 className={styles.headerTitle}>{detail.title}</h1>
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
    </div>
  );
}

function DetailsForm({
  detail,
  apply,
  onDone,
}: SectionProps & { onDone: () => void }) {
  const [division, setDivision] = useState(detail.division ?? "");
  const [owner, setOwner] = useState(detail.business_owner?.name ?? "");
  const [maintainer, setMaintainer] = useState(detail.maintainer);
  const { busy, error, run } = useAction();

  async function save(event: FormEvent) {
    event.preventDefault();
    const body: Parameters<typeof patchProject>[1] = {
      division: division.trim() || null,
    };
    if (owner.trim() !== (detail.business_owner?.name ?? "")) {
      body.business_owner_name = owner.trim() || null;
      body.business_owner_person_id = null;
    }
    if (
      (maintainer?.user_id ?? null) !== (detail.maintainer?.user_id ?? null)
    ) {
      body.maintainer_user_id = maintainer?.user_id ?? null;
    }
    const ok = await run(() => apply(patchProject(detail.identifier, body)));
    if (ok) onDone();
  }

  return (
    <form
      className={styles.detailsForm}
      onSubmit={save}
      aria-label="Project details"
    >
      <Input
        label="Division"
        value={division}
        maxLength={200}
        onChange={(e) => setDivision(e.target.value)}
      />
      <Input
        label="Business owner"
        value={owner}
        maxLength={200}
        onChange={(e) => setOwner(e.target.value)}
      />
      <div className={styles.field}>
        <span className={styles.personRole}>Maintainer</span>
        {maintainer ? (
          <span className={styles.row}>
            <span>{maintainer.name}</span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setMaintainer(null)}
            >
              Remove maintainer
            </Button>
          </span>
        ) : (
          <PersonSearch
            label="Find a maintainer"
            search={searchMembers}
            onPick={(choice) =>
              choice.userId &&
              setMaintainer({ user_id: choice.userId, name: choice.label })
            }
          />
        )}
      </div>
      <div className={styles.row}>
        <Button type="submit" size="sm" disabled={busy}>
          Save details
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <ErrorNote message={error} />
    </form>
  );
}

/** Document head: identifier, title, one line of facts and the actions menu. */
export function ProjectHeaderSection({
  detail,
  apply,
  viewer,
}: SectionProps & { viewer?: ViewerMode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [editingDetails, setEditingDetails] = useState(false);
  const [phaseKey, setPhaseKey] = useState("");
  const { busy, error, run } = useAction();
  const p = detail.permissions;
  const id = detail.identifier;
  const archived = Boolean(detail.archived_at);
  const canEdit = p.can_edit && !archived;
  const ended = detail.status === "completed" || detail.status === "stopped";
  const canConfirm =
    canEdit && !ended && (viewer === undefined || viewer === "editor");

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
  const total = detail.phases.length;
  const missingDetails = !detail.division || !detail.business_owner;

  return (
    <section className={styles.headerCard} aria-label="Project header">
      <div className={styles.headerTop}>
        <div className={styles.titleBlock}>
          <span className={styles.headerIdentifier}>{detail.identifier}</span>
          <ProjectTitle detail={detail} apply={apply} />
        </div>
        <div className={styles.row}>
          {canConfirm && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void run(() => apply(markProjectReviewed(id)))}
            >
              Confirm it is up to date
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
                Actions
                <Icon name="chevron-down" />
              </Button>
              {menuOpen && (
                <div role="menu" className={`nd-menu ${styles.menuList}`}>
                  {visible.map((item) => (
                    <button
                      key={item.label}
                      role="menuitem"
                      type="button"
                      className="nd-menu__item"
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

      <div className={styles.facts}>
        <div className={styles.fact}>
          <span className={styles.factLabel}>Status</span>
          <span className={styles.factValue}>
            <ProjectStatusChip status={detail.status} />
            {archived && <Chip tone="neutral">Archived</Chip>}
          </span>
        </div>
        <div className={styles.fact}>
          <span className={styles.factLabel}>
            Phase {detail.phase_index + 1} of {total}
          </span>
          <span className={styles.factValue}>{detail.phase_label}</span>
        </div>
        <ul className={styles.people} aria-label="People">
          {owner && <PersonFact role="Project lead" name={owner.name} />}
          {detail.business_owner && (
            <PersonFact
              role="Business owner"
              name={detail.business_owner.name}
              hint={ownerDecisionHint(detail)}
            />
          )}
          {detail.maintainer && (
            <PersonFact role="Maintainer" name={detail.maintainer.name} />
          )}
        </ul>
        {detail.division && (
          <div className={styles.fact}>
            <span className={styles.factLabel}>Division</span>
            <span className={styles.factValue}>{detail.division}</span>
          </div>
        )}
        <div className={styles.fact}>
          <span className={styles.factLabel}>Last checked</span>
          <span className={styles.factValue}>
            {detail.last_reviewed_at
              ? formatDate(detail.last_reviewed_at)
              : "Not yet"}
            {detail.is_stale && (
              <Chip tone="warning">Not checked recently</Chip>
            )}
          </span>
        </div>
        {canEdit && !editingDetails && (
          <div className={styles.factsAction}>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setEditingDetails(true)}
            >
              {missingDetails ? "Add details" : "Edit details"}
            </Button>
          </div>
        )}
      </div>

      <div className={styles.headerChips}>
        {detail.track_label && (
          <Chip tone="info">Track: {detail.track_label}</Chip>
        )}
        {detail.path_labels.map((path) => (
          <Chip key={`${path.group_key}:${path.path_key}`} tone="neutral">
            {path.group_label}: {path.path_label}
          </Chip>
        ))}
        {detail.end_state_label && (
          <Chip tone={detail.status === "stopped" ? "danger" : "success"}>
            {detail.end_state_label}
          </Chip>
        )}
      </div>
      {editingDetails && (
        <DetailsForm
          detail={detail}
          apply={apply}
          onDone={() => setEditingDetails(false)}
        />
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
        description="Archived projects become read-only and leave the project views."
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
