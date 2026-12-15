import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RadarData, RadarEntry, TechnologyRelation } from "../radar/types";
import { HeroImage } from "../radar/HeroImage";
import { PeerReferencePanel } from "../radar/PeerReferencePanel";
import { PersonChip } from "../radar/PersonChip";
import { getTrlPhase } from "../radar/getTrlPhase";
import {
  RELATION_GROUP_COLORS,
  RELATION_GROUP_ORDER,
  relationGroupLabel,
  type RelationGroupKey,
} from "../radar/relations";
import { FactsheetMarkdown } from "./FactsheetMarkdown";
import { InitiativeEditor } from "./InitiativeEditor";
import {
  addPersonToTopic,
  createPerson,
  listPersons,
  removePersonFromTopic,
} from "../api/persons";
import {
  PERSON_LINK_ROLES,
  PERSON_LINK_ROLE_DISPLAY,
  type PersonLinkRole,
  type PersonReadManagement,
} from "../manage/types";
import type { TopicDetailNested } from "./types";
import { Link, Navigate } from "react-router-dom";
import {
  LinkedProjectRow,
  type LinkedProjectRowData,
} from "../funnel/LinkedProjectsList";
import {
  ConvertInitiativeDialog,
  type ConvertibleInitiative,
} from "../funnel/ConvertInitiativeDialog";
import type { InitiativeProjectRef } from "../funnel/radarTypes";
import { useAuth } from "../shared/AuthContext";
import { isHttpUrl } from "../shared/safeUrl";
import { useFunnelAccess } from "../shared/CapabilityRoute";
import { projectPath, proposePath } from "../funnel/paths";
import { useStartLabel } from "../funnel/useStartLabel";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { RingBadge } from "../shared/RingBadge";
import { themeByKey } from "../radar/segmentThemes";
import css from "./TopicDetail.module.css";

function AutoGrowTextarea({
  style,
  value,
  ...rest
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handler = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    handler();
    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  }, []);
  return <textarea ref={ref} value={value} style={style} {...rest} />;
}

export type InlineEditForm = {
  // factsheet text
  summary: string;
  description: string;
  key_players: string;
  recommended_next_steps: string;
  current_challenges: string;
  // assessment scores
  trl: string;
  strategic_relevance: string;
  impact_potential: string;
  implementation_feasibility: string;
  time_to_mainstream: string;
  collaboration_potential: string;
  // assessment notes (tier 2)
  trl_notes: string;
  strategic_relevance_notes: string;
  impact_potential_notes: string;
  implementation_feasibility_notes: string;
  time_to_mainstream_notes: string;
  collaboration_potential_notes: string;
  // additional factsheet fields
  tax_credit_candidate: string;
};

export type PublicationLink = { url: string; description: string };

type InlineEditProps = {
  values: InlineEditForm;
  onChange: (patch: Partial<InlineEditForm>) => void;
  publicationLinks: PublicationLink[];
  onPublicationLinksChange: (next: PublicationLink[]) => void;
  peerRefsContent?: React.ReactNode;
  /**
   * When provided, the inline-edit mode replaces the read-only PersonsSection
   * with an editable PeopleEditor (add / remove people on this topic). The
   * editor commits link/unlink calls immediately and triggers ``onChange`` so
   * the parent can refetch the topic detail.
   */
  peopleEditor?: {
    topicId: string;
    persons: TopicDetailNested["persons"];
    onChange: () => void | Promise<void>;
  };
  /**
   * In edit mode, replace the read-only "Part of" (group) and "Relations"
   * sections in place with their editable controls.
   */
  groupEditor?: React.ReactNode;
  relationsEditor?: React.ReactNode;
};

type Props = {
  detail: TopicDetailNested;
  radarContext?: {
    entry: RadarEntry;
    data: RadarData;
    relations: TechnologyRelation[];
    onNavigate: (entry: RadarEntry) => void;
  };
  showHeaderBadges?: boolean;
  showHeroImage?: boolean;
  layout?: "single" | "two-column";
  inlineEdit?: InlineEditProps;
  movements?: Array<{
    id: string;
    event_type: string;
    from_value: string | null;
    to_value: string | null;
    rationale: string;
    timestamp: string;
  }>;
};

const MOVEMENT_LABELS: Record<string, string> = {
  new: "New this cycle",
  promoted: "Promoted",
  demoted: "Demoted",
  unchanged: "Unchanged",
  removed: "Removed",
};

function cleanText(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g, "").trim();
}

export function TopicView({
  detail,
  radarContext,
  showHeaderBadges = true,
  showHeroImage = true,
  layout = "single",
  inlineEdit,
  movements,
}: Props) {
  const funnelAccess = useFunnelAccess();
  const { isWriter } = useAuth();
  const [convertedTo, setConvertedTo] = useState<string | null>(null);
  const [convertTarget, setConvertTarget] =
    useState<ConvertibleInitiative | null>(null);
  const events = movements ?? detail.recent_events;
  const heroImageId =
    (detail.technology?.["hero_image_id"] as string | null | undefined) ?? null;

  const factsheetNode = inlineEdit ? (
    <>
      <FactsheetEditFields edit={inlineEdit} />
      <AdditionalDetailsEditFields edit={inlineEdit} />
    </>
  ) : detail.factsheet ? (
    <FactsheetContent factsheet={detail.factsheet} />
  ) : null;

  const assessmentNode = inlineEdit ? (
    <AssessmentEditFields edit={inlineEdit} />
  ) : detail.assessment ? (
    <AssessmentSection assessment={detail.assessment} />
  ) : null;

  const peerRefsNode = inlineEdit ? (
    (inlineEdit.peerRefsContent ?? null)
  ) : detail.peer_reference_count > 0 ? (
    <PeerReferencePanel references={detail.peer_references} />
  ) : null;

  const technologyId =
    (detail.technology?.["id"] as string | undefined) ?? null;
  const entryLabel = useStartLabel(
    funnelAccess.canView && technologyId !== null,
  );
  const initiativeProjects = new Map<string, InitiativeProjectRef>();
  const rawInitiatives = (
    detail as {
      initiatives?: Array<{
        id: string;
        project?: InitiativeProjectRef | null;
      }>;
    }
  ).initiatives;
  for (const row of rawInitiatives ?? []) {
    if (row.project) initiativeProjects.set(row.id, row.project);
  }
  const combinedProjects: LinkedProjectRowData[] = [];
  const hiddenInitiativeIds = new Set<string>();
  if (funnelAccess.canView) {
    const seen = new Set<string>();
    for (const p of detail.linked_projects ?? []) {
      if (seen.has(p.identifier)) continue;
      seen.add(p.identifier);
      combinedProjects.push(p);
    }
    for (const [id, project] of initiativeProjects) {
      hiddenInitiativeIds.add(id);
      if (seen.has(project.identifier)) continue;
      seen.add(project.identifier);
      combinedProjects.push(project);
    }
  }
  const initiativesNode = technologyId ? (
    <>
      <InitiativeEditor
        technologyId={technologyId}
        editable={Boolean(inlineEdit)}
        heading={funnelAccess.canView ? "Projects and initiatives" : undefined}
        emptyText={
          funnelAccess.canView ? "No projects or initiatives yet." : undefined
        }
        hiddenItemIds={funnelAccess.canView ? hiddenInitiativeIds : undefined}
        leadingRows={
          combinedProjects.length > 0
            ? combinedProjects.map((p) => (
                <LinkedProjectRow
                  key={p.identifier}
                  project={p}
                  className={css.row}
                />
              ))
            : null
        }
        renderItemExtra={
          funnelAccess.canView
            ? (item) => {
                if (!isWriter) return null;
                return (
                  <p style={{ margin: "var(--space-2) 0 0 0" }}>
                    <button
                      type="button"
                      className="nd-action"
                      onClick={() => setConvertTarget(item)}
                      aria-label={`Convert initiative ${item.title} to project`}
                    >
                      Convert to project…
                    </button>
                  </p>
                );
              }
            : undefined
        }
      />
      {funnelAccess.canView && (
        <ConvertInitiativeDialog
          open={convertTarget !== null}
          initiative={convertTarget}
          onClose={() => setConvertTarget(null)}
          onConverted={(identifier) => {
            setConvertTarget(null);
            setConvertedTo(identifier);
          }}
        />
      )}
      {convertedTo && <Navigate to={projectPath(convertedTo)} />}
    </>
  ) : null;

  const proposeNode =
    funnelAccess.canView && technologyId && entryLabel ? (
      <div style={{ marginBottom: "var(--space-6)" }}>
        <Link
          to={`${proposePath()}?technology=${encodeURIComponent(technologyId)}`}
          className="nd-btn nd-btn--secondary"
          style={{
            height: "var(--control-sm)",
            padding: "0 var(--space-3)",
            fontSize: "var(--font-size-sm)",
            textDecoration: "none",
          }}
        >
          {entryLabel} from this technology
        </Link>
      </div>
    ) : null;

  const main = (
    <>
      {factsheetNode}
      {proposeNode}
      {initiativesNode}
      {peerRefsNode}
    </>
  );

  const side = (
    <>
      {assessmentNode}
      {inlineEdit?.peopleEditor ? (
        <PeopleEditor {...inlineEdit.peopleEditor} />
      ) : (
        (detail.persons ?? []).length > 0 && (
          <PersonsSection persons={detail.persons ?? []} />
        )
      )}
      {inlineEdit?.groupEditor
        ? inlineEdit.groupEditor
        : radarContext && (
            <PartOfSection
              detail={detail}
              data={radarContext.data}
              onNavigate={radarContext.onNavigate}
            />
          )}
      {inlineEdit?.relationsEditor
        ? inlineEdit.relationsEditor
        : radarContext && (
            <RelationsSection
              entry={radarContext.entry}
              relations={radarContext.relations}
              data={radarContext.data}
              onNavigate={radarContext.onNavigate}
            />
          )}
      <MovementTimeline events={events} />
      {detail.created_by && <CreatedByFooter createdBy={detail.created_by} />}
    </>
  );

  const isTwo = layout === "two-column";

  return (
    <div style={{ fontFamily: "var(--font-family)" }}>
      {showHeroImage && heroImageId && (
        <div
          style={{
            marginBottom: "var(--space-4)",
            borderRadius: "var(--radius-lg)",
            overflow: "hidden",
          }}
        >
          <HeroImage
            heroImageId={heroImageId}
            altText={radarContext?.entry.canonical_name ?? "Hero image"}
            height={260}
          />
        </div>
      )}
      {showHeaderBadges && (
        <HeaderBadges detail={detail} radarContext={radarContext ?? null} />
      )}
      {isTwo ? (
        <div className="topic-view-grid">
          <div>{main}</div>
          <div>{side}</div>
          <style>{`
            .topic-view-grid {
              display: grid;
              grid-template-columns: 1fr;
              gap: var(--space-6);
              align-items: start;
            }
            /* Allow both tracks' content to shrink instead of overflowing the
               modal (e.g. the People picker row on narrow side columns). */
            .topic-view-grid > div {
              min-width: 0;
            }
            @media (min-width: 900px) {
              .topic-view-grid {
                grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
              }
            }
          `}</style>
        </div>
      ) : (
        <>
          {factsheetNode}
          {inlineEdit?.peopleEditor ? (
            <PeopleEditor {...inlineEdit.peopleEditor} />
          ) : (
            (detail.persons ?? []).length > 0 && (
              <PersonsSection persons={detail.persons ?? []} />
            )
          )}
          {assessmentNode}
          {inlineEdit?.groupEditor
            ? inlineEdit.groupEditor
            : radarContext && (
                <PartOfSection
                  detail={detail}
                  data={radarContext.data}
                  onNavigate={radarContext.onNavigate}
                />
              )}
          {inlineEdit?.relationsEditor
            ? inlineEdit.relationsEditor
            : radarContext && (
                <RelationsSection
                  entry={radarContext.entry}
                  relations={radarContext.relations}
                  data={radarContext.data}
                  onNavigate={radarContext.onNavigate}
                />
              )}
          <MovementTimeline events={events} />
          {proposeNode}
          {initiativesNode}
          {peerRefsNode}
          {detail.created_by && (
            <CreatedByFooter createdBy={detail.created_by} />
          )}
        </>
      )}
    </div>
  );
}

function CreatedByFooter({
  createdBy,
}: {
  createdBy: NonNullable<TopicDetailNested["created_by"]>;
}) {
  return (
    <div className={css.footer}>
      Created by {createdBy.full_name || createdBy.username}
    </div>
  );
}

function _normaliseAlias(s: string): string {
  // Strip everything non-alphanumeric so "OpenAI.", "Open AI", and "open-ai"
  // all dedup against canonical "OpenAI" when AliasChipRow's `exclude` is set.
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

export function AliasChipRow({
  aliases,
  exclude,
}: {
  aliases: Array<{ alias_name: string }>;
  variant?: "dark" | "light";
  exclude?: string;
}) {
  const excludedNorm = exclude ? _normaliseAlias(exclude) : null;
  const seen = new Set<string>();
  const filtered = aliases.filter((a) => {
    const norm = _normaliseAlias(a.alias_name);
    if (!norm) return false;
    if (excludedNorm && norm === excludedNorm) return false;
    if (seen.has(norm)) return false;
    seen.add(norm);
    return true;
  });
  if (filtered.length === 0) return null;
  return (
    <div className={css.tags}>
      {filtered.map((a) => (
        <span key={a.alias_name} className="nd-tag">
          {a.alias_name}
        </span>
      ))}
    </div>
  );
}

function HeaderBadges({
  detail,
  radarContext,
}: {
  detail: TopicDetailNested;
  radarContext: Props["radarContext"] | null;
}) {
  const canonicalName =
    (detail.topic?.["canonical_name"] as string | undefined) ??
    radarContext?.entry.canonical_name;
  if (!radarContext) {
    if (detail.aliases.length === 0) return null;
    return (
      <div style={{ marginBottom: "var(--space-4)" }}>
        <AliasChipRow aliases={detail.aliases} exclude={canonicalName} />
      </div>
    );
  }
  const segment = radarContext.data.segments.find(
    (s) => s.id === radarContext.entry.segment_id,
  );
  const ring = radarContext.data.rings.find(
    (r) => r.name === radarContext.entry.ring,
  );
  return (
    <div style={{ marginBottom: "var(--space-4)" }}>
      <div className={css.meta}>
        {ring && <RingBadge ring={ring.name} />}
        {segment && (
          <span
            className="nd-status"
            data-tone="segment"
            style={
              {
                "--mark": themeByKey(segment.theme_key).dot,
              } as React.CSSProperties
            }
          >
            {segment.name}
          </span>
        )}
        {radarContext.entry.movement &&
          radarContext.entry.movement !== "unchanged" && (
            <span className="nd-status" data-tone="quiet">
              {MOVEMENT_LABELS[radarContext.entry.movement] ??
                radarContext.entry.movement}
            </span>
          )}
      </div>
      {detail.aliases.length > 0 && (
        <div style={{ marginTop: "var(--space-2)" }}>
          <AliasChipRow aliases={detail.aliases} exclude={canonicalName} />
        </div>
      )}
    </div>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h3 className={css.heading}>{children}</h3>;
}

function FactsheetContent({
  factsheet,
}: {
  factsheet: Record<string, unknown>;
}) {
  const fields: [string, string][] = [
    ["Description", "description"],
    ["Key players", "key_players"],
    ["Recommended next steps", "recommended_next_steps"],
    ["Current challenges", "current_challenges"],
  ];

  const links = parsePublicationLinks(factsheet["publication_links"]);

  return (
    <>
      {fields.map(([label, key]) => {
        const raw = factsheet[key];
        if (!raw) return null;
        const cleaned = cleanText(String(raw));
        if (!cleaned) return null;
        return (
          <section key={key} className={css.section}>
            <SectionHeading>{label}</SectionHeading>
            <FactsheetMarkdown source={cleaned} />
          </section>
        );
      })}
      {links.length > 0 && (
        <section className={css.section}>
          <SectionHeading>Publication links</SectionHeading>
          <ul className={css.linkList}>
            {links.map((l, i) => (
              <li key={i}>
                {isHttpUrl(l.url) ? (
                  <a
                    href={l.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={css.textLink}
                  >
                    {l.description?.trim() ? l.description : l.url}
                  </a>
                ) : (
                  <span>{l.description?.trim() ? l.description : l.url}</span>
                )}
                {l.description?.trim() && (
                  <span
                    className={css.rowMeta}
                    style={{ marginLeft: "var(--space-2)" }}
                  >
                    {l.url}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function parsePublicationLinks(raw: unknown): PublicationLink[] {
  if (!raw) return [];
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const out: PublicationLink[] = [];
  for (const item of parsed) {
    if (typeof item === "string") {
      out.push({ url: item, description: "" });
    } else if (item && typeof item === "object" && "url" in item) {
      const o = item as { url: unknown; description?: unknown };
      out.push({
        url: typeof o.url === "string" ? o.url : "",
        description: typeof o.description === "string" ? o.description : "",
      });
    }
  }
  return out;
}

function PersonsSection({
  persons,
}: {
  persons: TopicDetailNested["persons"];
}) {
  return (
    <section className={css.section}>
      <SectionHeading>People</SectionHeading>
      <ul className={css.rows}>
        {persons.map((link) => (
          <li
            key={link.link_id ?? `${link.person.id}-${link.link_role}`}
            className={css.row}
          >
            <PersonChip person={link.person} linkRole={link.link_role} />
          </li>
        ))}
      </ul>
    </section>
  );
}

type CreatePersonDraft = {
  full_name: string;
  email: string;
  company: string;
  department: string;
};

function PeopleEditor({
  topicId,
  persons,
  onChange,
}: {
  topicId: string;
  persons: TopicDetailNested["persons"];
  onChange: () => void | Promise<void>;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [linkRole, setLinkRole] = useState<PersonLinkRole>("Contact");
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<PersonReadManagement[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createDraft, setCreateDraft] = useState<CreatePersonDraft | null>(
    null,
  );
  const [creating, setCreating] = useState(false);

  async function handleSearch(q: string) {
    setSearch(q);
    if (!q.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const r = await listPersons({ search: q, limit: 10 });
      setResults(r);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  }

  async function handleLink(personId: string) {
    setError(null);
    try {
      await addPersonToTopic(topicId, {
        person_id: personId,
        link_role: linkRole,
      });
      setPickerOpen(false);
      setSearch("");
      setResults([]);
      setCreateDraft(null);
      await onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to link person");
    }
  }

  async function handleCreateAndLink() {
    if (!createDraft) return;
    if (
      !createDraft.full_name.trim() ||
      !createDraft.company.trim() ||
      !createDraft.email.trim()
    ) {
      setError("Full name, company, and email are required.");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const created = await createPerson({
        full_name: createDraft.full_name.trim(),
        company: createDraft.company.trim(),
        email: createDraft.email.trim(),
        department: createDraft.department.trim() || null,
      });
      await addPersonToTopic(topicId, {
        person_id: created.id,
        link_role: linkRole,
      });
      setPickerOpen(false);
      setSearch("");
      setResults([]);
      setCreateDraft(null);
      await onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create person");
    } finally {
      setCreating(false);
    }
  }

  async function handleUnlink(linkId: string) {
    setError(null);
    try {
      await removePersonFromTopic(topicId, linkId);
      await onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to remove person");
    }
  }

  function closePicker() {
    setPickerOpen(false);
    setSearch("");
    setResults([]);
    setError(null);
    setCreateDraft(null);
  }

  function draftField(
    label: string,
    key: keyof CreatePersonDraft,
    type: "text" | "email" = "text",
  ) {
    return (
      <label className="nd-field">
        <span className="nd-field__label">{label}</span>
        <input
          type={type}
          className="nd-input"
          value={createDraft?.[key] ?? ""}
          onChange={(e) =>
            setCreateDraft((d) => (d ? { ...d, [key]: e.target.value } : d))
          }
        />
      </label>
    );
  }

  return (
    <section className={css.section}>
      <div className={css.headingRow}>
        <SectionHeading>People</SectionHeading>
        {!pickerOpen ? (
          <button
            type="button"
            className="nd-action"
            onClick={() => setPickerOpen(true)}
          >
            <Icon name="plus" size={14} />
            Add person
          </button>
        ) : null}
      </div>
      {persons.length > 0 && (
        <ul className={css.rows}>
          {persons.map((link) => (
            <li
              key={link.link_id ?? `${link.person.id}-${link.link_role}`}
              className={`${css.row} ${css.rowSplit}`}
            >
              <PersonChip person={link.person} linkRole={link.link_role} />
              {link.link_id && (
                <button
                  type="button"
                  onClick={() => void handleUnlink(link.link_id as string)}
                  aria-label={`Remove ${link.person.full_name}`}
                  title="Remove"
                  className={`nd-icon-btn nd-icon-btn--bare ${css.removeBtn}`}
                >
                  <Icon name="close" size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {pickerOpen && (
        <div className={css.well}>
          <div
            style={{
              display: "flex",
              gap: "var(--space-2)",
              marginBottom: "var(--space-2)",
              alignItems: "center",
              flexWrap: "wrap",
              minWidth: 0,
            }}
          >
            <label className="nd-label" htmlFor={`people-role-${topicId}`}>
              Role
            </label>
            <select
              id={`people-role-${topicId}`}
              className="nd-input"
              value={linkRole}
              onChange={(e) => setLinkRole(e.target.value as PersonLinkRole)}
              style={{ flexShrink: 0 }}
            >
              {PERSON_LINK_ROLES.map((r) => (
                <option key={r} value={r}>
                  {PERSON_LINK_ROLE_DISPLAY[r]}
                </option>
              ))}
            </select>
            <input
              type="text"
              className="nd-input"
              placeholder="Search people by name…"
              value={search}
              onChange={(e) => void handleSearch(e.target.value)}
              style={{ flex: "1 1 120px", minWidth: 0 }}
              aria-label="Search people"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={closePicker}
            >
              Cancel
            </Button>
          </div>
          {searching && <p className={css.muted}>Searching…</p>}
          {!searching &&
            search.trim() &&
            results.length === 0 &&
            !createDraft && (
              <p className={css.muted}>
                No matches.{" "}
                <button
                  type="button"
                  className="nd-action"
                  onClick={() =>
                    setCreateDraft({
                      full_name: search,
                      email: "",
                      company: "",
                      department: "",
                    })
                  }
                >
                  Create new person
                </button>
              </p>
            )}
          {createDraft && (
            <div
              style={{
                marginTop: "var(--space-2)",
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
                gap: "var(--space-2)",
                boxSizing: "border-box",
              }}
            >
              {draftField("Full name", "full_name")}
              {draftField("Company", "company")}
              {draftField("Email", "email", "email")}
              {draftField("Department", "department")}
              <div
                style={{
                  gridColumn: "1 / -1",
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "var(--space-2)",
                  justifyContent: "flex-end",
                  minWidth: 0,
                }}
              >
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setCreateDraft(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleCreateAndLink()}
                  disabled={creating}
                >
                  {creating ? "Creating…" : "Create and link"}
                </Button>
              </div>
            </div>
          )}
          {results.length > 0 && (
            <ul className={`nd-listbox ${css.plainList}`}>
              {results.map((p) => (
                <li
                  key={p.id}
                  className="nd-listbox__option"
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "var(--space-2)",
                    cursor: "default",
                  }}
                >
                  <span
                    style={{
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {p.full_name}
                    <span style={{ color: "var(--neutral-ink-muted)" }}>
                      {", "}
                      {p.company}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="nd-action"
                    onClick={() => void handleLink(p.id)}
                    style={{ flexShrink: 0 }}
                  >
                    Add
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className={css.error}>
          {error}
        </p>
      )}
    </section>
  );
}

const NOT_SET = "Not set";

function AssessmentSection({
  assessment,
}: {
  assessment: Record<string, unknown>;
}) {
  const trl = assessment["trl"] as number | null | undefined;
  const trlPhase = getTrlPhase(trl);

  const notes = (key: string): string => {
    const raw = assessment[key];
    return typeof raw === "string" ? raw.trim() : "";
  };

  const rows: [string, string, string][] = [
    [
      "TRL",
      trl
        ? `${String(trl)}${trlPhase !== "Invalid" ? `, ${trlPhase}` : ""}`
        : NOT_SET,
      notes("trl_notes"),
    ],
    [
      "Time to mainstream",
      String(assessment["time_to_mainstream"] ?? NOT_SET),
      notes("time_to_mainstream_notes"),
    ],
    [
      "Strategic relevance",
      String(assessment["strategic_relevance"] ?? NOT_SET),
      notes("strategic_relevance_notes"),
    ],
    [
      "Impact potential",
      String(assessment["impact_potential"] ?? NOT_SET),
      notes("impact_potential_notes"),
    ],
    [
      "Implementation feasibility",
      String(assessment["implementation_feasibility"] ?? NOT_SET),
      notes("implementation_feasibility_notes"),
    ],
    [
      "Collaboration potential",
      String(assessment["collaboration_potential"] ?? NOT_SET),
      notes("collaboration_potential_notes"),
    ],
  ];

  const hasData = rows.some(
    ([, v, n]) => (v !== NOT_SET && v !== "None" && v !== "null") || n,
  );
  if (!hasData) return null;

  return (
    <section className={css.section}>
      <SectionHeading>Assessment</SectionHeading>
      <dl className={css.facts}>
        {rows.map(([label, value, note]) => (
          <div key={label} className={css.fact}>
            <div className={css.factRow}>
              <dt className={css.factLabel}>{label}</dt>
              <dd
                className={css.factValue}
                style={
                  value === NOT_SET
                    ? {
                        color: "var(--neutral-ink-muted)",
                        fontWeight: "var(--font-weight-regular)",
                      }
                    : undefined
                }
              >
                {value}
              </dd>
            </div>
            {note && <dd className={css.factNote}>{note}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}

function PartOfSection({
  detail,
  data,
  onNavigate,
}: {
  detail: TopicDetailNested;
  data: RadarData;
  onNavigate: (entry: RadarEntry) => void;
}) {
  const ancestors = detail.group_ancestors ?? [];
  const children = detail.group_children ?? [];
  const siblings = detail.group_siblings ?? [];
  if (
    ancestors.length === 0 &&
    children.length === 0 &&
    siblings.length === 0
  ) {
    return null;
  }

  function navTo(topicId: string) {
    const target = data.entries.find((e) => e.topic_id === topicId);
    if (target) onNavigate(target);
  }

  function briefNode(b: {
    topic_id: string;
    canonical_name: string;
  }): React.ReactNode {
    const target = data.entries.find((e) => e.topic_id === b.topic_id);
    if (!target) {
      // Pure-label group with no radar entry to open: render as plain text.
      return <span>{b.canonical_name}</span>;
    }
    return (
      <button
        type="button"
        className={css.textLink}
        onClick={() => navTo(b.topic_id)}
      >
        {b.canonical_name}
      </button>
    );
  }

  return (
    <section className={css.section}>
      <SectionHeading>Part of</SectionHeading>
      {ancestors.length > 0 && (
        <div
          className={css.crumbs}
          style={{
            marginBottom:
              children.length > 0 || siblings.length > 0 ? "var(--space-3)" : 0,
          }}
        >
          {ancestors.map((a, i) => (
            <Fragment key={a.topic_id}>
              {briefNode(a)}
              {i < ancestors.length - 1 && (
                <Icon name="chevron-right" size={12} />
              )}
            </Fragment>
          ))}
        </div>
      )}
      {children.length > 0 && (
        <div className={css.groupBlock}>
          <div className={css.subheading}>Subgroups</div>
          <ul className={css.linkList}>
            {children.map((c) => (
              <li key={c.topic_id}>{briefNode(c)}</li>
            ))}
          </ul>
        </div>
      )}
      {siblings.length > 0 && (
        <div className={css.groupBlock}>
          <div className={css.subheading}>Related in group</div>
          <ul className={css.linkList}>
            {siblings.map((s) => (
              <li key={s.topic_id}>{briefNode(s)}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function RelationsSection({
  entry,
  relations,
  data,
  onNavigate,
}: {
  entry: RadarEntry;
  relations: TechnologyRelation[];
  data: RadarData;
  onNavigate: (entry: RadarEntry) => void;
}) {
  const groups = useMemo(() => {
    const out = new Map<
      string,
      Array<{ rel: TechnologyRelation; other: RadarEntry }>
    >();
    relations.forEach((rel) => {
      const isOutgoing = rel.from_topic_id === entry.topic_id;
      const isIncoming = rel.to_topic_id === entry.topic_id;
      if (!isOutgoing && !isIncoming) return;
      const otherId = isOutgoing ? rel.to_topic_id : rel.from_topic_id;
      const other = data.entries.find((e) => e.topic_id === otherId);
      if (!other) return;
      const label = relationGroupLabel(rel.relation_type, isOutgoing);
      if (!out.has(label)) out.set(label, []);
      out.get(label)!.push({ rel, other });
    });
    out.forEach((items, key) => {
      const seen = new Set<string>();
      out.set(
        key,
        items.filter(({ other }) => {
          if (seen.has(other.topic_id)) return false;
          seen.add(other.topic_id);
          return true;
        }),
      );
    });
    return out;
  }, [entry, relations, data.entries]);

  const orderedKeys: string[] = [
    ...RELATION_GROUP_ORDER.filter((k) => (groups.get(k)?.length ?? 0) > 0),
    ...Array.from(groups.keys()).filter(
      (k) => !RELATION_GROUP_ORDER.includes(k as RelationGroupKey),
    ),
  ];

  if (orderedKeys.length === 0) return null;

  return (
    <section className={css.section}>
      <SectionHeading>Relations</SectionHeading>
      {orderedKeys.map((key) => {
        const items = groups.get(key) ?? [];
        const color =
          RELATION_GROUP_COLORS[key as RelationGroupKey] ??
          "var(--neutral-rule-control)";
        return (
          <div key={key} className={css.groupBlock}>
            <div className={css.relationLabel}>
              <span
                aria-hidden="true"
                className={css.relationMark}
                style={{ "--mark": color } as React.CSSProperties}
              />
              {sentenceCase(key)}
            </div>
            <ul className={css.linkList}>
              {items.map(({ rel, other }) => (
                <li key={rel.id}>
                  <button
                    type="button"
                    className={css.textLink}
                    onClick={() => onNavigate(other)}
                  >
                    {other.canonical_name}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function sentenceCase(label: string): string {
  return label.charAt(0) + label.slice(1).toLowerCase();
}

function MovementTimeline({
  events,
}: {
  events: TopicDetailNested["recent_events"];
}) {
  if (events.length === 0) return null;
  return (
    <section className={css.section}>
      <SectionHeading>Movement history</SectionHeading>
      <ul className={css.rows}>
        {events.map((ev) => (
          <li key={ev.id} className={css.row}>
            <div className={css.rowMeta}>
              {new Date(ev.timestamp).toLocaleDateString()}, {ev.event_type}
            </div>
            {(ev.from_value || ev.to_value) && (
              <div className={css.change}>
                {ev.from_value ?? "None"}
                <Icon name="arrow-right" size={12} label="to" />
                {ev.to_value ?? "None"}
              </div>
            )}
            {ev.rationale && (
              <div style={{ color: "var(--neutral-ink-muted)" }}>
                {ev.rationale}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

const editTextareaStyle: React.CSSProperties = {
  width: "100%",
  minHeight: "120px",
  fontSize: "var(--type-body)",
};

const editSelectStyle: React.CSSProperties = {
  width: "100%",
};

function FactsheetEditFields({ edit }: { edit: InlineEditProps }) {
  const FIELDS: [string, keyof InlineEditForm][] = [
    ["Description", "description"],
    ["Key players", "key_players"],
    ["Recommended next steps", "recommended_next_steps"],
    ["Current challenges", "current_challenges"],
  ];
  const summaryLen = edit.values.summary.length;
  return (
    <>
      <section className={css.section}>
        <SectionHeading>Summary</SectionHeading>
        <input
          type="text"
          maxLength={120}
          value={edit.values.summary}
          onChange={(e) => edit.onChange({ summary: e.target.value })}
          placeholder="One-line summary (max 120 chars)"
          aria-label="Summary"
          className="nd-input nd-input--md"
          style={editSelectStyle}
        />
        <div
          style={{
            fontSize: "var(--font-size-xs)",
            color:
              summaryLen > 110
                ? "var(--color-danger-text)"
                : "var(--neutral-ink-muted)",
            textAlign: "right",
            marginTop: 2,
          }}
        >
          {summaryLen}/120
        </div>
      </section>
      {FIELDS.map(([label, key]) => (
        <section key={key} className={css.section}>
          <SectionHeading>{label}</SectionHeading>
          <AutoGrowTextarea
            value={edit.values[key]}
            onChange={(e) => edit.onChange({ [key]: e.target.value })}
            className="nd-input"
            style={editTextareaStyle}
            aria-label={label}
          />
        </section>
      ))}
    </>
  );
}

/** One assessment criterion: its score control plus the notes that justify it.
 *
 * Declared at module scope on purpose. Defined inside `AssessmentEditFields` it
 * was a fresh component type on every render, so each keystroke remounted the
 * textarea and dropped focus after one character — the notes fields were
 * effectively unusable.
 */
function AssessmentBlock({
  label,
  notesValue,
  onNotesChange,
  children,
}: {
  label: string;
  notesValue: string;
  onNotesChange: React.ChangeEventHandler<HTMLTextAreaElement>;
  children: React.ReactNode;
}) {
  return (
    <div className={css.editBlock}>
      <div className={css.editLabel}>{label}</div>
      {children}
      <AutoGrowTextarea
        value={notesValue}
        onChange={onNotesChange}
        placeholder="Notes: the reasoning behind this score"
        className="nd-input"
        style={{
          ...editTextareaStyle,
          minHeight: "72px",
          marginTop: 4,
          fontSize: "var(--font-size-sm)",
        }}
        aria-label={`${label} notes`}
      />
    </div>
  );
}

function AssessmentEditFields({ edit }: { edit: InlineEditProps }) {
  const update =
    (
      key: keyof InlineEditForm,
    ): React.ChangeEventHandler<
      HTMLSelectElement | HTMLInputElement | HTMLTextAreaElement
    > =>
    (e) =>
      edit.onChange({ [key]: e.target.value });

  const SCORE_OPTIONS = ["", "High", "Medium", "Low"];
  const IMPACT_OPTIONS = ["", "Transformational", "High", "Medium", "Low"];
  const TTM_OPTIONS = ["", "0-2 yr", "2-5 yr", "5-7 yr", "7-10 yr"];

  return (
    <section className={css.section}>
      <SectionHeading>Assessment</SectionHeading>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <AssessmentBlock
          label="TRL (1 to 9)"
          notesValue={edit.values.trl_notes}
          onNotesChange={update("trl_notes")}
        >
          <input
            type="number"
            min={1}
            max={9}
            value={edit.values.trl}
            onChange={update("trl")}
            className="nd-input"
            style={editSelectStyle}
            aria-label="TRL"
          />
        </AssessmentBlock>
        <AssessmentBlock
          label="Time to mainstream"
          notesValue={edit.values.time_to_mainstream_notes}
          onNotesChange={update("time_to_mainstream_notes")}
        >
          <select
            value={edit.values.time_to_mainstream}
            onChange={update("time_to_mainstream")}
            className="nd-input"
            style={editSelectStyle}
            aria-label="Time to mainstream"
          >
            {TTM_OPTIONS.map((v) => (
              <option key={v} value={v}>
                {v || "N/A"}
              </option>
            ))}
          </select>
        </AssessmentBlock>
        <AssessmentBlock
          label="Strategic relevance"
          notesValue={edit.values.strategic_relevance_notes}
          onNotesChange={update("strategic_relevance_notes")}
        >
          <select
            value={edit.values.strategic_relevance}
            onChange={update("strategic_relevance")}
            className="nd-input"
            style={editSelectStyle}
            aria-label="Strategic relevance"
          >
            {SCORE_OPTIONS.map((v) => (
              <option key={v} value={v}>
                {v || "N/A"}
              </option>
            ))}
          </select>
        </AssessmentBlock>
        <AssessmentBlock
          label="Impact potential"
          notesValue={edit.values.impact_potential_notes}
          onNotesChange={update("impact_potential_notes")}
        >
          <select
            value={edit.values.impact_potential}
            onChange={update("impact_potential")}
            className="nd-input"
            style={editSelectStyle}
            aria-label="Impact potential"
          >
            {IMPACT_OPTIONS.map((v) => (
              <option key={v} value={v}>
                {v || "N/A"}
              </option>
            ))}
          </select>
        </AssessmentBlock>
        <AssessmentBlock
          label="Implementation feasibility"
          notesValue={edit.values.implementation_feasibility_notes}
          onNotesChange={update("implementation_feasibility_notes")}
        >
          <select
            value={edit.values.implementation_feasibility}
            onChange={update("implementation_feasibility")}
            className="nd-input"
            style={editSelectStyle}
            aria-label="Implementation feasibility"
          >
            {SCORE_OPTIONS.map((v) => (
              <option key={v} value={v}>
                {v || "N/A"}
              </option>
            ))}
          </select>
        </AssessmentBlock>
        <AssessmentBlock
          label="Collaboration potential"
          notesValue={edit.values.collaboration_potential_notes}
          onNotesChange={update("collaboration_potential_notes")}
        >
          <select
            value={edit.values.collaboration_potential}
            onChange={update("collaboration_potential")}
            className="nd-input"
            style={editSelectStyle}
            aria-label="Collaboration potential"
          >
            {SCORE_OPTIONS.map((v) => (
              <option key={v} value={v}>
                {v || "N/A"}
              </option>
            ))}
          </select>
        </AssessmentBlock>
        <div style={{ marginTop: "var(--space-3)" }}>
          <div className={css.editLabel}>Tax-credit candidate</div>
          <select
            value={edit.values.tax_credit_candidate}
            onChange={(e) =>
              edit.onChange({ tax_credit_candidate: e.target.value })
            }
            className="nd-input"
            style={editSelectStyle}
            aria-label="Tax-credit candidate"
          >
            <option value="No">No</option>
            <option value="Yes">Yes</option>
            <option value="Potential">Potential</option>
          </select>
        </div>
      </div>
    </section>
  );
}

function AdditionalDetailsEditFields({ edit }: { edit: InlineEditProps }) {
  const links = edit.publicationLinks;
  const setLinks = edit.onPublicationLinksChange;
  const updateLink = (idx: number, patch: Partial<PublicationLink>) =>
    setLinks(links.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  const removeLink = (idx: number) =>
    setLinks(links.filter((_, i) => i !== idx));
  const addLink = () => setLinks([...links, { url: "", description: "" }]);

  return (
    <section className={css.section}>
      <SectionHeading>Publication links</SectionHeading>
      {links.length === 0 && (
        <p className={css.muted} style={{ marginBottom: "var(--space-2)" }}>
          No publication links yet
        </p>
      )}
      {links.map((l, idx) => (
        <div
          key={idx}
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr) auto",
            gap: 6,
            marginBottom: 6,
            alignItems: "center",
          }}
        >
          <input
            type="text"
            placeholder="https://…"
            value={l.url}
            onChange={(e) => updateLink(idx, { url: e.target.value })}
            className="nd-input"
            style={editSelectStyle}
            aria-label={`Link ${idx + 1} URL`}
          />
          <input
            type="text"
            placeholder="Description (optional)"
            value={l.description}
            onChange={(e) => updateLink(idx, { description: e.target.value })}
            className="nd-input"
            style={editSelectStyle}
            aria-label={`Link ${idx + 1} description`}
          />
          <button
            type="button"
            onClick={() => removeLink(idx)}
            aria-label={`Remove link ${idx + 1}`}
            className={`nd-icon-btn nd-icon-btn--bare ${css.removeBtn}`}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="nd-action" onClick={addLink}>
        <Icon name="plus" size={14} />
        Add link
      </button>
    </section>
  );
}
