import { useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { RingBadge } from "../shared/RingBadge";
import { DetailPanel } from "../radar/DetailPanel";
import { ALL_REGISTRY_STATUSES } from "../radar/filterParams";
import { fetchCurrentRadar } from "../api/radar-snapshot";
import type { RadarData, RadarEntry } from "../radar/types";
import { TopicDetailModal } from "../topic-detail/TopicDetailModal";
import {
  ErrorNote,
  SectionCard,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import { ProjectInitiativesList } from "./ProjectInitiativesList";
import { Chip } from "./Chip";
import { PairDialog } from "./PairDialog";
import { AddChip, AddChipsRow } from "./AddChips";
import { InfoHeading } from "./InfoToggle";
import { ProjectAddReveal } from "./ProjectAddReveal";
import { ProjectStatusChip } from "./ProjectStatusChip";
import { TechnologyPicker } from "./TechnologyPicker";
import {
  RELATION_KIND_LABELS,
  type RelationKind,
  type TechnologyChip,
} from "./projectTypes";
import {
  addProjectLink,
  addProjectRelation,
  linkProjectTechnology,
  removeProjectLink,
  removeProjectRelation,
  unlinkProjectTechnology,
  updateProjectTechnology,
} from "../api/funnel";
import styles from "./ProjectPage.module.css";
import lower from "./ProjectLower.module.css";
import { projectPath } from "./paths";

function TechnologyRow({
  chip,
  canEdit,
  detail,
  apply,
  onOpen,
}: {
  chip: TechnologyChip;
  canEdit: boolean;
  onOpen: (chip: TechnologyChip) => void;
} & SectionProps) {
  const [editing, setEditing] = useState(false);
  const [relevance, setRelevance] = useState(chip.relevance);
  const { busy, error, run } = useAction();

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!relevance.trim()) return;
    const ok = await run(() =>
      apply(
        updateProjectTechnology(
          detail.identifier,
          chip.link_id,
          relevance.trim(),
        ),
      ),
    );
    if (ok) setEditing(false);
  }

  return (
    <li className={lower.entry}>
      <div className={lower.entryMain}>
        <div className={lower.entryTitle}>
          <button
            type="button"
            className={styles.linkButton}
            onClick={() => onOpen(chip)}
          >
            {chip.name}
          </button>
          {chip.ring ? (
            <RingBadge ring={chip.ring} />
          ) : (
            <Chip tone="neutral">{chip.registry_status}</Chip>
          )}
        </div>
        {editing ? (
          <form className={styles.row} onSubmit={save}>
            <input
              aria-label={`Relevance of ${chip.name}`}
              className={styles.input}
              style={{ flex: 1 }}
              value={relevance}
              onChange={(e) => setRelevance(e.target.value)}
            />
            <Button
              type="submit"
              size="xs"
              disabled={busy || !relevance.trim()}
            >
              Save relevance
            </Button>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
          </form>
        ) : (
          <p className={lower.muted}>{chip.relevance}</p>
        )}
        <ErrorNote message={error} />
      </div>
      {canEdit && !editing && (
        <div className={lower.rowActions}>
          <Button size="xs" variant="ghost" onClick={() => setEditing(true)}>
            Edit relevance
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            aria-label={`Unlink ${chip.name}`}
            onClick={() =>
              void run(() =>
                apply(unlinkProjectTechnology(detail.identifier, chip.link_id)),
              )
            }
          >
            Unlink
          </Button>
        </div>
      )}
    </li>
  );
}

function OtherLinks({
  detail,
  apply,
  canEdit,
}: SectionProps & { canEdit: boolean }) {
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const { busy, error, run } = useAction();

  async function add(event: FormEvent): Promise<boolean> {
    event.preventDefault();
    if (!label.trim() || !url.trim()) return false;
    const ok = await run(() =>
      apply(
        addProjectLink(detail.identifier, {
          label: label.trim(),
          url: url.trim(),
        }),
      ),
    );
    if (ok) {
      setLabel("");
      setUrl("");
    }
    return ok;
  }

  const form = (close: () => void) => (
    <form
      className={styles.row}
      onSubmit={(e) => void add(e).then((ok) => ok && close())}
    >
      <input
        aria-label="Link label"
        className={styles.input}
        style={{ width: 200 }}
        placeholder="Label"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <input
        aria-label="Link URL"
        type="url"
        className={styles.input}
        style={{ flex: 1, minWidth: 220 }}
        placeholder="https://"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <Button
        type="submit"
        size="sm"
        disabled={busy || !label.trim() || !url.trim()}
      >
        Add link
      </Button>
    </form>
  );

  if (detail.links.length === 0) {
    if (!canEdit) return null;
    return (
      <>
        <AddChip label="Link" order={3}>
          {form}
        </AddChip>
        <ErrorNote message={error} />
      </>
    );
  }

  return (
    <div className={lower.group}>
      <InfoHeading
        heading={<h3 className={lower.subhead}>Other links</h3>}
        label="Other links"
        text="Documents, pages and tools the team works with."
      />
      <ul className={lower.people} aria-label="Other links">
        {detail.links.map((l) => (
          <li key={l.id} className={lower.person}>
            <a
              className={lower.personName}
              href={l.url}
              target="_blank"
              rel="noreferrer"
            >
              {l.label}
            </a>
            {canEdit && (
              <button
                type="button"
                className={`${lower.personAction} ${lower.personRemove}`}
                disabled={busy}
                aria-label={`Remove link ${l.label}`}
                title={`Remove link ${l.label}`}
                onClick={() =>
                  void run(() =>
                    apply(removeProjectLink(detail.identifier, l.id)),
                  )
                }
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && <ProjectAddReveal label="Add link">{form}</ProjectAddReveal>}
      <ErrorNote message={error} />
    </div>
  );
}

function Relations({
  detail,
  apply,
  canEdit,
}: SectionProps & { canEdit: boolean }) {
  const [target, setTarget] = useState("");
  const [kind, setKind] = useState<RelationKind>("related");
  const [pairOpen, setPairOpen] = useState(false);
  const { busy, error, run } = useAction();
  const canPair = canEdit && (detail.pair_options ?? []).length > 0;

  async function add(event: FormEvent): Promise<boolean> {
    event.preventDefault();
    if (!target.trim()) return false;
    const ok = await run(() =>
      apply(
        addProjectRelation(detail.identifier, {
          to_identifier: target.trim(),
          kind,
        }),
      ),
    );
    if (ok) setTarget("");
    return ok;
  }

  const form = (close: () => void) => (
    <form
      className={styles.row}
      onSubmit={(e) => void add(e).then((ok) => ok && close())}
    >
      <select
        aria-label="Relation kind"
        className="nd-input nd-input--md"
        style={{ width: 160 }}
        value={kind}
        onChange={(e) => setKind(e.target.value as RelationKind)}
      >
        {(Object.keys(RELATION_KIND_LABELS) as RelationKind[]).map((k) => (
          <option key={k} value={k}>
            {RELATION_KIND_LABELS[k]}
          </option>
        ))}
      </select>
      <input
        aria-label="Project identifier"
        className={styles.input}
        style={{ width: 160 }}
        placeholder="INN-0001"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      />
      <Button type="submit" size="sm" disabled={busy || !target.trim()}>
        Add relation
      </Button>
    </form>
  );
  const pairDialog = canPair && (
    <PairDialog
      open={pairOpen}
      detail={detail}
      onClose={() => setPairOpen(false)}
    />
  );

  if (detail.relations.length === 0) {
    if (!canEdit) return null;
    return (
      <>
        <AddChip label="Related project" order={4}>
          {form}
        </AddChip>
        {canPair && (
          <AddChip
            label="Second track"
            order={5}
            onClick={() => setPairOpen(true)}
          />
        )}
        {pairDialog}
        <ErrorNote message={error} />
      </>
    );
  }

  return (
    <div className={lower.group}>
      <InfoHeading
        heading={<h3 className={lower.subhead}>Related projects</h3>}
        label="Related projects"
        text="Projects this one depends on, follows from or is paired with."
      />
      <ul className={lower.entries} aria-label="Related projects">
        {detail.relations.map((r) => (
          <li key={r.id} className={lower.entry}>
            <div className={lower.entryMain}>
              <div className={lower.entryTitle}>
                <span className="nd-tag">
                  {RELATION_KIND_LABELS[r.kind]}
                  {r.direction === "incoming" ? " (incoming)" : ""}
                </span>
                <Link to={projectPath(r.other.identifier)}>
                  {r.other.identifier} {r.other.title}
                </Link>
                <span className={lower.muted}>{r.other.phase_label}</span>
                <ProjectStatusChip status={r.other.status} />
              </div>
              {r.note && <p className={lower.muted}>{r.note}</p>}
            </div>
            {canEdit && (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                aria-label={`Remove relation to ${r.other.identifier}`}
                onClick={() =>
                  void run(() =>
                    apply(removeProjectRelation(detail.identifier, r.id)),
                  )
                }
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <ProjectAddReveal label="Add related project">{form}</ProjectAddReveal>
      )}
      {canPair && (
        <div className={lower.addRow}>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            onClick={() => setPairOpen(true)}
          >
            Add the second track
          </Button>
          {pairDialog}
        </div>
      )}
      <ErrorNote message={error} />
    </div>
  );
}

/** Radar technologies, other links and related projects. */
export function ProjectLinksSection({ detail, apply }: SectionProps) {
  const canEdit = detail.permissions.can_edit && !detail.archived_at;
  const radarRef = useRef<RadarData | null>(null);
  const [radar, setRadar] = useState<RadarData | null>(null);
  const [entry, setEntry] = useState<RadarEntry | null>(null);
  const [modalSlug, setModalSlug] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  async function openTechnology(chip: TechnologyChip) {
    setOpenError(null);
    try {
      if (!radarRef.current) {
        radarRef.current = await fetchCurrentRadar(undefined, undefined, [
          ...ALL_REGISTRY_STATUSES,
        ]);
        setRadar(radarRef.current);
      }
      const found = radarRef.current.entries.find(
        (e) => e.slug === chip.topic_slug,
      );
      if (found) setEntry(found);
      else setModalSlug(chip.topic_slug);
    } catch {
      setModalSlug(chip.topic_slug);
    }
  }

  function closePanel() {
    setEntry(null);
    if (window.location.pathname.startsWith("/radar/")) window.history.back();
  }

  const [initiativeCount, setInitiativeCount] = useState<number | null>(null);
  const techEmpty = detail.technologies.length === 0;
  const nothingToShow =
    !canEdit &&
    techEmpty &&
    detail.links.length === 0 &&
    detail.relations.length === 0 &&
    !initiativeCount;

  const technologyPicker = (
    <TechnologyPicker
      linked={detail.technologies}
      projectIdentifier={detail.identifier}
      onNominated={(updated) => void apply(Promise.resolve(updated))}
      onAdd={(technologyId, relevance) =>
        apply(
          linkProjectTechnology(detail.identifier, {
            technology_id: technologyId,
            relevance,
          }),
        )
      }
    />
  );

  return (
    <div hidden={nothingToShow}>
      <SectionCard id="project-links" title="Links">
        <AddChipsRow>
          {techEmpty ? (
            canEdit && (
              <AddChip label="Technology" order={1}>
                {() => technologyPicker}
              </AddChip>
            )
          ) : (
            <div className={lower.group}>
              <InfoHeading
                heading={<h3 className={lower.subhead}>Radar technologies</h3>}
                label="Radar technologies"
                text="Technologies from the radar that this project builds on or tests."
              />
              <ul className={lower.entries} aria-label="Linked technologies">
                {detail.technologies.map((chip) => (
                  <TechnologyRow
                    key={chip.link_id}
                    chip={chip}
                    canEdit={canEdit}
                    detail={detail}
                    apply={apply}
                    onOpen={(c) => void openTechnology(c)}
                  />
                ))}
              </ul>
              <ErrorNote message={openError} />
              {canEdit && (
                <ProjectAddReveal label="Add technology">
                  {() => technologyPicker}
                </ProjectAddReveal>
              )}
            </div>
          )}
          <ProjectInitiativesList
            identifier={detail.identifier}
            technologies={detail.technologies}
            canEdit={canEdit}
            onLoaded={setInitiativeCount}
          />
          <OtherLinks detail={detail} apply={apply} canEdit={canEdit} />
          <Relations detail={detail} apply={apply} canEdit={canEdit} />
        </AddChipsRow>
        {techEmpty && <ErrorNote message={openError} />}

        {radar && (
          <DetailPanel
            entry={entry}
            data={radar}
            relations={[]}
            onClose={closePanel}
            onNavigate={setEntry}
            historyMode="push"
          />
        )}
        <TopicDetailModal
          slug={modalSlug}
          open={modalSlug !== null}
          onClose={() => setModalSlug(null)}
        />
      </SectionCard>
    </div>
  );
}
