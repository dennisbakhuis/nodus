import { useEffect, useId, useState, type ReactNode } from "react";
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
  replaceProjectRole,
  searchPersonOptions,
  transferProjectOwner,
} from "../api/funnel";
import { InfoButton, InfoPanel, useInfo } from "./InfoToggle";
import type { ProjectRole, RoleAvailable } from "./projectTypes";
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
const LEAD_HELP =
  "Runs the project day to day and manages who can edit it. Can hand the project over.";
const EDITORS_HELP = "Can change the project, its steps, actions and links.";
const ROLES_HELP =
  "The process defines these roles. The letter beside a role is its RACI letter in the current phase.";
const RACI_WORDS = {
  R: "Responsible",
  A: "Accountable",
  C: "Consulted",
  I: "Informed",
} as const;

export type TeamViewer = "editor" | "decider" | "reader";

type TeamProps = SectionProps & { viewer?: TeamViewer };

type Role = Pick<ProjectRole, "id" | "name" | "role_label">;

function InPlace({
  label,
  children,
}: {
  label: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className={lower.addRow}>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? "Cancel" : label}
      </Button>
      {open && (
        <div id={panelId} className={lower.reveal}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function Labelled({
  label,
  help,
  level = 4,
  children,
}: {
  label: string;
  help: string;
  level?: 3 | 4;
  children?: ReactNode;
}) {
  const info = useInfo();
  const Heading = level === 3 ? "h3" : "h4";
  return (
    <>
      <div className={lower.roleRow}>
        <Heading className={lower.subhead}>{label}</Heading>
        <InfoButton info={info} label={label} />
        {children}
      </div>
      <InfoPanel info={info} text={help} />
    </>
  );
}

function PersonChip({
  name,
  children,
}: {
  name: string;
  children?: ReactNode;
}) {
  return (
    <li className={lower.person}>
      <span className={lower.personName}>{name}</span>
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

function filledByText(available: RoleAvailable | undefined): string | null {
  const entries = available?.filled_by ?? [];
  if (entries.length === 0) return null;
  if (entries.length === 1) return entries[0]?.label ?? null;
  return entries.map((e) => `${e.track_label}: ${e.label}`).join("; ");
}

function AssignedChip({
  assignment,
  roleKey,
  editable,
  busy,
  run,
  onRemove,
  onReplace,
}: {
  assignment: Role;
  roleKey: string;
  editable: boolean;
  busy: boolean;
  run: (task: () => Promise<unknown>) => Promise<boolean>;
  onRemove: () => Promise<unknown>;
  onReplace: (
    body: Parameters<typeof replaceProjectRole>[2],
  ) => Promise<unknown>;
}) {
  const [replacing, setReplacing] = useState(false);
  return (
    <PersonChip name={assignment.name}>
      {editable && (
        <>
          <button
            type="button"
            className={lower.personAction}
            aria-label={`Replace ${assignment.name} in ${assignment.role_label}`}
            aria-expanded={replacing}
            disabled={busy}
            onClick={() => setReplacing((v) => !v)}
          >
            {replacing ? "Cancel" : "Replace"}
          </button>
          <RemoveButton
            label={`Remove ${assignment.name} from ${assignment.role_label}`}
            disabled={busy}
            onClick={() => void run(onRemove)}
          />
        </>
      )}
      {replacing && (
        <div className={lower.reveal}>
          <PersonSearch
            label={`Replace ${assignment.name} with`}
            search={searchPeople}
            freeTextLabel="Replace with free text"
            onPick={(c) =>
              void run(() =>
                onReplace({
                  role_key: roleKey,
                  person_id: c.personId ?? null,
                  user_id: c.userId ?? null,
                  name: c.label,
                }),
              ).then((ok) => ok && setReplacing(false))
            }
            freeText={(name) =>
              void run(() => onReplace({ role_key: roleKey, name })).then(
                (ok) => ok && setReplacing(false),
              )
            }
          />
        </div>
      )}
    </PersonChip>
  );
}

function RoleRow({
  group,
  editable,
  id,
  apply,
}: {
  group: {
    key: string;
    label: string;
    help: string;
    available: RoleAvailable | undefined;
    assigned: ProjectRole[];
  };
  editable: boolean;
  id: string;
  apply: SectionProps["apply"];
}) {
  const { busy, error, run } = useAction();
  const raci = group.available?.raci ?? null;
  const filledBy = filledByText(group.available);
  return (
    <div role="group" aria-label={group.label} className={lower.role}>
      <Labelled label={group.label} help={group.help}>
        {raci && (
          <span
            className="nd-tag"
            title={`${RACI_WORDS[raci]} in the current phase`}
          >
            {raci}
          </span>
        )}
        {filledBy && <span className={lower.help}>{filledBy}</span>}
      </Labelled>
      {group.assigned.length > 0 && (
        <ul className={lower.people} aria-label={`${group.label} people`}>
          {group.assigned.map((r) => (
            <AssignedChip
              key={r.id}
              assignment={r}
              roleKey={group.key}
              editable={editable}
              busy={busy}
              run={run}
              onRemove={() => apply(removeProjectRole(id, r.id))}
              onReplace={(body) => apply(replaceProjectRole(id, r.id, body))}
            />
          ))}
        </ul>
      )}
      {editable && (
        <InPlace label="+ Assign">
          {(close) => (
            <PersonSearch
              label={`Assign to ${group.label}`}
              search={searchPeople}
              freeTextLabel="Assign as free text"
              onPick={(c) =>
                void run(() =>
                  apply(
                    addProjectRole(id, {
                      role_key: group.key,
                      person_id: c.personId ?? null,
                      user_id: c.userId ?? null,
                      name: c.label,
                    }),
                  ),
                ).then((ok) => ok && close())
              }
              freeText={(name) =>
                void run(() =>
                  apply(addProjectRole(id, { role_key: group.key, name })),
                ).then((ok) => ok && close())
              }
            />
          )}
        </InPlace>
      )}
      <ErrorNote message={error} />
    </div>
  );
}

/**
 * One Team card: access (project lead and editors) and the roles of the
 * process, with explanations behind "i" buttons.
 *
 * Parameters
 * ----------
 * viewer
 *     "decider" and "reader" see no add, replace, remove or hand-over
 *     actions. Defaults to "editor" when the permissions allow editing.
 */
export function ProjectTeamSection({ detail, apply, viewer }: TeamProps) {
  const id = detail.identifier;
  const p = detail.permissions;
  const { busy, error, run } = useAction();
  const mode: TeamViewer = viewer ?? (p.can_edit ? "editor" : "reader");
  const acting = mode === "editor" && !detail.archived_at;
  const canEdit = acting && p.can_edit;
  const canHandOver = acting && p.can_transfer_owner;
  const canManageEditors = acting && p.can_manage_editors;
  const lead = detail.grants.owner;
  const editors = detail.grants.editors;

  const roleKeys = [
    ...detail.roles_available.map((r) => r.key),
    ...detail.roles
      .map((r) => r.role_key)
      .filter((k) => !detail.roles_available.some((a) => a.key === k)),
  ];
  const roleGroups = roleKeys.map((key) => {
    const assigned = detail.roles.filter((r) => r.role_key === key);
    const available = detail.roles_available.find((a) => a.key === key);
    return {
      key,
      label: available?.label ?? assigned[0]?.role_label ?? key,
      help: available?.description || ROLE_FALLBACK_HELP,
      available,
      assigned,
    };
  });
  const showEditors = editors.length > 0 || canManageEditors;

  return (
    <SectionCard id="project-team" title="Team">
      <div className={lower.group}>
        <h3 className={lower.subhead}>Access</h3>
        <Labelled label="Project lead" help={LEAD_HELP} />
        <ul className={lower.people} aria-label="Project lead">
          {lead ? (
            <PersonChip name={lead.name} />
          ) : (
            <li className={lower.help}>No project lead</li>
          )}
        </ul>
        {canHandOver && (
          <InPlace label="Hand over">
            {(close) => (
              <PersonSearch
                label="Hand over to"
                search={searchMembers}
                onPick={(c) =>
                  c.userId &&
                  void run(() =>
                    apply(transferProjectOwner(id, c.userId!)),
                  ).then((ok) => ok && close())
                }
              />
            )}
          </InPlace>
        )}
        {showEditors && (
          <>
            <Labelled label="Editors" help={EDITORS_HELP} />
            {editors.length > 0 && (
              <ul className={lower.people} aria-label="Editors">
                {editors.map((e) => (
                  <PersonChip key={e.user_id} name={e.name}>
                    {canHandOver && (
                      <button
                        type="button"
                        className={lower.personAction}
                        disabled={busy}
                        onClick={() =>
                          void run(() =>
                            apply(transferProjectOwner(id, e.user_id)),
                          )
                        }
                      >
                        Make project lead
                      </button>
                    )}
                    {canManageEditors && (
                      <RemoveButton
                        label={`Remove editor ${e.name}`}
                        disabled={busy}
                        onClick={() =>
                          void run(() =>
                            apply(removeProjectEditor(id, e.user_id)),
                          )
                        }
                      />
                    )}
                  </PersonChip>
                ))}
              </ul>
            )}
            {canManageEditors && (
              <InPlace label="+ Add editor">
                {(close) => (
                  <PersonSearch
                    label="Add an editor"
                    search={searchMembers}
                    onPick={(c) =>
                      c.userId &&
                      void run(() =>
                        apply(addProjectEditor(id, c.userId!)),
                      ).then((ok) => ok && close())
                    }
                  />
                )}
              </InPlace>
            )}
          </>
        )}
        <ErrorNote message={error} />
      </div>

      {roleGroups.length > 0 && (
        <div className={lower.group}>
          <Labelled label="Roles in the process" help={ROLES_HELP} level={3} />
          {roleGroups.map((g) => (
            <RoleRow
              key={g.key}
              group={g}
              editable={canEdit}
              id={id}
              apply={apply}
            />
          ))}
        </div>
      )}
    </SectionCard>
  );
}
