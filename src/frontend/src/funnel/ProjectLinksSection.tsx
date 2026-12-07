import { useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Button } from "../shared/Button";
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
    <li className={styles.item}>
      <div className={styles.grow}>
        <button
          type="button"
          className={styles.linkButton}
          onClick={() => onOpen(chip)}
        >
          {chip.name}
        </button>{" "}
        {chip.ring ? (
          <RingBadge ring={chip.ring} />
        ) : (
          <span className={styles.chip}>{chip.registry_status}</span>
        )}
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
          <p className={styles.note}>{chip.relevance}</p>
        )}
        <ErrorNote message={error} />
      </div>
      {canEdit && !editing && (
        <div className={styles.row}>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => setEditing(true)}
          >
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

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!label.trim() || !url.trim()) return;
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
  }

  return (
    <>
      <h3 style={{ margin: 0, fontSize: "var(--font-size-body)" }}>
        Other links
      </h3>
      {detail.links.length === 0 ? (
        <p className={styles.note}>No other links.</p>
      ) : (
        <ul className={styles.list} aria-label="Other links">
          {detail.links.map((l) => (
            <li key={l.id} className={styles.item}>
              <a
                className={styles.grow}
                href={l.url}
                target="_blank"
                rel="noreferrer"
              >
                {l.label}
              </a>
              {canEdit && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Remove link ${l.label}`}
                  onClick={() =>
                    void run(() =>
                      apply(removeProjectLink(detail.identifier, l.id)),
                    )
                  }
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form className={styles.row} onSubmit={add}>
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
      )}
      <ErrorNote message={error} />
    </>
  );
}

function Relations({
  detail,
  apply,
  canEdit,
}: SectionProps & { canEdit: boolean }) {
  const [target, setTarget] = useState("");
  const [kind, setKind] = useState<RelationKind>("related");
  const { busy, error, run } = useAction();

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!target.trim()) return;
    const ok = await run(() =>
      apply(
        addProjectRelation(detail.identifier, {
          to_identifier: target.trim(),
          kind,
        }),
      ),
    );
    if (ok) setTarget("");
  }

  return (
    <>
      <h3 style={{ margin: 0, fontSize: "var(--font-size-body)" }}>
        Related projects
      </h3>
      {detail.relations.length === 0 ? (
        <p className={styles.note}>No related projects.</p>
      ) : (
        <ul className={styles.list} aria-label="Related projects">
          {detail.relations.map((r) => (
            <li key={r.id} className={styles.item}>
              <div className={styles.grow}>
                <span className={styles.note}>
                  {RELATION_KIND_LABELS[r.kind]}
                  {r.direction === "incoming" ? " (incoming)" : ""}:{" "}
                </span>
                <Link to={projectPath(r.other.identifier)}>
                  {r.other.identifier} {r.other.title}
                </Link>{" "}
                <span className={styles.note}>{r.other.phase_label}</span>{" "}
                <ProjectStatusChip status={r.other.status} />
                {r.note && <p className={styles.note}>{r.note}</p>}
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
      )}
      {canEdit && (
        <form className={styles.row} onSubmit={add}>
          <select
            aria-label="Relation kind"
            className={styles.input}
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
      )}
      <ErrorNote message={error} />
    </>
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

  return (
    <SectionCard id="project-links" title="Links">
      <h3 style={{ margin: 0, fontSize: "var(--font-size-body)" }}>
        Radar technologies
      </h3>
      {detail.technologies.length === 0 ? (
        <p className={styles.note}>No technologies linked.</p>
      ) : (
        <ul className={styles.list} aria-label="Linked technologies">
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
      )}
      <ErrorNote message={openError} />
      {canEdit && (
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
      )}
      <ProjectInitiativesList
        identifier={detail.identifier}
        technologies={detail.technologies}
        canEdit={canEdit}
      />
      <OtherLinks detail={detail} apply={apply} canEdit={canEdit} />
      <Relations detail={detail} apply={apply} canEdit={canEdit} />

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
  );
}
