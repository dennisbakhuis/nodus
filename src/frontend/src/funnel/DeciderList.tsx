import { formatDate } from "./ProjectCommonSection";
import type { AuthorityState } from "./decisionTypes";
import styles from "./ProjectPage.module.css";

type Props = { authorities: AuthorityState[]; showStatus?: boolean };

function statusText(authority: AuthorityState): string | null {
  if (authority.status === "pending") return null;
  const who = authority.admin_override
    ? `${authority.decided_by_name ?? "An administrator"} (administrative record)`
    : (authority.decided_by_name ?? "recorded");
  const on = authority.decided_at
    ? ` on ${formatDate(authority.decided_at)}`
    : "";
  return `${authority.outcome_label ?? "Recorded"} by ${who}${on}`;
}

function Holders({ authority }: { authority: AuthorityState }) {
  if (authority.kind === "team") {
    if (!authority.bound || !authority.team) {
      return (
        <span className={styles.note}>
          No team is bound to this authority yet; ask an administrator.
        </span>
      );
    }
    const count = authority.members.length;
    return (
      <details>
        <summary>
          Team {authority.team.name} ({count}{" "}
          {count === 1 ? "member" : "members"})
        </summary>
        <ul
          className={styles.list}
          aria-label={`Members of ${authority.team.name}`}
        >
          {authority.members.map((m) => (
            <li key={m.user_id} className={styles.note}>
              {m.name}
              {m.department ? `, ${m.department}` : ""}
            </li>
          ))}
        </ul>
      </details>
    );
  }
  if (authority.role_holders.length === 0) {
    return (
      <span className={styles.note}>
        Nobody holds this role on the project yet.
      </span>
    );
  }
  return (
    <span>
      {authority.role_holders
        .map((h) => (h.has_account ? h.name : `${h.name} (no account)`))
        .join(", ")}
    </span>
  );
}

/** Who decides at a checkpoint: the bound team and its members, or the role holders. */
export function DeciderList({ authorities, showStatus = false }: Props) {
  if (authorities.length === 0) return null;
  return (
    <ul className={styles.list} aria-label="Deciders">
      {authorities.map((authority) => {
        const status = showStatus ? statusText(authority) : null;
        return (
          <li key={authority.key} className={styles.note}>
            <strong>Decided by {authority.label}</strong>{" "}
            <Holders authority={authority} />
            {authority.note && authority.bound && <div>{authority.note}</div>}
            {status && <div>{status}</div>}
          </li>
        );
      })}
    </ul>
  );
}
