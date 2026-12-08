import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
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
import { ProjectAddReveal } from "./ProjectAddReveal";
import styles from "./ProjectPage.module.css";
import lower from "./ProjectLower.module.css";

export type Choice = {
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

export function PersonSearch({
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

export const searchMembers = async (q: string): Promise<Choice[]> =>
  (await searchTeamMemberOptions(q)).map((m) => ({
    key: m.user_id,
    label: m.display_name,
    hint: m.department,
    userId: m.user_id,
  }));

const ROLE_FALLBACK_HELP = "A role defined by the process.";

function PersonChip({
  name,
  badge,
  children,
}: {
  name: string;
  badge?: string | null;
  children?: ReactNode;
}) {
  return (
    <li className={lower.person}>
      <span className={lower.personName}>{name}</span>
      {badge && (
        <span className="nd-tag" title="RACI letter in the current phase">
          {badge}
        </span>
      )}
      {children}
    </li>
  );
}

function RemoveButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`${lower.personAction} ${lower.personRemove}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name="close" size={12} />
    </button>
  );
}

/** One Team card: owner, editors and the roles of the process, each with a help line. */
export function ProjectTeamSection({ detail, apply }: SectionProps) {
  const id = detail.identifier;
  const p = detail.permissions;
  const canEdit = p.can_edit && !detail.archived_at;
  const [roleKey, setRoleKey] = useState("");
  const { busy, error, run } = useAction();
  const chosenRole = roleKey || detail.roles_available[0]?.key || "";
  const owner = detail.grants.owner;

  const roleKeys = [
    ...detail.roles_available.map((r) => r.key),
    ...detail.roles
      .map((r) => r.role_key)
      .filter((k) => !detail.roles_available.some((a) => a.key === k)),
  ];
  const roleGroups = roleKeys
    .map((key) => {
      const assigned = detail.roles.filter((r) => r.role_key === key);
      const available = detail.roles_available.find((a) => a.key === key);
      return {
        key,
        label: available?.label ?? assigned[0]?.role_label ?? key,
        help: available?.description || ROLE_FALLBACK_HELP,
        assigned,
      };
    })
    .filter((g) => g.assigned.length > 0 || canEdit);

  return (
    <SectionCard id="project-team" title="Team">
      <div className={lower.group}>
        <h3 className={lower.subhead}>Owner</h3>
        <p className={lower.help}>
          Leads the project and is accountable for it. Can transfer ownership.
        </p>
        <ul className={lower.people} aria-label="Owner">
          {owner ? (
            <PersonChip name={owner.name} />
          ) : (
            <li className={lower.help}>No owner</li>
          )}
        </ul>
        {p.can_transfer_owner && !detail.archived_at && (
          <ProjectAddReveal label="Transfer ownership">
            {(close) => (
              <PersonSearch
                label="Transfer ownership to"
                search={searchMembers}
                onPick={(c) =>
                  c.userId &&
                  void run(() =>
                    apply(transferProjectOwner(id, c.userId!)),
                  ).then((ok) => ok && close())
                }
              />
            )}
          </ProjectAddReveal>
        )}
      </div>

      <div className={lower.group}>
        <h3 className={lower.subhead}>Editors</h3>
        <p className={lower.help}>
          Can change the project, its steps, actions and links.
        </p>
        {detail.grants.editors.length === 0 ? (
          <p className={lower.help}>No editors yet.</p>
        ) : (
          <ul className={lower.people} aria-label="Editors">
            {detail.grants.editors.map((e) => (
              <PersonChip key={e.user_id} name={e.name}>
                {p.can_transfer_owner && (
                  <button
                    type="button"
                    className={lower.personAction}
                    disabled={busy}
                    onClick={() =>
                      void run(() => apply(transferProjectOwner(id, e.user_id)))
                    }
                  >
                    Make owner
                  </button>
                )}
                {p.can_manage_editors && (
                  <RemoveButton
                    label={`Remove editor ${e.name}`}
                    disabled={busy}
                    onClick={() =>
                      void run(() => apply(removeProjectEditor(id, e.user_id)))
                    }
                  />
                )}
              </PersonChip>
            ))}
          </ul>
        )}
        {p.can_manage_editors && !detail.archived_at && (
          <ProjectAddReveal label="Add editor">
            {(close) => (
              <PersonSearch
                label="Add an editor"
                search={searchMembers}
                onPick={(c) =>
                  c.userId &&
                  void run(() => apply(addProjectEditor(id, c.userId!))).then(
                    (ok) => ok && close(),
                  )
                }
              />
            )}
          </ProjectAddReveal>
        )}
      </div>

      {roleGroups.length > 0 && (
        <div className={lower.group}>
          <h3 className={lower.subhead}>Roles in the process</h3>
          <p className={lower.help}>
            The process defines these roles. The letter on a name is the RACI
            letter in the current phase.
          </p>
          {roleGroups.map((g) => (
            <div key={g.key} className={lower.group}>
              <h4 className={lower.subhead}>{g.label}</h4>
              <p className={lower.help}>{g.help}</p>
              {g.assigned.length === 0 ? (
                <p className={lower.help}>No one assigned yet.</p>
              ) : (
                <ul className={lower.people} aria-label={`${g.label} people`}>
                  {g.assigned.map((r) => (
                    <PersonChip key={r.id} name={r.name} badge={r.raci}>
                      {canEdit && (
                        <RemoveButton
                          label={`Remove ${r.name} from ${r.role_label}`}
                          disabled={busy}
                          onClick={() =>
                            void run(() => apply(removeProjectRole(id, r.id)))
                          }
                        />
                      )}
                    </PersonChip>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {canEdit && detail.roles_available.length > 0 && (
            <ProjectAddReveal label="Add a person to a role">
              {(close) => (
                <>
                  <select
                    aria-label="Role"
                    className="nd-input nd-input--md"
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
                      ).then((ok) => ok && close())
                    }
                    freeText={(name) =>
                      void run(() =>
                        apply(
                          addProjectRole(id, { role_key: chosenRole, name }),
                        ),
                      ).then((ok) => ok && close())
                    }
                  />
                </>
              )}
            </ProjectAddReveal>
          )}
        </div>
      )}
      <ErrorNote message={error} />
    </SectionCard>
  );
}
