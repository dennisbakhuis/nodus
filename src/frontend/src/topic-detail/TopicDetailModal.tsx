import { useEffect, useMemo, useState } from "react";
import { Modal } from "../shared/Modal";
import { HeroImage } from "../radar/HeroImage";
import { MediaUploader } from "../manage/MediaUploader";
import {
  PeerReferenceEditPanel,
  type EditablePeerRef,
  type PartyOption,
} from "../radar/PeerReferencePanel";
import type { RadarData, RadarEntry, TechnologyRelation } from "../radar/types";
import {
  TopicView,
  parsePublicationLinks,
  type InlineEditForm,
  type PublicationLink,
} from "./TopicView";
import { useTopicDetail } from "./useTopicDetail";
import { HelpMarkdown } from "../help/HelpMarkdown";
import { loadHelpContent } from "../help/loadHelpContent";
import { useAuth } from "../shared/AuthContext";
import { useReadOnlyRadar } from "../radar/ReadOnlyRadarContext";
import { MovementIndicator } from "../shared/MovementIndicator";
import { themeByKey } from "../radar/segmentThemes";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { RingBadge } from "../shared/RingBadge";
import css from "./TopicDetail.module.css";
import {
  addAlias,
  addUrlToPeerReference,
  createFactsheet,
  createParty,
  createPeerReference,
  deletePeerReference,
  getFactsheetVersion,
  listParties,
  listSegments,
  removeAlias,
  removeUrlFromPeerReference,
  updatePeerReference,
  updateTechnology,
  updateTopic,
} from "../manage/api";
import { listTopics } from "../api/topics";
import { createRelation, deleteRelation } from "../api/relations";
import {
  ParentOptionGroups,
  topicsToParentOptions,
  type ParentOption,
} from "../shared/ParentOptions";
import type {
  AssessmentCreate,
  ImpactPotential,
  PeerReferenceRead,
  Ring,
  RegistryStatus,
  ScoreHML,
  SegmentAdmin,
  TimeToMainstream,
  TaxCreditCandidate,
} from "../manage/types";

const RELATION_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: "drives", label: "Drives" },
  { value: "driven_by", label: "Driven by" },
  { value: "relates_to", label: "Relates to" },
  { value: "hinders", label: "Hinders" },
  { value: "hindered_by", label: "Hindered by" },
];

const RELATION_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  RELATION_TYPE_OPTIONS.map((o) => [o.value, o.label]),
);

type EditRelation = {
  id?: string;
  from_topic_id: string;
  to_topic_id: string;
  relation_type: string;
  _new?: boolean;
  _deleted?: boolean;
};
import { getValidTransitions } from "../manage/types";
import { RingPlacementDialog } from "../manage/RingPlacementDialog";

type Mode = "view" | "edit";

type Props = {
  slug: string | null;
  open: boolean;
  onClose: () => void;
  onAfterSave?: () => void;
  radarContext?: {
    entry: RadarEntry;
    data: RadarData;
    relations: TechnologyRelation[];
    onNavigate: (entry: RadarEntry) => void;
  };
  initialMode?: "view" | "edit";
};

const RING_OPTIONS: Ring[] = ["Invest", "Pilot", "Explore", "Monitor"];
const REGISTRY_OPTIONS: RegistryStatus[] = [
  "On Radar",
  "Backlog",
  "Adopted",
  "Archive",
];

function normaliseAlias(s: string): string {
  // Strip everything non-alphanumeric for matching, so "OpenAI.", "Open AI",
  // and "open-ai" all dedup against canonical "OpenAI". The full alias
  // string is still shown to the user — this is purely for comparison.
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function emptyForm(): InlineEditForm {
  return {
    summary: "",
    description: "",
    key_players: "",
    recommended_next_steps: "",
    current_challenges: "",
    trl: "",
    strategic_relevance: "",
    impact_potential: "",
    implementation_feasibility: "",
    time_to_mainstream: "",
    collaboration_potential: "",
    trl_notes: "",
    strategic_relevance_notes: "",
    impact_potential_notes: "",
    implementation_feasibility_notes: "",
    time_to_mainstream_notes: "",
    collaboration_potential_notes: "",
    tax_credit_candidate: "No",
  };
}

function formFromDetail(
  factsheet: Record<string, unknown> | null,
  assessment: Record<string, unknown> | null,
): InlineEditForm {
  const fs = factsheet ?? {};
  const as = assessment ?? {};
  const str = (v: unknown) => (v == null ? "" : String(v));
  return {
    summary: str(fs["summary"]),
    description: str(fs["description"]),
    key_players: str(fs["key_players"]),
    recommended_next_steps: str(fs["recommended_next_steps"]),
    current_challenges: str(fs["current_challenges"]),
    trl: str(as["trl"]),
    strategic_relevance: str(as["strategic_relevance"]),
    impact_potential: str(as["impact_potential"]),
    implementation_feasibility: str(as["implementation_feasibility"]),
    time_to_mainstream: str(as["time_to_mainstream"]),
    collaboration_potential: str(as["collaboration_potential"]),
    trl_notes: str(as["trl_notes"]),
    strategic_relevance_notes: str(as["strategic_relevance_notes"]),
    impact_potential_notes: str(as["impact_potential_notes"]),
    implementation_feasibility_notes: str(
      as["implementation_feasibility_notes"],
    ),
    time_to_mainstream_notes: str(as["time_to_mainstream_notes"]),
    collaboration_potential_notes: str(as["collaboration_potential_notes"]),
    tax_credit_candidate: str(fs["tax_credit_candidate"]) || "No",
  };
}

function peerRefToEditable(p: PeerReferenceRead): EditablePeerRef {
  return {
    id: p.id,
    party_id: p.party_id,
    party_name: "",
    peer_title: p.peer_title,
    peer_ring_label: p.peer_ring_label,
    peer_segment_label: p.peer_segment_label,
    peer_time_to_mainstream_label: p.peer_time_to_mainstream_label,
    summary: p.summary,

    urls: (p.urls ?? []).map((u) => ({
      id: u.id,
      url: u.url,
      label: u.label,
      display_order: u.display_order,
    })),
    _newUrl: { url: "", label: "" },
  };
}

export function TopicDetailModal({
  slug,
  open,
  onClose,
  onAfterSave,
  radarContext,
  initialMode = "view",
}: Props) {
  const { isWriter: rawIsWriter } = useAuth();
  const readOnlyRadar = useReadOnlyRadar();
  const isWriter = rawIsWriter && !readOnlyRadar;
  const [mode, setMode] = useState<Mode>(initialMode);
  const [editForm, setEditForm] = useState<InlineEditForm>(emptyForm());
  const [titleEdit, setTitleEdit] = useState("");
  const [editPublicationLinks, setEditPublicationLinks] = useState<
    PublicationLink[]
  >([]);
  // tier 1 metadata
  const [editRing, setEditRing] = useState<Ring | "">("");
  const [editSegmentId, setEditSegmentId] = useState<string>("");
  const [editRegistry, setEditRegistry] = useState<RegistryStatus>("On Radar");
  const [editIsPublic, setEditIsPublic] = useState<boolean>(true);
  const [allSegments, setAllSegments] = useState<SegmentAdmin[]>([]);
  // group / parent
  const [editParentId, setEditParentId] = useState<string>("");
  const [groupOptions, setGroupOptions] = useState<ParentOption[]>([]);
  // relations (working list with new/deleted flags)
  const [editRelations, setEditRelations] = useState<EditRelation[]>([]);
  const [newRelType, setNewRelType] = useState<string>("relates_to");
  const [newRelTarget, setNewRelTarget] = useState<string>("");
  // alias edits
  const [editAliases, setEditAliases] = useState<
    { id?: string; name: string; source?: string | null }[]
  >([]);
  const [removedAliasIds, setRemovedAliasIds] = useState<string[]>([]);
  const [newAliasInput, setNewAliasInput] = useState("");
  // peer refs
  const [editPeerRefs, setEditPeerRefs] = useState<EditablePeerRef[]>([]);
  const [partyOptions, setPartyOptions] = useState<PartyOption[]>([]);
  // hero image — cropper modal + asset id staged for save
  const [helpOpen, setHelpOpen] = useState(false);
  const [cropperOpen, setCropperOpen] = useState<boolean>(false);
  const [pendingHeroImageId, setPendingHeroImageId] = useState<string | null>(
    null,
  );
  // save state
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // historical factsheet version being viewed (null = current)
  const [viewingVersion, setViewingVersion] = useState<number | null>(null);
  const [versionLoadError, setVersionLoadError] = useState<string | null>(null);
  // pending registry transition awaiting confirmation in RingPlacementDialog
  const [pendingTransition, setPendingTransition] = useState<{
    to: RegistryStatus;
    requiresRing: boolean;
  } | null>(null);
  // rationale captured for a registry transition during this edit session
  const [transitionRationale, setTransitionRationale] = useState<string | null>(
    null,
  );
  const {
    topic,
    nested,
    factsheets,
    movements,
    peerRefs,
    loading,
    error,
    refetch,
  } = useTopicDetail(open ? slug : null);

  useEffect(() => {
    if (open) setMode(initialMode);
  }, [open, slug, initialMode]);

  // Kick the user back to view-mode if their permissions disappear (logout).
  useEffect(() => {
    if (!isWriter && mode === "edit") {
      setMode("view");
    }
  }, [isWriter, mode]);

  useEffect(() => {
    if (!open) setHelpOpen(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    listSegments({})
      .then(setAllSegments)
      .catch(() => setAllSegments([]));
    listParties()
      .then((parties) =>
        setPartyOptions(parties.map((p) => ({ id: p.id, name: p.name }))),
      )
      .catch(() => setPartyOptions([]));
    // Any technology can be a parent group — list all topics, not just the
    // ones already in the hierarchy (groups-tree). Self is excluded at render.
    listTopics({ limit: 200 })
      .then((tops) => setGroupOptions(topicsToParentOptions(tops)))
      .catch(() => setGroupOptions([]));
  }, [open]);

  useEffect(() => {
    if (nested && topic) {
      setEditForm(formFromDetail(nested.factsheet, nested.assessment));
      setTitleEdit(
        (nested.topic?.["canonical_name"] as string | undefined) ??
          topic.canonical_name,
      );
      setEditRing((topic.current_ring as Ring) ?? "");
      setEditSegmentId(topic.current_segment_id ?? "");
      setEditRegistry(topic.registry_status as RegistryStatus);
      setEditIsPublic(!topic.not_for_external_publication);
      setEditParentId(
        (nested.topic?.["parent_topic_id"] as string | null | undefined) ?? "",
      );
      setEditAliases(
        nested.aliases.map((a) => ({
          id: (a.id as string | undefined) ?? undefined,
          name: a.alias_name,
          source: (a as { source?: string | null }).source ?? null,
        })),
      );
      setRemovedAliasIds([]);
      setNewAliasInput("");
      setPendingHeroImageId(null);
      setCropperOpen(false);
      setEditPublicationLinks(
        parsePublicationLinks(nested.factsheet?.publication_links),
      );
    }
  }, [nested, topic, mode]);

  useEffect(() => {
    if (mode === "edit") {
      const partyById = new Map(partyOptions.map((p) => [p.id, p.name]));
      setEditPeerRefs(
        peerRefs.map((p) => ({
          ...peerRefToEditable(p),
          party_name: partyById.get(p.party_id) ?? "",
        })),
      );
    }
  }, [mode, peerRefs, partyOptions]);

  useEffect(() => {
    if (mode === "edit" && topic && radarContext) {
      setEditRelations(
        radarContext.relations
          .filter(
            (r) => r.from_topic_id === topic.id || r.to_topic_id === topic.id,
          )
          .map((r) => ({
            id: r.id,
            from_topic_id: r.from_topic_id,
            to_topic_id: r.to_topic_id,
            relation_type: r.relation_type,
          })),
      );
      setNewRelType("relates_to");
      setNewRelTarget("");
    }
  }, [mode, topic, radarContext]);

  useEffect(() => {
    if (mode !== "edit") {
      setViewingVersion(null);
      setVersionLoadError(null);
      setPendingTransition(null);
      setTransitionRationale(null);
    }
  }, [mode]);

  async function handleVersionChange(version: number) {
    if (!topic?.technology_id || !nested) return;
    setVersionLoadError(null);
    if (version === 0) {
      setEditForm(formFromDetail(nested.factsheet, nested.assessment));
      setEditPublicationLinks(
        parsePublicationLinks(nested.factsheet?.publication_links),
      );
      setViewingVersion(null);
      return;
    }
    try {
      const fs = await getFactsheetVersion(topic.technology_id, version);
      setEditForm(
        formFromDetail(
          fs as unknown as Record<string, unknown>,
          nested.assessment,
        ),
      );
      setEditPublicationLinks(parsePublicationLinks(fs.publication_links));
      setViewingVersion(version);
    } catch (e) {
      setVersionLoadError(
        e instanceof Error ? e.message : "Failed to load version",
      );
    }
  }

  const editing = mode === "edit";

  async function handleInlineSave() {
    if (!topic || !nested) return;
    setSaving(true);
    setSaveError(null);
    try {
      const original = formFromDetail(nested.factsheet, nested.assessment);
      const originalTitle =
        (nested.topic?.["canonical_name"] as string | undefined) ??
        topic.canonical_name;

      // 1) Title + visibility + group/parent
      const titleChanged =
        !!titleEdit.trim() && titleEdit.trim() !== originalTitle;
      const visibilityChanged =
        editIsPublic === topic.not_for_external_publication;
      const currentParentId =
        (nested.topic?.["parent_topic_id"] as string | null | undefined) ?? "";
      const parentChanged = editParentId !== currentParentId;
      if (titleChanged || visibilityChanged || parentChanged) {
        const patch: Parameters<typeof updateTopic>[1] = {};
        if (titleChanged) patch.canonical_name = titleEdit.trim();
        if (visibilityChanged)
          patch.not_for_external_publication = !editIsPublic;
        if (parentChanged) {
          if (editParentId) patch.parent_topic_id = editParentId;
          else patch.clear_parent = true;
        }
        await updateTopic(topic.id, patch);
      }

      // 2) Hero image — already uploaded via the cropper, just pick up the id
      const heroImageId: string | undefined = pendingHeroImageId ?? undefined;

      // 3) Technology metadata changes
      const techChanged =
        editRing !== ((topic.current_ring as Ring) ?? "") ||
        editSegmentId !== (topic.current_segment_id ?? "") ||
        editRegistry !== topic.registry_status ||
        heroImageId !== undefined;
      if (techChanged && topic.technology_id) {
        const techPayload: Record<string, unknown> = {};
        if (editRegistry !== topic.registry_status) {
          techPayload.registry_status = editRegistry;
          if (transitionRationale) {
            techPayload.rationale = transitionRationale;
          }
        }
        if (editRegistry === "On Radar") {
          if (editRing !== ((topic.current_ring as Ring) ?? "")) {
            techPayload.current_ring = editRing || null;
          }
          if (editSegmentId !== (topic.current_segment_id ?? "")) {
            techPayload.current_segment_id = editSegmentId || null;
          }
        }
        if (heroImageId !== undefined) techPayload.hero_image_id = heroImageId;
        await updateTechnology(
          topic.technology_id,
          techPayload as Parameters<typeof updateTechnology>[1],
        );
      }

      // 4) Factsheet (text + assessment + additional)
      const originalPublicationLinks = parsePublicationLinks(
        nested.factsheet?.publication_links,
      );
      const linksChanged =
        editPublicationLinks.length !== originalPublicationLinks.length ||
        editPublicationLinks.some(
          (l, i) =>
            l.url !== (originalPublicationLinks[i]?.url ?? "") ||
            l.description !== (originalPublicationLinks[i]?.description ?? ""),
        );

      const factsheetChanged =
        (
          [
            "summary",
            "description",
            "key_players",
            "recommended_next_steps",
            "current_challenges",
            "tax_credit_candidate",
          ] as const
        ).some((k) => editForm[k] !== original[k]) || linksChanged;
      const assessmentChanged = (
        [
          "trl",
          "strategic_relevance",
          "impact_potential",
          "implementation_feasibility",
          "time_to_mainstream",
          "collaboration_potential",
          "trl_notes",
          "strategic_relevance_notes",
          "impact_potential_notes",
          "implementation_feasibility_notes",
          "time_to_mainstream_notes",
          "collaboration_potential_notes",
        ] as const
      ).some((k) => editForm[k] !== original[k]);

      if ((factsheetChanged || assessmentChanged) && topic.technology_id) {
        const assessment: AssessmentCreate = {};
        if (editForm.trl) {
          // The scale is 1-9. `min`/`max` on a number input only drive the
          // spinner, so a typed value has to be checked here or the request
          // is rejected by the API with a 422 the user cannot interpret.
          const parsed = parseInt(editForm.trl, 10);
          if (!Number.isInteger(parsed) || parsed < 1 || parsed > 9) {
            setSaveError("TRL must be a whole number between 1 and 9.");
            setSaving(false);
            return;
          }
          assessment.trl = parsed;
        }
        if (editForm.trl_notes) assessment.trl_notes = editForm.trl_notes;
        if (editForm.strategic_relevance)
          assessment.strategic_relevance =
            editForm.strategic_relevance as ScoreHML;
        if (editForm.strategic_relevance_notes)
          assessment.strategic_relevance_notes =
            editForm.strategic_relevance_notes;
        if (editForm.impact_potential)
          assessment.impact_potential =
            editForm.impact_potential as ImpactPotential;
        if (editForm.impact_potential_notes)
          assessment.impact_potential_notes = editForm.impact_potential_notes;
        if (editForm.implementation_feasibility)
          assessment.implementation_feasibility =
            editForm.implementation_feasibility as ScoreHML;
        if (editForm.implementation_feasibility_notes)
          assessment.implementation_feasibility_notes =
            editForm.implementation_feasibility_notes;
        if (editForm.time_to_mainstream)
          assessment.time_to_mainstream =
            editForm.time_to_mainstream as TimeToMainstream;
        if (editForm.time_to_mainstream_notes)
          assessment.time_to_mainstream_notes =
            editForm.time_to_mainstream_notes;
        if (editForm.collaboration_potential)
          assessment.collaboration_potential =
            editForm.collaboration_potential as ScoreHML;
        if (editForm.collaboration_potential_notes)
          assessment.collaboration_potential_notes =
            editForm.collaboration_potential_notes;

        const pubLinks = editPublicationLinks
          .filter((l) => l.url.trim())
          .map((l) => ({
            url: l.url.trim(),
            description: l.description.trim() || null,
          }));

        await createFactsheet(topic.technology_id, {
          summary:
            editForm.summary.trim() || editForm.description.slice(0, 120),
          description: editForm.description,
          key_players: editForm.key_players,
          tax_credit_candidate: (editForm.tax_credit_candidate ||
            "No") as TaxCreditCandidate,
          current_challenges: editForm.current_challenges,
          publication_links: pubLinks,
          recommended_next_steps: editForm.recommended_next_steps,
          last_updated: new Date().toISOString().slice(0, 10),
          assessment: Object.keys(assessment).length > 0 ? assessment : null,
        });
      }

      // 5) Aliases — diff against original
      const originalAliases = nested.aliases.map((a) => ({
        id: (a.id as string | undefined) ?? undefined,
        name: a.alias_name,
      }));
      const finalAliases = editAliases;
      const finalNamesNorm = new Set(
        finalAliases.map((a) => normaliseAlias(a.name)),
      );
      // Removed: original ids no longer in finalAliases AND not already deleted
      for (const orig of originalAliases) {
        if (
          orig.id &&
          !finalAliases.some(
            (f) =>
              f.id === orig.id ||
              normaliseAlias(f.name) === normaliseAlias(orig.name),
          ) &&
          !removedAliasIds.includes(orig.id)
        ) {
          await removeAlias(topic.id, orig.id);
        }
      }
      for (const id of removedAliasIds) {
        await removeAlias(topic.id, id).catch(() => undefined);
      }
      // Added: in final without an id and not already in original
      const originalNamesNorm = new Set(
        originalAliases.map((a) => normaliseAlias(a.name)),
      );
      for (const a of finalAliases) {
        if (
          !a.id &&
          !originalNamesNorm.has(normaliseAlias(a.name)) &&
          finalNamesNorm.has(normaliseAlias(a.name))
        ) {
          await addAlias(topic.id, { alias_name: a.name }).catch(
            () => undefined,
          );
        }
      }

      // 6) Peer references
      const originalPeerById = new Map(peerRefs.map((p) => [p.id, p]));
      const partyByName = new Map(
        partyOptions.map((p) => [p.name.toLowerCase(), p.id] as const),
      );
      for (const r of editPeerRefs) {
        // New card: resolve/create party, then create peer reference + URLs.
        if (r._isNew && !r._deleted) {
          const name = r.party_name.trim();
          if (!name || !r.peer_title.trim()) continue;
          let partyId = r.party_id;
          if (!partyId) {
            const lookup = partyByName.get(name.toLowerCase());
            if (lookup) {
              partyId = lookup;
            } else {
              const created = await createParty({ name });
              partyId = created.id;
              partyByName.set(created.name.toLowerCase(), created.id);
            }
          }
          const newPr = await createPeerReference(topic.id, {
            party_id: partyId,
            peer_title: r.peer_title,
            peer_ring_label: r.peer_ring_label ?? null,
            peer_segment_label: r.peer_segment_label ?? null,
            peer_time_to_mainstream_label:
              r.peer_time_to_mainstream_label ?? null,
            summary: r.summary ?? null,

            urls: r.urls.map((u) => ({
              url: u.url,
              label: u.label,
              display_order: u.display_order,
            })),
          });
          // URLs already created with the peer reference; nothing more to do.
          void newPr;
          continue;
        }
        const orig = originalPeerById.get(r.id);
        if (!orig) continue;
        if (r._deleted) {
          await deletePeerReference(topic.id, r.id);
          continue;
        }
        const fieldsChanged =
          r.peer_title !== orig.peer_title ||
          r.peer_ring_label !== orig.peer_ring_label ||
          r.peer_segment_label !== orig.peer_segment_label ||
          r.peer_time_to_mainstream_label !==
            orig.peer_time_to_mainstream_label ||
          r.summary !== orig.summary ||
          false;
        if (fieldsChanged) {
          await updatePeerReference(topic.id, r.id, {
            peer_title: r.peer_title,
            peer_ring_label: r.peer_ring_label,
            peer_segment_label: r.peer_segment_label,
            peer_time_to_mainstream_label: r.peer_time_to_mainstream_label,
            summary: r.summary,
          });
        }
        // URL diffs
        const origUrls = orig.urls ?? [];
        const finalUrls = r.urls ?? [];
        const origUrlIds = new Set(origUrls.map((u) => u.id));
        const finalUrlIds = new Set(
          finalUrls.filter((u) => !u.id.startsWith("__new_")).map((u) => u.id),
        );
        for (const u of origUrls) {
          if (!finalUrlIds.has(u.id)) {
            await removeUrlFromPeerReference(topic.id, r.id, u.id).catch(
              () => undefined,
            );
          }
        }
        for (const u of finalUrls) {
          if (u.id.startsWith("__new_") || !origUrlIds.has(u.id)) {
            await addUrlToPeerReference(topic.id, r.id, {
              url: u.url,
              label: u.label,
              display_order: u.display_order,
            }).catch(() => undefined);
          }
        }
      }

      // 7) Relations — remove deleted edges, create new ones
      for (const r of editRelations) {
        if (r._deleted && r.id) {
          await deleteRelation(r.id).catch(() => undefined);
        }
      }
      for (const r of editRelations) {
        if (r._new && !r._deleted) {
          await createRelation(r.from_topic_id, r.to_topic_id, r.relation_type);
        }
      }

      await refetch();
      setMode("view");
      onAfterSave?.();
    } catch (e: unknown) {
      setSaveError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  const title = editing
    ? titleEdit
    : ((nested?.topic?.["canonical_name"] as string | undefined) ??
      topic?.canonical_name ??
      "Topic detail");
  const persistedHeroImageId =
    (nested?.technology?.["hero_image_id"] as string | null | undefined) ??
    null;
  const heroImageId = pendingHeroImageId ?? persistedHeroImageId;
  const entry = radarContext?.entry;
  const ring = entry
    ? radarContext?.data.rings.find((r) => r.name === entry.ring)
    : null;
  const segment = entry
    ? radarContext?.data.segments.find((s) => s.id === entry.segment_id)
    : null;

  const headerFieldStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: "var(--space-2)",
    fontSize: "var(--font-size-sm)",
    color: "var(--neutral-ink-muted)",
  };

  const peerRefsContent = useMemo(
    () =>
      editing ? (
        <PeerReferenceEditPanel
          refs={editPeerRefs}
          onChange={setEditPeerRefs}
          partyOptions={partyOptions}
        />
      ) : null,
    [editing, editPeerRefs, partyOptions],
  );

  const inlineEditProps = useMemo(
    () =>
      editing
        ? {
            values: editForm,
            onChange: (patch: Partial<InlineEditForm>) =>
              setEditForm((f) => ({ ...f, ...patch })),
            publicationLinks: editPublicationLinks,
            onPublicationLinksChange: setEditPublicationLinks,
            peerRefsContent,
            peopleEditor: topic
              ? {
                  topicId: topic.id,
                  persons: nested?.persons ?? [],
                  onChange: refetch,
                }
              : undefined,
            groupEditor: topic ? (
              <GroupEditor
                topicId={topic.id}
                groupOptions={groupOptions.filter((g) => g.id !== topic.id)}
                parentId={editParentId}
                onParentChange={setEditParentId}
              />
            ) : undefined,
            relationsEditor:
              topic && radarContext ? (
                <RelationsEditor
                  topicId={topic.id}
                  relations={editRelations}
                  onRelationsChange={setEditRelations}
                  entries={radarContext.data.entries}
                  newRelType={newRelType}
                  newRelTarget={newRelTarget}
                  onNewRelType={setNewRelType}
                  onNewRelTarget={setNewRelTarget}
                />
              ) : undefined,
          }
        : undefined,
    [
      editing,
      editForm,
      editPublicationLinks,
      peerRefsContent,
      topic,
      nested,
      refetch,
      groupOptions,
      editParentId,
      editRelations,
      radarContext,
      newRelType,
      newRelTarget,
    ],
  );

  return (
    <Modal open={open} onClose={onClose} title={title} size="full" hideHeader>
      {loading && (
        <div className="nd-empty" style={{ fontFamily: "var(--font-family)" }}>
          Loading…
        </div>
      )}
      {error && !loading && (
        <div
          className="nd-empty"
          style={{
            color: "var(--color-danger-text)",
            fontFamily: "var(--font-family)",
          }}
        >
          {error}
        </div>
      )}
      {!loading && !error && topic && nested && (
        <>
          <div style={{ position: "relative", flexShrink: 0 }}>
            <HeroImage heroImageId={heroImageId} altText={title} height={260} />
            {editing && (
              <div
                style={{
                  position: "absolute",
                  bottom: 14,
                  left: 14,
                  zIndex: 1,
                  display: "flex",
                  alignItems: "center",
                  gap: "var(--space-2)",
                }}
              >
                <button
                  type="button"
                  className="nd-float-btn"
                  onClick={() => setCropperOpen(true)}
                >
                  <Icon name="image" size={14} />
                  Replace image
                </button>
                {pendingHeroImageId && (
                  <span
                    className="nd-float-btn"
                    style={{ cursor: "default" }}
                    role="status"
                  >
                    <Icon
                      name="check"
                      size={14}
                      style={{ color: "var(--data-mark-success)" }}
                    />
                    New image ready, save to apply
                  </span>
                )}
              </div>
            )}
            <div
              style={{
                position: "absolute",
                top: 14,
                right: 14,
                display: "flex",
                gap: "6px",
                // Above the in-modal help drawer (zIndex 5) so Save / Cancel /
                // Close / Help stay reachable while help is open.
                zIndex: 20,
              }}
            >
              {!editing ? (
                isWriter ? (
                  <button
                    type="button"
                    className="nd-float-btn"
                    onClick={() => setMode("edit")}
                  >
                    <Icon name="edit" size={14} />
                    Edit
                  </button>
                ) : null
              ) : (
                <>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleInlineSave}
                    disabled={saving}
                    style={{
                      boxShadow: "var(--shadow-float)",
                      cursor: saving ? "wait" : "pointer",
                    }}
                  >
                    {saving ? "Saving…" : "Save"}
                  </Button>
                  <button
                    type="button"
                    className="nd-float-btn"
                    onClick={() => {
                      setEditForm(
                        formFromDetail(nested.factsheet, nested.assessment),
                      );
                      setTitleEdit(
                        (nested.topic?.["canonical_name"] as
                          | string
                          | undefined) ?? topic.canonical_name,
                      );
                      setEditRing((topic.current_ring as Ring) ?? "");
                      setEditSegmentId(topic.current_segment_id ?? "");
                      setEditRegistry(topic.registry_status as RegistryStatus);
                      setEditIsPublic(!topic.not_for_external_publication);
                      setEditAliases(
                        nested.aliases.map((a) => ({
                          id: (a.id as string | undefined) ?? undefined,
                          name: a.alias_name,
                          source:
                            (a as { source?: string | null }).source ?? null,
                        })),
                      );
                      setRemovedAliasIds([]);
                      setEditPeerRefs(peerRefs.map(peerRefToEditable));
                      setPendingHeroImageId(null);
                      setCropperOpen(false);
                      setEditPublicationLinks(
                        parsePublicationLinks(
                          nested.factsheet?.publication_links,
                        ),
                      );
                      setSaveError(null);
                      setMode("view");
                    }}
                  >
                    Cancel
                  </button>
                </>
              )}
              <button
                type="button"
                className="nd-float-btn"
                onClick={() => setHelpOpen((v) => !v)}
                aria-pressed={helpOpen}
                aria-label="Toggle field help"
                title="What can I edit here?"
                style={
                  helpOpen
                    ? {
                        borderColor: "var(--brand-primary)",
                        background: "var(--brand-primary-soft)",
                      }
                    : undefined
                }
              >
                <Icon name="help" size={14} />
                Help
              </button>
              <button
                className="nd-float-btn"
                onClick={onClose}
                aria-label="Close modal"
                style={{
                  width: "var(--control-sm)",
                  padding: 0,
                  justifyContent: "center",
                }}
              >
                <Icon name="close" />
              </button>
            </div>
          </div>

          <div
            style={{
              background: "var(--neutral-page)",
              color: "var(--neutral-ink)",
              padding: "var(--space-5) var(--space-8) var(--space-4)",
              flexShrink: 0,
              borderBottom: "1px solid var(--neutral-hairline)",
              fontFamily: "var(--font-family)",
            }}
          >
            {editing ? (
              <input
                type="text"
                className="nd-input"
                value={titleEdit}
                onChange={(e) => setTitleEdit(e.target.value)}
                aria-label="Topic title"
                title="One language, Title Case, singular. Use the acronym or the expansion, not both; put the other in Aliases. No vendor names, and avoid Advanced/Smart/New as the distinguishing word."
                style={{
                  width: "100%",
                  height: 44,
                  marginBottom: "var(--space-3)",
                  fontSize: "var(--font-size-2xl)",
                  fontWeight: "var(--font-weight-semibold)",
                }}
              />
            ) : (
              <h2
                style={{
                  margin: 0,
                  marginBottom: "var(--space-2)",
                  fontSize: "var(--font-size-2xl)",
                  fontWeight: "var(--font-weight-semibold)",
                  lineHeight: 1.2,
                  letterSpacing: "-0.012em",
                  color: "var(--neutral-ink)",
                }}
              >
                {title}
              </h2>
            )}

            {editing ? (
              <>
                <div
                  style={{
                    display: "flex",
                    gap: "var(--space-2) var(--space-4)",
                    flexWrap: "wrap",
                    marginBottom: "var(--space-3)",
                  }}
                >
                  <label style={headerFieldStyle}>
                    Ring
                    <select
                      className="nd-input"
                      value={editRing}
                      onChange={(e) => {
                        const next = e.target.value as Ring | "";
                        setEditRing(next);
                        // Picking a ring implies On Radar.
                        if (next && editRegistry !== "On Radar") {
                          setEditRegistry("On Radar");
                        }
                      }}
                      aria-label="Ring"
                    >
                      <option value="">None</option>
                      {RING_OPTIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={headerFieldStyle}>
                    Segment
                    <select
                      className="nd-input"
                      value={editSegmentId}
                      onChange={(e) => setEditSegmentId(e.target.value)}
                      aria-label="Segment"
                    >
                      <option value="">None</option>
                      {allSegments.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={headerFieldStyle}>
                    Registry
                    <select
                      className="nd-input"
                      value={editRegistry}
                      onChange={(e) => {
                        const next = e.target.value as RegistryStatus;
                        if (next === editRegistry) return;
                        const currentStatus =
                          topic.registry_status as RegistryStatus;
                        const transition = getValidTransitions(
                          currentStatus,
                        ).find((t) => t.to === next);
                        if (transition?.requiresRing) {
                          setPendingTransition({
                            to: next,
                            requiresRing: true,
                          });
                          return;
                        }
                        setEditRegistry(next);
                        if (next !== "On Radar" && editRing) {
                          setEditRing("");
                        }
                      }}
                      aria-label="Registry status"
                    >
                      {REGISTRY_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label
                    style={{ ...headerFieldStyle, cursor: "pointer" }}
                    title="Public topics appear on the public radar AND in cycle deliverables (radar.json, summary, detailed report, delta document). Private topics are hidden from anonymous readers in every surface; sign in to see them."
                  >
                    Visibility
                    <button
                      type="button"
                      role="switch"
                      aria-checked={editIsPublic}
                      className="nd-choice"
                      onClick={() => setEditIsPublic((v) => !v)}
                    >
                      <Icon name={editIsPublic ? "globe" : "lock"} size={14} />
                      {editIsPublic ? "Public" : "Private"}
                    </button>
                  </label>
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    marginBottom: "var(--space-2)",
                    fontSize: "var(--font-size-sm)",
                    color: "var(--neutral-ink-muted)",
                  }}
                >
                  <span>Slug</span>
                  <code className="nd-mono">{topic.slug}</code>
                </div>
                <div
                  style={{
                    display: "flex",
                    gap: 6,
                    flexWrap: "wrap",
                    alignItems: "center",
                  }}
                >
                  <span
                    style={{
                      fontSize: "var(--font-size-sm)",
                      color: "var(--neutral-ink-muted)",
                    }}
                  >
                    Aliases
                  </span>
                  {editAliases.map((a, idx) => (
                    <span
                      key={`${a.id ?? "new"}-${idx}`}
                      className="nd-tag"
                      style={{ paddingRight: 2 }}
                    >
                      {a.name}
                      {a.source && (
                        <span
                          style={{ color: "var(--neutral-ink-muted)" }}
                          title={`Source: ${a.source}`}
                        >
                          ({a.source})
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditAliases((cur) =>
                            cur.filter((_, i) => i !== idx),
                          );
                          if (a.id)
                            setRemovedAliasIds((cur) => [...cur, a.id!]);
                        }}
                        aria-label={`Remove alias ${a.name}`}
                        className="nd-icon-btn nd-icon-btn--bare"
                        style={{ width: 18, height: 18 }}
                      >
                        <Icon name="close" size={12} />
                      </button>
                    </span>
                  ))}
                  <input
                    type="text"
                    className="nd-input"
                    value={newAliasInput}
                    onChange={(e) => setNewAliasInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && newAliasInput.trim()) {
                        e.preventDefault();
                        setEditAliases((cur) => [
                          ...cur,
                          { name: newAliasInput.trim() },
                        ]);
                        setNewAliasInput("");
                      }
                    }}
                    placeholder="Add alias"
                    aria-label="Add alias"
                    style={{ width: 140, height: 26 }}
                  />
                </div>
              </>
            ) : (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "var(--space-1) var(--space-4)",
                    flexWrap: "wrap",
                  }}
                >
                  {ring ? (
                    <RingBadge ring={ring.name} />
                  ) : (
                    <span className="nd-status" data-tone="quiet">
                      {topic.registry_status}
                    </span>
                  )}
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
                  {entry?.movement && entry.movement !== "unchanged" && (
                    <MovementIndicator
                      movement={entry.movement}
                      showLabel
                      style={{ fontSize: "var(--font-size-sm)", gap: 4 }}
                    />
                  )}
                  {topic.not_for_external_publication && (
                    <span
                      title="Hidden from anonymous readers"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: "var(--font-size-sm)",
                        color: "var(--neutral-ink-muted)",
                      }}
                    >
                      <Icon name="lock" size={14} />
                      Private
                    </span>
                  )}
                </div>
                {(() => {
                  // Compare against whatever title is currently rendered in
                  // the header: when editing, that's `titleEdit`, not the
                  // original canonical_name.
                  const titleForExclude = editing
                    ? titleEdit
                    : ((nested.topic?.["canonical_name"] as
                        | string
                        | undefined) ?? topic.canonical_name);
                  const excluded = normaliseAlias(titleForExclude);
                  const seen = new Set<string>();
                  const shown = nested.aliases.filter((a) => {
                    const n = normaliseAlias(a.alias_name);
                    if (!n || n === excluded || seen.has(n)) return false;
                    seen.add(n);
                    return true;
                  });
                  if (shown.length === 0) return null;
                  return (
                    <div
                      style={{
                        display: "flex",
                        gap: "6px",
                        flexWrap: "wrap",
                        marginTop: "var(--space-2)",
                      }}
                    >
                      {shown.map((a) => (
                        <span key={a.alias_name} className="nd-tag">
                          {a.alias_name}
                        </span>
                      ))}
                    </div>
                  );
                })()}
              </>
            )}
            {saveError && (
              <div
                role="alert"
                className="nd-banner"
                data-tone="error"
                style={{ margin: "var(--space-3) 0 0" }}
              >
                <Icon name="warning" />
                <span className="nd-banner__text">{saveError}</span>
              </div>
            )}
          </div>

          <div
            style={{
              padding: "var(--space-6) var(--space-8)",
              maxWidth: "1400px",
              margin: "0 auto",
              fontFamily: "var(--font-family)",
            }}
          >
            {editing && factsheets.length > 1 && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "var(--space-2) var(--space-3)",
                  marginBottom: "var(--space-5)",
                  fontSize: "var(--font-size-sm)",
                }}
              >
                <label htmlFor="factsheet-version" className="nd-label">
                  Factsheet version
                </label>
                <select
                  id="factsheet-version"
                  className="nd-input"
                  value={viewingVersion ?? 0}
                  onChange={(e) =>
                    void handleVersionChange(Number(e.target.value))
                  }
                >
                  <option value={0}>
                    Current (v{factsheets[factsheets.length - 1]?.version ?? 1})
                  </option>
                  {[...factsheets]
                    .reverse()
                    .slice(1)
                    .map((fs) => (
                      <option key={fs.id} value={fs.version}>
                        v{fs.version}, {fs.last_updated}
                      </option>
                    ))}
                </select>
                {viewingVersion !== null && (
                  <span style={{ color: "var(--neutral-ink-muted)" }}>
                    Viewing historical version. Saving creates a new current
                    version.
                  </span>
                )}
                {versionLoadError && (
                  <span style={{ color: "var(--color-danger-text)" }}>
                    {versionLoadError}
                  </span>
                )}
              </div>
            )}
            <TopicView
              detail={nested}
              radarContext={radarContext}
              showHeaderBadges={false}
              showHeroImage={false}
              layout="two-column"
              inlineEdit={inlineEditProps}
              movements={
                movements.length > 0
                  ? (movements as unknown as typeof nested.recent_events)
                  : nested.recent_events
              }
            />
          </div>
        </>
      )}
      {helpOpen && (
        <aside
          role="dialog"
          aria-label="Field help"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            width: "min(420px, 100%)",
            backgroundColor: "var(--surface-float)",
            borderLeft: "1px solid var(--neutral-hairline)",
            boxShadow: "var(--shadow-float)",
            display: "flex",
            flexDirection: "column",
            zIndex: 5,
            animation: "modal-help-slide-in 160ms ease-out",
          }}
        >
          <header
            style={{
              display: "flex",
              alignItems: "flex-end",
              minHeight: 60,
              // Leave room at the top for the modal's floating action buttons
              // (Save / Cancel / Close / Help), which render above this drawer.
              padding: "56px var(--space-5) var(--space-3)",
              borderBottom: "1px solid var(--neutral-hairline)",
              flexShrink: 0,
            }}
          >
            <h2 className="nd-section-title">Editing a technology</h2>
          </header>
          <div
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "var(--space-5)",
            }}
          >
            <HelpMarkdown source={loadHelpContent("edit-technology")} />
          </div>
          <style>{`
            @keyframes modal-help-slide-in {
              from { transform: translateX(100%); }
              to { transform: translateX(0); }
            }
          `}</style>
        </aside>
      )}
      {pendingTransition && (
        <RingPlacementDialog
          technologyId={topic?.technology_id ?? null}
          segments={allSegments}
          requireSegment={false}
          currentSegmentId={topic?.current_segment_id ?? null}
          onConfirm={(ring, segmentId, rationale) => {
            setEditRegistry(pendingTransition.to);
            if (pendingTransition.requiresRing) {
              setEditRing(ring);
              if (segmentId) setEditSegmentId(segmentId);
            } else if (pendingTransition.to !== "On Radar") {
              setEditRing("");
            }
            setTransitionRationale(rationale || null);
            setPendingTransition(null);
          }}
          onCancel={() => setPendingTransition(null)}
        />
      )}
      <Modal
        open={cropperOpen}
        onClose={() => setCropperOpen(false)}
        title="Crop hero image"
      >
        <div style={{ padding: "var(--space-4)" }}>
          <MediaUploader
            onUploaded={(asset) => {
              setPendingHeroImageId(asset.id);
              setCropperOpen(false);
            }}
            onCancel={() => setCropperOpen(false)}
          />
        </div>
      </Modal>
    </Modal>
  );
}

function GroupEditor({
  groupOptions,
  parentId,
  onParentChange,
}: {
  topicId: string;
  groupOptions: ParentOption[];
  parentId: string;
  onParentChange: (v: string) => void;
}) {
  return (
    <section className={css.section}>
      <h3 className={css.heading}>Part of</h3>
      <select
        className="nd-input"
        value={parentId}
        onChange={(e) => onParentChange(e.target.value)}
        style={{ width: "100%", maxWidth: 360 }}
        aria-label="Parent group"
      >
        <ParentOptionGroups options={groupOptions} />
      </select>
    </section>
  );
}

const RELATION_TARGET_LIST_ID = "relation-target-options";

function RelationsEditor({
  topicId,
  relations,
  onRelationsChange,
  entries,
  newRelType,
  newRelTarget,
  onNewRelType,
  onNewRelTarget,
}: {
  topicId: string;
  relations: EditRelation[];
  onRelationsChange: React.Dispatch<React.SetStateAction<EditRelation[]>>;
  entries: RadarEntry[];
  newRelType: string;
  newRelTarget: string;
  onNewRelType: (v: string) => void;
  onNewRelTarget: (v: string) => void;
}) {
  const nameById = new Map(entries.map((e) => [e.topic_id, e.canonical_name]));
  const idByName = new Map(entries.map((e) => [e.canonical_name, e.topic_id]));
  const targetOptions = entries
    .filter((e) => e.topic_id !== topicId)
    .slice()
    .sort((a, b) => a.canonical_name.localeCompare(b.canonical_name));
  const visible = relations.filter((r) => !r._deleted);
  const resolvedTargetId = idByName.get(newRelTarget.trim());
  const canAdd = !!resolvedTargetId && resolvedTargetId !== topicId;

  function addRelation() {
    if (!resolvedTargetId || resolvedTargetId === topicId) return;
    onRelationsChange((cur) => {
      const exists = cur.some(
        (r) =>
          !r._deleted &&
          r.from_topic_id === topicId &&
          r.to_topic_id === resolvedTargetId &&
          r.relation_type === newRelType,
      );
      if (exists) return cur;
      return [
        ...cur,
        {
          from_topic_id: topicId,
          to_topic_id: resolvedTargetId,
          relation_type: newRelType,
          _new: true,
        },
      ];
    });
    onNewRelTarget("");
  }

  function removeRelation(target: EditRelation) {
    onRelationsChange((cur) =>
      cur.flatMap((r) =>
        r === target ? (r._new ? [] : [{ ...r, _deleted: true }]) : [r],
      ),
    );
  }

  return (
    <section className={css.section}>
      <h3 className={css.heading}>Relations</h3>
      {visible.length > 0 && (
        <ul className={css.rows} style={{ marginBottom: "var(--space-2)" }}>
          {visible.map((r, i) => {
            const outgoing = r.from_topic_id === topicId;
            const otherId = outgoing ? r.to_topic_id : r.from_topic_id;
            const otherName = nameById.get(otherId) ?? "(unknown)";
            const typeLabel =
              RELATION_TYPE_LABELS[r.relation_type] ?? r.relation_type;
            return (
              <li
                key={r.id ?? `new-${i}`}
                className={css.row}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "var(--space-2)",
                  padding: "var(--space-1) 0",
                }}
              >
                <span
                  title={outgoing ? "outgoing" : "incoming"}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    color: "var(--neutral-ink-muted)",
                  }}
                >
                  <Icon
                    name={outgoing ? "arrow-right" : "arrow-left"}
                    size={12}
                    label={outgoing ? "Outgoing" : "Incoming"}
                  />
                  {typeLabel}:
                </span>
                <span style={{ fontWeight: "var(--font-weight-medium)" }}>
                  {otherName}
                </span>
                {r._new && <span className={css.rowMeta}>(new)</span>}
                <button
                  type="button"
                  onClick={() => removeRelation(r)}
                  aria-label={`Remove relation to ${otherName}`}
                  className={`nd-icon-btn nd-icon-btn--bare ${css.removeBtn}`}
                  style={{ marginLeft: "auto" }}
                >
                  <Icon name="close" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div
        style={{
          display: "flex",
          gap: 6,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <select
          className="nd-input"
          value={newRelType}
          onChange={(e) => onNewRelType(e.target.value)}
          aria-label="Relation type"
        >
          {RELATION_TYPE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <input
          className="nd-input"
          list={RELATION_TARGET_LIST_ID}
          value={newRelTarget}
          onChange={(e) => onNewRelTarget(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && canAdd) {
              e.preventDefault();
              addRelation();
            }
          }}
          placeholder="Type a technology…"
          aria-label="Relation target"
          style={{ minWidth: 200, flex: 1 }}
        />
        <datalist id={RELATION_TARGET_LIST_ID}>
          {targetOptions.map((e) => (
            <option key={e.topic_id} value={e.canonical_name} />
          ))}
        </datalist>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={addRelation}
          disabled={!canAdd}
        >
          Add
        </Button>
      </div>
    </section>
  );
}
