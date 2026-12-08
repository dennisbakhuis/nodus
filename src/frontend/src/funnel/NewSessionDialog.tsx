import { ChosenDate } from "./ChosenDate";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createSession, listUpForDecision } from "../api/decisions";
import { listMyTeams, listTeams, type Team } from "../api/teams";
import { Button } from "../shared/Button";
import { Modal } from "../shared/Modal";
import { ErrorNote, errorText } from "./ProjectCommonSection";
import type { AttemptView, SessionDetail } from "./decisionTypes";
import styles from "./Decisions.module.css";

type Props = {
  open: boolean;
  isAdmin: boolean;
  onCreated: (session: SessionDetail) => void;
  onClose: () => void;
};

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Start a decision session: title, date, team and the ordered open attempts to include. */
export function NewSessionDialog({ open, isAdmin, onCreated, onClose }: Props) {
  const [teams, setTeams] = useState<Team[]>([]);
  const [attempts, setAttempts] = useState<AttemptView[]>([]);
  const [title, setTitle] = useState("");
  const [heldOn, setHeldOn] = useState(today());
  const [teamId, setTeamId] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (isAdmin ? listTeams() : listMyTeams())
      .then((rows) => {
        if (cancelled) return;
        setTeams(rows);
        setTeamId((current) => current || rows[0]?.id || "");
      })
      .catch((e: unknown) => !cancelled && setError(errorText(e)));
    listUpForDecision("all")
      .then((res) => !cancelled && setAttempts(res.items))
      .catch((e: unknown) => !cancelled && setError(errorText(e)));
    return () => {
      cancelled = true;
    };
  }, [open, isAdmin]);

  const eligible = useMemo(
    () =>
      attempts.filter(
        (a) =>
          a.status === "open" &&
          a.session_id === null &&
          a.authorities.some((auth) => auth.team?.id === teamId),
      ),
    [attempts, teamId],
  );
  const byId = new Map(eligible.map((a) => [a.id, a]));
  const order = picked.filter((id) => byId.has(id));

  function toggle(id: string, checked: boolean) {
    setPicked((list) =>
      checked
        ? [...list.filter((x) => x !== id), id]
        : list.filter((x) => x !== id),
    );
  }

  function move(id: string, delta: number) {
    setPicked((list) => {
      const index = list.indexOf(id);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= list.length) return list;
      const next = list.filter((x) => x !== id);
      next.splice(target, 0, id);
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || !teamId) return;
    setBusy(true);
    setError(null);
    try {
      const session = await createSession({
        title: title.trim(),
        held_on: heldOn,
        team_id: teamId,
        attempt_ids: order,
      });
      onCreated(session);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="New decision session">
      <form className={styles.form} onSubmit={submit}>
        <label className={styles.label}>
          Title
          <input
            className="nd-input nd-input--md"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className={styles.label}>
          Date
          <input
            type="date"
            className="nd-input nd-input--md"
            value={heldOn}
            onChange={(e) => setHeldOn(e.target.value)}
          />
        </label>
        <ChosenDate value={heldOn} />
        <label className={styles.label}>
          Team
          <select
            className="nd-input nd-input--md"
            value={teamId}
            onChange={(e) => {
              setTeamId(e.target.value);
              setPicked([]);
            }}
          >
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset className={styles.picks}>
          <legend className={styles.label}>Open submissions to include</legend>
          {eligible.length === 0 && (
            <p className={styles.muted}>
              No open submissions wait on this team.
            </p>
          )}
          {eligible.map((a) => (
            <label key={a.id} className={styles.pickRow}>
              <input
                type="checkbox"
                checked={picked.includes(a.id)}
                onChange={(e) => toggle(a.id, e.target.checked)}
              />
              {a.project.identifier} {a.project.title}: {a.checkpoint_label}
            </label>
          ))}
        </fieldset>
        {order.length > 1 && (
          <ol aria-label="Agenda order" className={styles.list}>
            {order.map((id, i) => {
              const a = byId.get(id);
              if (!a) return null;
              return (
                <li key={id} className={styles.pickRow}>
                  <span>
                    {i + 1}. {a.project.identifier}
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    aria-label={`Move ${a.project.identifier} up`}
                    disabled={i === 0}
                    onClick={() => move(id, -1)}
                  >
                    Up
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    aria-label={`Move ${a.project.identifier} down`}
                    disabled={i === order.length - 1}
                    onClick={() => move(id, 1)}
                  >
                    Down
                  </Button>
                </li>
              );
            })}
          </ol>
        )}
        <ErrorNote message={error} />
        <div className="nd-dialog__actions">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !title.trim() || !teamId}>
            Create session
          </Button>
        </div>
      </form>
    </Modal>
  );
}
