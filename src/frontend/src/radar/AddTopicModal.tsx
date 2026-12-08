import { useEffect, useState } from "react";
import { Modal } from "../shared/Modal";
import { Field } from "../shared/Field";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { ApiError, createTopic } from "../api/client";
import { listTopics } from "../api/topics";
import {
  ParentOptionGroups,
  topicsToParentOptions,
  type ParentOption,
} from "../shared/ParentOptions";
import type { RadarRing, RadarSegment } from "./types";
import type {
  Ring,
  TopicCandidate,
  TopicCreate,
  TopicCreateResponse,
} from "../manage/types";

type Props = {
  open: boolean;
  onClose: () => void;
  onCreated: (resp: TopicCreateResponse) => void;
  onPickExisting: (slug: string) => void;
  segments: RadarSegment[];
  rings: RadarRing[];
};

export function AddTopicModal({
  open,
  onClose,
  onCreated,
  onPickExisting,
  segments,
  rings,
}: Props) {
  const [canonicalName, setCanonicalName] = useState("");
  const [notForExternal, setNotForExternal] = useState(false);
  const [placeOnRadar, setPlaceOnRadar] = useState(false);
  const [ring, setRing] = useState<Ring | "">("");
  const [segmentId, setSegmentId] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [candidates, setCandidates] = useState<TopicCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parentId, setParentId] = useState<string>("");
  const [groupOptions, setGroupOptions] = useState<ParentOption[]>([]);

  useEffect(() => {
    if (!open) {
      setCanonicalName("");
      setNotForExternal(false);
      setPlaceOnRadar(false);
      setRing("");
      setSegmentId("");
      setSubmitting(false);
      setCandidates(null);
      setError(null);
      setParentId("");
      return;
    }
    let cancelled = false;
    // Any technology can be a parent group — offer all topics, not just the
    // ones already in the hierarchy.
    listTopics({ limit: 200 })
      .then((tops) => {
        if (!cancelled) setGroupOptions(topicsToParentOptions(tops));
      })
      .catch(() => {
        /* grouping is optional */
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const sortedSegments = [...segments].sort((a, b) => a.order - b.order);
  const sortedRings = [...rings].sort((a, b) => a.order - b.order);

  async function submit(forceCreate: boolean) {
    setError(null);
    const trimmed = canonicalName.trim();
    if (!trimmed) {
      setError("Name is required.");
      return;
    }
    if (placeOnRadar && (!ring || !segmentId)) {
      setError("Pick a ring and a segment to place on the radar.");
      return;
    }
    const payload: TopicCreate = {
      canonical_name: trimmed,
      not_for_external_publication: notForExternal,
      force_create: forceCreate,
      create_technology: placeOnRadar,
      registry_status: placeOnRadar ? "On Radar" : "Backlog",
      current_ring: placeOnRadar ? (ring as Ring) : null,
      current_segment_id: placeOnRadar ? segmentId : null,
      parent_topic_id: parentId || null,
    };
    setSubmitting(true);
    try {
      const resp = await createTopic(payload);
      if (resp.topic) {
        onCreated(resp);
        return;
      }
      if (resp.match_candidates && resp.match_candidates.length > 0) {
        setCandidates(resp.match_candidates);
        return;
      }
      setError("Unexpected empty response from the server.");
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setError(
          "A technology with this name (or an alias) already exists. Search for it on the list, or rename and try again.",
        );
      } else {
        setError(
          e instanceof Error ? e.message : "Failed to create the technology.",
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void submit(false);
  }

  function showFormAgain() {
    setCandidates(null);
    setError(null);
  }

  return (
    <Modal open={open} onClose={onClose} title="Add technology">
      {candidates === null ? (
        <form
          onSubmit={handleFormSubmit}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-4)",
          }}
        >
          <Field
            label="Name"
            required
            helper="One language, Title Case, singular. Use the acronym or the expansion, not both; put the other in Aliases. No vendor names, and avoid Advanced/Smart/New as the distinguishing word."
          >
            {({ id, describedBy, invalid, required }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                aria-required={required}
                autoFocus
                type="text"
                value={canonicalName}
                onChange={(e) => setCanonicalName(e.target.value)}
                placeholder="e.g. Solid State Batteries"
                className="nd-input nd-input--md"
                style={inputStyle}
                disabled={submitting}
              />
            )}
          </Field>

          <label style={checkboxRowStyle}>
            <input
              type="checkbox"
              checked={notForExternal}
              onChange={(e) => setNotForExternal(e.target.checked)}
              disabled={submitting}
            />
            <span>Not for external publication</span>
          </label>

          <label style={checkboxRowStyle}>
            <input
              type="checkbox"
              checked={placeOnRadar}
              onChange={(e) => setPlaceOnRadar(e.target.checked)}
              disabled={submitting}
            />
            <span>Place on radar now (otherwise stays in Backlog)</span>
          </label>

          {groupOptions.length > 0 && (
            <Field label="Parent group (optional)">
              {({ id, describedBy }) => (
                <select
                  id={id}
                  aria-describedby={describedBy}
                  value={parentId}
                  onChange={(e) => setParentId(e.target.value)}
                  className="nd-input nd-input--md"
                  style={inputStyle}
                  disabled={submitting}
                >
                  <ParentOptionGroups options={groupOptions} />
                </select>
              )}
            </Field>
          )}

          {placeOnRadar && (
            <>
              <Field label="Ring" required>
                {({ id, describedBy, invalid, required }) => (
                  <select
                    id={id}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    aria-required={required}
                    value={ring}
                    onChange={(e) => setRing(e.target.value as Ring | "")}
                    className="nd-input nd-input--md"
                    style={inputStyle}
                    disabled={submitting}
                  >
                    <option value="">Pick a ring</option>
                    {sortedRings.map((r) => (
                      <option key={r.id} value={r.name}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>

              <Field label="Segment" required>
                {({ id, describedBy, invalid, required }) => (
                  <select
                    id={id}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    aria-required={required}
                    value={segmentId}
                    onChange={(e) => setSegmentId(e.target.value)}
                    className="nd-input nd-input--md"
                    style={inputStyle}
                    disabled={submitting}
                  >
                    <option value="">Pick a segment</option>
                    {sortedSegments.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </>
          )}

          {error && (
            <div role="alert" className="nd-banner" data-tone="error">
              <Icon name="warning" />
              <span className="nd-banner__text">{error}</span>
            </div>
          )}

          <div className="nd-dialog__actions">
            <Button
              type="button"
              variant="secondary"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting || !canonicalName.trim()}
            >
              {submitting ? "Creating…" : "Create"}
            </Button>
          </div>
        </form>
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-4)",
          }}
        >
          <p style={{ margin: 0, color: "var(--neutral-ink)" }}>
            A few existing entries look similar to{" "}
            <strong>{canonicalName}</strong>. Pick one to open, or create
            anyway.
          </p>
          <ul style={candidateListStyle}>
            {candidates.map((c) => (
              <li key={c.topic.id} style={candidateItemStyle}>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  <span style={{ fontWeight: "var(--font-weight-medium)" }}>
                    {c.topic.canonical_name}
                  </span>
                  <span
                    style={{
                      fontSize: "var(--font-size-sm)",
                      color: "var(--neutral-ink-muted)",
                    }}
                  >
                    similarity {Math.round(c.score * 100)}%
                  </span>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onPickExisting(c.topic.slug)}
                >
                  Use this one
                </Button>
              </li>
            ))}
          </ul>

          {error && (
            <div role="alert" className="nd-banner" data-tone="error">
              <Icon name="warning" />
              <span className="nd-banner__text">{error}</span>
            </div>
          )}

          <div className="nd-dialog__actions">
            <Button type="button" variant="secondary" onClick={showFormAgain}>
              Back
            </Button>
            <Button
              type="button"
              onClick={() => void submit(true)}
              disabled={submitting}
            >
              {submitting ? "Creating…" : "Create anyway"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

const inputStyle: React.CSSProperties = {
  width: "100%",
};

const checkboxRowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
  fontSize: "var(--type-body)",
  color: "var(--neutral-ink)",
  cursor: "pointer",
};

const candidateListStyle: React.CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  maxHeight: 320,
  overflowY: "auto",
  borderTop: "1px solid var(--neutral-hairline)",
};

const candidateItemStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-3)",
  padding: "var(--space-2) 0",
  borderBottom: "1px solid var(--neutral-hairline)",
};
