import { useState } from "react";
import type {
  FieldType,
  MethodAuthority,
  MethodField,
  MethodRole,
  RaciLetter,
} from "../../funnel/methodTypes";
import { Select } from "../../shared/Select";
import { Textarea } from "../../shared/Textarea";
import { AddInline } from "./AddInline";
import { useEditor } from "./context";
import { HelpField, blankToAbsent } from "./HelpInputs";
import { ShortLine } from "./ShortLine";
import { TEXT_TARGETS } from "./textLimits";
import { pathUses } from "./describe";
import { openId } from "./issues";
import {
  REFS,
  addAuthority,
  addField,
  addPath,
  addPathGroup,
  addRole,
  addTrack,
  moveItem,
  renameItem,
  setRaci,
} from "./operations";
import { OptionsEditor } from "./OptionsEditor";
import {
  Card,
  Check,
  EmptyHint,
  Hint,
  KeyNote,
  LabelInput,
  Mark,
  Row,
  RowActions,
  Section,
} from "./ui";
import styles from "./ProcessEditor.module.css";

const FIELD_TYPES: { value: FieldType; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "long_text", label: "Long text" },
  { value: "number", label: "Number" },
  { value: "date", label: "Date" },
  { value: "select", label: "Select" },
  { value: "multi_select", label: "Multi-select" },
  { value: "url", label: "Link" },
  { value: "boolean", label: "Yes or no" },
];

function FieldCard({ f, index }: { f: MethodField; index: number }) {
  const { def, apply, update, remove } = useEditor();
  const ref = REFS.fields;
  const usedBy: string[] = [];
  for (const phase of def.phases) {
    for (const s of phase.steps ?? []) {
      if (s.fields?.includes(f.key)) usedBy.push(`step ${s.label}`);
    }
    for (const c of phase.checkpoints ?? []) {
      if (c.form?.fields?.includes(f.key)) usedBy.push(`checkpoint ${c.label}`);
    }
  }
  const hasOptions = f.type === "select" || f.type === "multi_select";
  return (
    <Card
      id={openId.field(f.key)}
      path={`fields.${index}`}
      level="step"
      title={f.label}
      summary={`${FIELD_TYPES.find((t) => t.value === f.type)?.label ?? f.type}. ${usedBy.length > 0 ? `Asked in ${usedBy.length} place${usedBy.length === 1 ? "" : "s"}.` : "Not asked anywhere yet."}`}
      actions={
        <RowActions
          what={`field ${f.label}`}
          onUp={() => apply((d) => moveItem(d, ref, f.key, -1))}
          onDown={() => apply((d) => moveItem(d, ref, f.key, 1))}
          upDisabled={index === 0}
          downDisabled={index === (def.fields ?? []).length - 1}
          onRemove={() => void remove(ref, f.key, f.label)}
        />
      }
    >
      <div className={styles.formGrid}>
        <LabelInput
          label="Field label"
          value={f.label}
          onChange={(v) =>
            apply((d) => renameItem(d, ref, f.key, v), `l:${f.key}`)
          }
        />
        <Select
          label="Type"
          style={{ height: 32 }}
          value={f.type}
          onChange={(e) => update(ref, f.key, { type: e.target.value })}
          options={FIELD_TYPES}
        />
        <Select
          label="Required from phase"
          style={{ height: 32 }}
          value={f.required_from_phase ?? ""}
          onChange={(e) =>
            update(ref, f.key, { required_from_phase: e.target.value || null })
          }
          options={[
            { value: "", label: "Never required" },
            ...def.phases.map((p) => ({ value: p.key, label: p.label })),
          ]}
        />
        <KeyNote value={f.key} />
      </div>
      {hasOptions && (
        <OptionsEditor
          list={REFS.options(f.key)}
          options={f.options ?? []}
          what="this field"
        />
      )}
      <ShortLine
        label="Help text"
        value={f.help ?? ""}
        target={TEXT_TARGETS.fieldHelp}
        path={`fields.${index}`}
        field="help"
        multiline
        onChange={(help) => update(ref, f.key, { help }, `h:${f.key}`)}
      />
      <div data-path={`fields.${index}.example`}>
        <LabelInput
          label="Example (shown as placeholder)"
          value={f.example ?? ""}
          onChange={(v) =>
            update(ref, f.key, { example: blankToAbsent(v) }, `ex:${f.key}`)
          }
        />
        <Mark path={`fields.${index}.example`} />
      </div>
      <p className={styles.usedLine}>
        {usedBy.length > 0
          ? `Used in: ${usedBy.join(", ")}.`
          : "Not used yet. Pick it in a step or a checkpoint."}
      </p>
    </Card>
  );
}

export function FieldsTab() {
  const { def, apply, openAfterAdd } = useEditor();
  const fields = def.fields ?? [];
  return (
    <Section
      title="Fields"
      note={
        <Hint>
          Fields are the pieces of information a project records. Define them
          here, then ask for them in a step or at a checkpoint.
        </Hint>
      }
    >
      {fields.length === 0 && (
        <EmptyHint>No fields yet. Add the first field of a project.</EmptyHint>
      )}
      {fields.map((f, i) => (
        <FieldCard key={f.key} f={f} index={i} />
      ))}
      <Row>
        <AddInline
          label="Add field"
          nameLabel="Field"
          onAdd={(name) => {
            const result = addField(def, name);
            apply(() => result.definition);
            openAfterAdd(openId.field(result.key));
          }}
        />
      </Row>
    </Section>
  );
}

const RACI_LETTERS: RaciLetter[] = ["R", "A", "C", "I"];

/** One text input per track saying who fills the role there; hidden without tracks. */
function FilledByGrid({ role, index }: { role: MethodRole; index: number }) {
  const { def, update } = useEditor();
  const tracks = def.tracks ?? [];
  if (tracks.length === 0) return null;
  const current = role.filled_by ?? {};
  const set = (trackKey: string, value: string) => {
    const next: Record<string, string> = { ...current };
    if (value.trim() === "") delete next[trackKey];
    else next[trackKey] = value;
    update(
      REFS.roles,
      role.key,
      { filled_by: Object.keys(next).length > 0 ? next : undefined },
      `fb:${role.key}:${trackKey}`,
    );
  };
  return (
    <fieldset
      className={styles.filledBy}
      data-path={`roles.${index}.filled_by`}
    >
      <legend className={styles.subLabel}>
        Filled by, per track (optional){" "}
        <Mark path={`roles.${index}.filled_by`} />
      </legend>
      {tracks.map((t) => (
        <div key={t.key} data-path={`roles.${index}.filled_by.${t.key}`}>
          <LabelInput
            label={`Filled by on ${t.label}`}
            value={current[t.key] ?? ""}
            onChange={(v) => set(t.key, v)}
          />
          <Mark path={`roles.${index}.filled_by.${t.key}`} />
        </div>
      ))}
    </fieldset>
  );
}

export function RolesTab() {
  const { def, apply, update, remove } = useEditor();
  const roles = def.roles ?? [];
  const ref = REFS.roles;
  return (
    <>
      <Section
        title="Roles"
        note={
          <Hint>
            Roles are the parts people play in a project, such as owner or
            sponsor. Authorities can refer to a role.
          </Hint>
        }
      >
        {roles.length === 0 && (
          <EmptyHint>No roles yet. Add the first role.</EmptyHint>
        )}
        {roles.map((r, i) => (
          <div key={r.key} className={styles.gridRow} data-path={`roles.${i}`}>
            <Mark path={`roles.${i}`} />
            <LabelInput
              label={`Role ${i + 1}`}
              value={r.label}
              onChange={(v) =>
                apply((d) => renameItem(d, ref, r.key, v), `l:${r.key}`)
              }
            />
            <ShortLine
              label="Description"
              value={r.description ?? ""}
              target={TEXT_TARGETS.role}
              path={`roles.${i}`}
              onChange={(v) =>
                update(
                  ref,
                  r.key,
                  { description: blankToAbsent(v) },
                  `d:${r.key}`,
                )
              }
            />
            <FilledByGrid role={r} index={i} />
            <RowActions
              what={`role ${r.label}`}
              onUp={() => apply((d) => moveItem(d, ref, r.key, -1))}
              onDown={() => apply((d) => moveItem(d, ref, r.key, 1))}
              upDisabled={i === 0}
              downDisabled={i === roles.length - 1}
              onRemove={() => void remove(ref, r.key, r.label)}
            />
            <KeyNote value={r.key} />
          </div>
        ))}
        <Row>
          <AddInline
            label="Add role"
            nameLabel="Role"
            onAdd={(name) => apply((d) => addRole(d, name).definition)}
          />
        </Row>
      </Section>
      <Section
        title="RACI per phase"
        note={
          <Hint>
            R is responsible, A accountable, C consulted, I informed. Leave a
            cell empty when the role has no part in the phase.
          </Hint>
        }
      >
        {roles.length === 0 || def.phases.length === 0 ? (
          <EmptyHint>Add a role and a phase to fill in the grid.</EmptyHint>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.raci}>
              <caption className={styles.srOnly}>
                RACI per phase and role
              </caption>
              <thead>
                <tr>
                  <th scope="col">Phase</th>
                  {roles.map((r) => (
                    <th scope="col" key={r.key}>
                      {r.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {def.phases.map((p, pi) => (
                  <tr key={p.key} data-path={`phases.${pi}.raci`}>
                    <th scope="row">{p.label}</th>
                    {roles.map((r) => (
                      <td key={r.key}>
                        <select
                          className={styles.raciSelect}
                          aria-label={`RACI of ${r.label} in ${p.label}`}
                          value={p.raci?.[r.key] ?? ""}
                          onChange={(e) =>
                            apply((d) =>
                              setRaci(
                                d,
                                p.key,
                                r.key,
                                (e.target.value || null) as RaciLetter | null,
                              ),
                            )
                          }
                        >
                          <option value="">None</option>
                          {RACI_LETTERS.map((l) => (
                            <option key={l} value={l}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}

function AuthorityRow({ a, index }: { a: MethodAuthority; index: number }) {
  const { def, apply, update, remove, bindings } = useEditor();
  const ref = REFS.authorities;
  const bound = bindings.find((b) => b.authority_key === a.key);
  const used = def.phases.flatMap((p) =>
    (p.checkpoints ?? [])
      .filter((c) => c.authorities?.includes(a.key))
      .map((c) => c.label),
  );
  return (
    <div className={styles.authorityRow} data-path={`authorities.${index}`}>
      <div className={styles.gridRow}>
        <Mark path={`authorities.${index}`} />
        <LabelInput
          label={`Authority ${index + 1}`}
          value={a.label}
          onChange={(v) =>
            apply((d) => renameItem(d, ref, a.key, v), `l:${a.key}`)
          }
        />
        <LabelInput
          label="Description"
          value={a.description ?? ""}
          onChange={(v) =>
            update(ref, a.key, { description: blankToAbsent(v) }, `d:${a.key}`)
          }
        />
        <RowActions
          what={`authority ${a.label}`}
          onUp={() => apply((d) => moveItem(d, ref, a.key, -1))}
          onDown={() => apply((d) => moveItem(d, ref, a.key, 1))}
          upDisabled={index === 0}
          downDisabled={index === (def.authorities ?? []).length - 1}
          onRemove={() => void remove(ref, a.key, a.label)}
        />
        <KeyNote value={a.key} />
      </div>
      <div className={styles.formGrid}>
        <Select
          label="Kind"
          style={{ height: 32 }}
          value={a.kind}
          onChange={(e) =>
            update(ref, a.key, {
              kind: e.target.value,
              role_key:
                e.target.value === "role"
                  ? (def.roles?.[0]?.key ?? null)
                  : null,
            })
          }
          options={[
            { value: "team", label: "Team" },
            { value: "role", label: "Role" },
          ]}
        />
        {a.kind === "role" && (
          <Select
            label="Role"
            style={{ height: 32 }}
            value={a.role_key ?? ""}
            onChange={(e) =>
              update(ref, a.key, { role_key: e.target.value || null })
            }
            options={[
              { value: "", label: "Pick a role" },
              ...(def.roles ?? []).map((r) => ({
                value: r.key,
                label: r.label,
              })),
            ]}
          />
        )}
      </div>
      <HelpField
        itemKey={a.key}
        path={`authorities.${index}`}
        value={a.help}
        onChange={(help) => update(ref, a.key, { help }, `help:${a.key}`)}
      />
      <p className={styles.usedLine}>
        {a.kind === "team"
          ? bound?.team_name
            ? `Bound to the team ${bound.team_name}.`
            : "Team not bound yet. Bind it on the Process page after saving."
          : "Filled in per project."}{" "}
        {used.length > 0
          ? `Decides at: ${used.join(", ")}.`
          : "Not used at any checkpoint."}
      </p>
    </div>
  );
}

export function AuthoritiesTab() {
  const { def, apply } = useEditor();
  const list = def.authorities ?? [];
  return (
    <Section
      title="Authorities"
      note={
        <Hint>
          An authority is who decides at a checkpoint. A team authority is bound
          to a Nodus team on the Process page, per deployment; a role authority
          is the person who plays that role in a project.
        </Hint>
      }
    >
      {list.length === 0 && (
        <EmptyHint>
          No authorities yet. Add who decides at checkpoints.
        </EmptyHint>
      )}
      {list.map((a, i) => (
        <AuthorityRow key={a.key} a={a} index={i} />
      ))}
      <Row>
        <AddInline
          label="Add authority"
          nameLabel="Authority"
          onAdd={(name) => apply((d) => addAuthority(d, name).definition)}
        />
      </Row>
    </Section>
  );
}

export function TracksTab() {
  const { def, apply, update, remove, openAfterAdd } = useEditor();
  const tracks = def.tracks ?? [];
  const groups = def.path_groups ?? [];
  return (
    <>
      <Section
        title="Tracks"
        note={
          <Hint>
            A track is a variant of the flow with the same phases, chosen when a
            project starts. Leave empty for a single flow.
          </Hint>
        }
      >
        {tracks.length === 0 && (
          <EmptyHint>No tracks. The method has one flow.</EmptyHint>
        )}
        {tracks.map((t, i) => (
          <div key={t.key} className={styles.pathRow} data-path={`tracks.${i}`}>
            <div className={styles.gridRow}>
              <Mark path={`tracks.${i}`} />
              <LabelInput
                label={`Track ${i + 1}`}
                value={t.label}
                onChange={(v) =>
                  apply(
                    (d) => renameItem(d, REFS.tracks, t.key, v),
                    `l:${t.key}`,
                  )
                }
              />
              <LabelInput
                label="Description"
                value={t.description ?? ""}
                onChange={(v) =>
                  update(
                    REFS.tracks,
                    t.key,
                    { description: blankToAbsent(v) },
                    `d:${t.key}`,
                  )
                }
              />
              <RowActions
                what={`track ${t.label}`}
                onUp={() => apply((d) => moveItem(d, REFS.tracks, t.key, -1))}
                onDown={() => apply((d) => moveItem(d, REFS.tracks, t.key, 1))}
                upDisabled={i === 0}
                downDisabled={i === tracks.length - 1}
                onRemove={() => void remove(REFS.tracks, t.key, t.label)}
              />
              <KeyNote value={t.key} />
            </div>
            <HelpField
              itemKey={t.key}
              path={`tracks.${i}`}
              value={t.help}
              onChange={(help) =>
                update(REFS.tracks, t.key, { help }, `help:${t.key}`)
              }
            />
          </div>
        ))}
        <Row>
          <AddInline
            label="Add track"
            nameLabel="Track"
            onAdd={(name) => apply((d) => addTrack(d, name).definition)}
          />
        </Row>
      </Section>
      <Section
        title="Decisions and paths"
        note={
          <Hint>
            A decision puts a project on one of several paths, for example
            build, buy or partner. A checkpoint outcome sets the path; later
            steps and checkpoints can be limited to a path.
          </Hint>
        }
      >
        {groups.length === 0 && (
          <EmptyHint>
            No decisions. Add one when the flow splits into paths.
          </EmptyHint>
        )}
        {groups.map((g, gi) => (
          <Card
            key={g.key}
            id={openId.group(g.key)}
            path={`path_groups.${gi}`}
            level="step"
            title={g.label}
            summary={`${g.paths.length} path${g.paths.length === 1 ? "" : "s"}: ${g.paths.map((p) => p.label).join(", ")}`}
            actions={
              <RowActions
                what={`decision ${g.label}`}
                onUp={() =>
                  apply((d) => moveItem(d, REFS.pathGroups, g.key, -1))
                }
                onDown={() =>
                  apply((d) => moveItem(d, REFS.pathGroups, g.key, 1))
                }
                upDisabled={gi === 0}
                downDisabled={gi === groups.length - 1}
                onRemove={() => void remove(REFS.pathGroups, g.key, g.label)}
              />
            }
          >
            <div className={styles.formGrid}>
              <LabelInput
                label="Decision label"
                value={g.label}
                onChange={(v) =>
                  apply(
                    (d) => renameItem(d, REFS.pathGroups, g.key, v),
                    `l:${g.key}`,
                  )
                }
              />
              <LabelInput
                label="Description"
                value={g.description ?? ""}
                onChange={(v) =>
                  update(
                    REFS.pathGroups,
                    g.key,
                    { description: v },
                    `d:${g.key}`,
                  )
                }
              />
              <KeyNote value={g.key} />
            </div>
            {g.paths.length < 2 && (
              <Hint>A decision needs at least two paths to be useful.</Hint>
            )}
            {g.paths.map((p, pi) => {
              const uses = pathUses(def, p.key);
              const pref = REFS.paths(g.key);
              return (
                <div
                  key={p.key}
                  className={styles.pathRow}
                  data-path={`path_groups.${gi}.paths.${pi}`}
                >
                  <div className={styles.gridRow}>
                    <Mark path={`path_groups.${gi}.paths.${pi}`} />
                    <LabelInput
                      label={`Path ${pi + 1}`}
                      value={p.label}
                      onChange={(v) =>
                        apply(
                          (d) => renameItem(d, pref, p.key, v),
                          `l:${p.key}`,
                        )
                      }
                    />
                    <LabelInput
                      label="Description"
                      value={p.description ?? ""}
                      onChange={(v) =>
                        update(
                          pref,
                          p.key,
                          { description: blankToAbsent(v) },
                          `d:${p.key}`,
                        )
                      }
                    />
                    <RowActions
                      what={`path ${p.label}`}
                      onUp={() => apply((d) => moveItem(d, pref, p.key, -1))}
                      onDown={() => apply((d) => moveItem(d, pref, p.key, 1))}
                      upDisabled={pi === 0}
                      downDisabled={pi === g.paths.length - 1}
                      onRemove={() => void remove(pref, p.key, p.label)}
                    />
                    <KeyNote value={p.key} />
                  </div>
                  <HelpField
                    itemKey={p.key}
                    path={`path_groups.${gi}.paths.${pi}`}
                    value={p.help}
                    onChange={(help) =>
                      update(pref, p.key, { help }, `help:${p.key}`)
                    }
                  />
                  <p className={styles.usedLine}>
                    Set by:{" "}
                    {uses.setBy.length > 0
                      ? uses.setBy.join("; ")
                      : "no outcome yet"}
                    . Used by:{" "}
                    {uses.usedBy.length > 0
                      ? uses.usedBy.join("; ")
                      : "no step or checkpoint"}
                    .
                  </p>
                </div>
              );
            })}
            <AddInline
              label="Add path"
              nameLabel="Path"
              onAdd={(name) => apply((d) => addPath(d, g.key, name).definition)}
            />
          </Card>
        ))}
        <Row>
          <AddInline
            label="Add decision"
            nameLabel="Decision"
            onAdd={(name) => {
              const result = addPathGroup(def, name);
              apply(() => result.definition);
              openAfterAdd(openId.group(result.key));
            }}
          />
        </Row>
      </Section>
    </>
  );
}

function splitAuthors(text: string): string[] {
  return text
    .split(",")
    .map((a) => a.trim())
    .filter((a) => a !== "");
}

export function SettingsTab({ keyEditable }: { keyEditable: boolean }) {
  const { def, apply } = useEditor();
  const settings = def.settings ?? {};
  function setMeta(patch: Record<string, unknown>, coalesce: string) {
    apply((d) => ({ ...d, meta: { ...d.meta, ...patch } }), coalesce);
  }
  function setSettings(patch: Record<string, unknown>, coalesce: string) {
    apply((d) => ({ ...d, settings: { ...d.settings, ...patch } }), coalesce);
  }
  const stored = (def.meta.authors ?? []).join(", ");
  const [typed, setTyped] = useState(stored);
  const authorsText =
    splitAuthors(typed).join(", ") === stored ? typed : stored;
  function setAuthors(text: string) {
    setTyped(text);
    setMeta({ authors: splitAuthors(text) }, "meta.authors");
  }
  return (
    <Section title="Settings">
      <div className={styles.formGrid} data-path="meta">
        <LabelInput
          label="Name"
          value={def.meta.name}
          onChange={(v) => setMeta({ name: v }, "meta.name")}
        />
        <LabelInput
          label="Word for an item (for example project)"
          value={settings.item_word ?? "project"}
          onChange={(v) => setSettings({ item_word: v }, "item_word")}
        />
        <LabelInput
          label="Identifier prefix (capitals and digits)"
          value={settings.identifier_prefix ?? "INN"}
          onChange={(v) =>
            setSettings({ identifier_prefix: v.toUpperCase() }, "prefix")
          }
        />
        <LabelInput
          label="Review period (days)"
          type="number"
          value={String(settings.review_period_days ?? 90)}
          onChange={(v) =>
            setSettings(
              { review_period_days: v === "" ? 90 : Number(v) },
              "review",
            )
          }
        />
        <LabelInput
          label="Version label (for example 1.0 or draft)"
          value={def.meta.version_label ?? ""}
          onChange={(v) => setMeta({ version_label: v }, "meta.version_label")}
        />
        <LabelInput
          label="Authors (separated by commas)"
          value={authorsText}
          onChange={setAuthors}
        />
        <LabelInput
          label="Web address with more about this method"
          type="url"
          placeholder="https://"
          value={def.meta.url ?? ""}
          onChange={(v) => setMeta({ url: v.trim() || null }, "meta.url")}
        />
      </div>
      <Textarea
        label="Description"
        value={def.meta.description ?? ""}
        style={{ minHeight: 64 }}
        onChange={(e) =>
          setMeta({ description: e.target.value }, "meta.description")
        }
      />
      <Textarea
        label="Notes (sources, open points; exported with the method)"
        value={def.meta.notes ?? ""}
        style={{ minHeight: 64 }}
        onChange={(e) => setMeta({ notes: e.target.value }, "meta.notes")}
      />
      <Check
        label="Allow an editor of a project to approve (when nobody else can)"
        checked={settings.allow_editor_approval ?? false}
        onChange={(v) => setSettings({ allow_editor_approval: v }, "approval")}
      />
      <p className={styles.usedLine}>
        {def.meta.key ? (
          <>
            Method key <code>{def.meta.key}</code> (fixed).
          </>
        ) : keyEditable ? (
          "The method key is made from the name when you first save."
        ) : null}
      </p>
    </Section>
  );
}
