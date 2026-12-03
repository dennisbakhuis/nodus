import { useEffect, useState } from "react";
import { Button } from "../shared/Button";
import {
  ErrorNote,
  SectionCard,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import { searchTeamMemberOptions } from "../api/teams";
import {
  addProjectEditor,
  addProjectRole,
  removeProjectEditor,
  removeProjectRole,
  searchPersonOptions,
  transferProjectOwner,
} from "../api/funnel";
import styles from "./ProjectPage.module.css";

type Choice = {
  key: string;
  label: string;
  hint: string | null;
  personId?: string | null;
  userId?: string | null;
};

type SearchProps = {
  label: string;
  search: (query: string) => Promise<Choice[]>;
  onPick: (choice: Choice) => void;
  freeText?: (name: string) => void;
  freeTextLabel?: string;
};

function PersonSearch({
  label,
  search,
  onPick,
  freeText,
  freeTextLabel = "Use as free text",
}: SearchProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Choice[]>([]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    search(q)
      .then((r) => {
        if (!cancelled) setResults(r);
      })
      .catch(() => {
        if (!cancelled) setResults([]);
      });
    return () => {
      cancelled = true;
    };
  }, [query, search]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 4,
        minWidth: 220,
      }}
    >
      <input
        className={styles.input}
        aria-label={label}
        placeholder={label}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {results.length > 0 && (
        <ul className={styles.searchResults} aria-label={`${label} results`}>
          {results.map((r) => (
            <li key={r.key}>
              <button
                type="button"
                onClick={() => {
                  onPick(r);
                  setQuery("");
                  setResults([]);
                }}
              >
                {r.label}
                {r.hint && <span className={styles.note}> {r.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {freeText && query.trim().length > 0 && (
        <Button
          type="button"
          size="xs"
          variant="secondary"
          onClick={() => {
            freeText(query.trim());
            setQuery("");
            setResults([]);
          }}
        >
          {freeTextLabel}
        </Button>
      )}
    </div>
  );
}

const searchPeople = async (q: string): Promise<Choice[]> =>
  (await searchPersonOptions(q)).map((p) => ({
    key: p.person_id,
    label: p.name,
    hint: p.department,
    personId: p.person_id,
    userId: p.user_id,
  }));

const searchMembers = async (q: string): Promise<Choice[]> =>
  (await searchTeamMemberOptions(q)).map((m) => ({
    key: m.user_id,
    label: m.display_name,
    hint: m.department,
    userId: m.user_id,
  }));

/** Role assignments, RACI letters, owner and editors. */
export function ProjectTeamSection({ detail, apply }: SectionProps) {
  const id = detail.identifier;
  const p = detail.permissions;
  const canEdit = p.can_edit && !detail.archived_at;
  const [roleKey, setRoleKey] = useState("");
  const { busy, error, run } = useAction();
  const chosenRole = roleKey || detail.roles_available[0]?.key || "";
  const owner = detail.grants.owner;

  return (
    <SectionCard id="project-team" title="Team">
      <h3 style={{ margin: 0, fontSize: "var(--font-size-body)" }}>Roles</h3>
      {detail.roles.length === 0 ? (
        <p className={styles.note}>No roles assigned yet.</p>
      ) : (
        <ul className={styles.list} aria-label="Role assignments">
          {detail.roles.map((r) => (
            <li key={r.id} className={styles.item}>
              <div className={styles.grow}>
                <strong>{r.role_label}</strong>: {r.name}{" "}
                {r.raci && (
                  <span
                    className={styles.chip}
                    title="RACI letter in the current phase"
                  >
                    {r.raci}
                  </span>
                )}
              </div>
              {canEdit && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Remove ${r.name} from ${r.role_label}`}
                  onClick={() =>
                    void run(() => apply(removeProjectRole(id, r.id)))
                  }
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && detail.roles_available.length > 0 && (
        <div className={styles.row}>
          <select
            aria-label="Role"
            className={styles.input}
            style={{ width: 200 }}
            value={chosenRole}
            onChange={(e) => setRoleKey(e.target.value)}
          >
            {detail.roles_available.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>
          <PersonSearch
            label="Assign a person"
            search={searchPeople}
            freeTextLabel="Assign as free text"
            onPick={(c) =>
              void run(() =>
                apply(
                  addProjectRole(id, {
                    role_key: chosenRole,
                    person_id: c.personId ?? null,
                    user_id: c.userId ?? null,
                    name: c.label,
                  }),
                ),
              )
            }
            freeText={(name) =>
              void run(() =>
                apply(addProjectRole(id, { role_key: chosenRole, name })),
              )
            }
          />
        </div>
      )}

      <h3 style={{ margin: 0, fontSize: "var(--font-size-body)" }}>
        Owner and editors
      </h3>
      <p style={{ margin: 0 }}>
        Owner: <strong>{owner?.name ?? "No owner"}</strong>
      </p>
      {detail.grants.editors.length > 0 && (
        <ul className={styles.list} aria-label="Editors">
          {detail.grants.editors.map((e) => (
            <li key={e.user_id} className={styles.item}>
              <div className={styles.grow}>{e.name}</div>
              {p.can_transfer_owner && (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(() => apply(transferProjectOwner(id, e.user_id)))
                  }
                >
                  Make owner
                </Button>
              )}
              {p.can_manage_editors && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Remove editor ${e.name}`}
                  onClick={() =>
                    void run(() => apply(removeProjectEditor(id, e.user_id)))
                  }
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.row}>
        {p.can_manage_editors && !detail.archived_at && (
          <PersonSearch
            label="Add an editor"
            search={searchMembers}
            onPick={(c) =>
              c.userId && void run(() => apply(addProjectEditor(id, c.userId!)))
            }
          />
        )}
        {p.can_transfer_owner && !detail.archived_at && (
          <PersonSearch
            label="Transfer ownership to"
            search={searchMembers}
            onPick={(c) =>
              c.userId &&
              void run(() => apply(transferProjectOwner(id, c.userId!)))
            }
          />
        )}
      </div>
      <ErrorNote message={error} />
    </SectionCard>
  );
}
