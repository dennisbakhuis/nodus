import { useEffect, useRef, useState } from "react";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import { isHttpUrl } from "../shared/safeUrl";

type PeerReferenceUrl = {
  id: string;
  url: string;
  label: string | null;
  display_order: number;
};

type PeerReferenceSummary = {
  id: string;
  topic_id: string;
  party_id: string;
  party_name: string;
  party_slug: string;
  peer_title: string;
  peer_ring_label: string | null;
  peer_segment_label: string | null;
  summary: string | null;
  urls?: PeerReferenceUrl[];
};

type Props = {
  references: PeerReferenceSummary[];
};

const sectionHeadingStyle: React.CSSProperties = {
  margin: 0,
  fontSize: "var(--type-body)",
  fontWeight: "var(--font-weight-semibold)",
  lineHeight: "var(--line-height-tight)",
  color: "var(--neutral-ink)",
};

function PeerReferenceCard({ reference }: { reference: PeerReferenceSummary }) {
  const partyName = reference.party_name?.trim() || "Unknown peer";
  const sortedUrls = [...(reference.urls ?? [])].sort(
    (a, b) => a.display_order - b.display_order,
  );
  const primaryUrl = sortedUrls[0];
  const secondaryUrls = sortedUrls.slice(1);

  return (
    <article
      style={{
        paddingTop: "var(--space-3)",
        borderTop: "1px solid var(--neutral-hairline)",
        minWidth: 0,
      }}
      data-testid="peer-reference-card"
    >
      <div className="nd-label" data-testid="peer-party-name">
        {partyName}
      </div>
      <div
        style={{
          fontSize: "var(--type-body)",
          fontWeight: "var(--font-weight-semibold)",
          color: "var(--neutral-ink)",
          marginBottom: "var(--space-2)",
          lineHeight: 1.3,
        }}
        data-testid="peer-title"
      >
        {reference.peer_title}
      </div>

      {(reference.peer_ring_label ?? reference.peer_segment_label) && (
        <div
          style={{
            display: "flex",
            gap: "var(--space-1)",
            flexWrap: "wrap",
            marginBottom: "var(--space-2)",
          }}
        >
          {reference.peer_ring_label && (
            <span className="nd-tag" data-testid="peer-ring-label">
              {reference.peer_ring_label}
            </span>
          )}
          {reference.peer_segment_label && (
            <span className="nd-tag" data-testid="peer-segment-label">
              {reference.peer_segment_label}
            </span>
          )}
        </div>
      )}

      {reference.summary && (
        <p
          style={{
            margin: "0 0 var(--space-2) 0",
            fontSize: "var(--font-size-sm)",
            color: "var(--neutral-ink-muted)",
            lineHeight: 1.5,
          }}
          data-testid="peer-summary"
        >
          {reference.summary}
        </p>
      )}

      {primaryUrl && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "var(--space-1) var(--space-4)",
          }}
        >
          {isHttpUrl(primaryUrl.url) ? (
            <a
              href={primaryUrl.url}
              target="_blank"
              rel="noopener noreferrer"
              className="nd-action"
              data-testid="peer-primary-url"
            >
              {primaryUrl.label ?? `View on ${partyName}`}
              <Icon name="external-link" size={12} />
            </a>
          ) : (
            <span data-testid="peer-primary-url-text">
              {primaryUrl.label ?? primaryUrl.url}
            </span>
          )}
          {secondaryUrls.map((u) =>
            isHttpUrl(u.url) ? (
              <a
                key={u.id}
                href={u.url}
                target="_blank"
                rel="noopener noreferrer"
                className="nd-action"
                data-testid="peer-secondary-url"
              >
                {u.label ?? u.url}
              </a>
            ) : (
              <span key={u.id} data-testid="peer-secondary-url-text">
                {u.label ?? u.url}
              </span>
            ),
          )}
        </div>
      )}
    </article>
  );
}

export function PeerReferencePanel({ references }: Props) {
  if (references.length === 0) {
    return null;
  }

  return (
    <section
      style={{ marginBottom: "var(--space-6)" }}
      data-testid="peer-reference-panel"
    >
      <h3 style={{ ...sectionHeadingStyle, margin: "0 0 var(--space-3) 0" }}>
        Peer references ({references.length})
      </h3>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          gap: "var(--space-4) var(--space-6)",
          alignItems: "start",
        }}
      >
        {references.map((ref) => (
          <PeerReferenceCard key={ref.id} reference={ref} />
        ))}
      </div>
    </section>
  );
}

export type EditablePeerRef = {
  id: string;
  party_id: string;
  party_name: string;
  peer_title: string;
  peer_ring_label: string | null;
  peer_segment_label: string | null;
  peer_time_to_mainstream_label: string | null;
  summary: string | null;
  urls: {
    id: string;
    url: string;
    label: string | null;
    display_order: number;
  }[];
  _newUrl?: { url: string; label: string };
  _deleted?: boolean;
  /** Marker for cards staged for creation (not yet POSTed). id starts with `__newref_` */
  _isNew?: boolean;
};

export type PartyOption = { id: string; name: string };

const _editInputStyle: React.CSSProperties = {
  width: "100%",
  marginBottom: 4,
};
const _editTextareaStyle: React.CSSProperties = {
  ..._editInputStyle,
  minHeight: 80,
};
const _editLabelStyle: React.CSSProperties = {
  display: "block",
  fontSize: "var(--font-size-xs)",
  color: "var(--neutral-ink-muted)",
};

export function PeerReferenceEditPanel({
  refs,
  onChange,
  partyOptions,
}: {
  refs: EditablePeerRef[];
  onChange: (next: EditablePeerRef[]) => void;
  partyOptions: PartyOption[];
}) {
  const updateRef = (id: string, patch: Partial<EditablePeerRef>) =>
    onChange(refs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const addNewRef = () => {
    const id = `__newref_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    onChange([
      ...refs,
      {
        id,
        party_id: "",
        party_name: "",
        peer_title: "",
        peer_ring_label: null,
        peer_segment_label: null,
        peer_time_to_mainstream_label: null,
        summary: null,
        urls: [],
        _newUrl: { url: "", label: "" },
        _isNew: true,
      },
    ]);
  };
  const stagePushUrl = (id: string) => {
    const r = refs.find((x) => x.id === id);
    if (!r?._newUrl?.url.trim()) return;
    const next: EditablePeerRef["urls"] = [
      ...r.urls,
      {
        id: `__new_${Date.now()}_${Math.random()}`,
        url: r._newUrl.url.trim(),
        label: r._newUrl.label.trim() || null,
        display_order: (r.urls[r.urls.length - 1]?.display_order ?? -1) + 1,
      },
    ];
    updateRef(id, { urls: next, _newUrl: { url: "", label: "" } });
  };
  const removeUrl = (id: string, urlId: string) => {
    const r = refs.find((x) => x.id === id);
    if (!r) return;
    updateRef(id, { urls: r.urls.filter((u) => u.id !== urlId) });
  };

  const visible = refs.filter((r) => !r._deleted);

  return (
    <section style={{ marginBottom: "var(--space-6)" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "var(--space-3)",
          gap: 8,
        }}
      >
        <h3 style={sectionHeadingStyle}>Peer references ({visible.length})</h3>
        <Button type="button" variant="secondary" size="sm" onClick={addNewRef}>
          <Icon name="plus" size={14} />
          Add peer reference
        </Button>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
          gap: "var(--space-3)",
          alignItems: "start",
        }}
      >
        {visible.map((r) => (
          <article
            key={r.id}
            className="nd-card"
            style={{ padding: "var(--space-3)" }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 6,
                marginBottom: 6,
              }}
            >
              <div style={{ flex: 1 }}>
                <label style={_editLabelStyle}>Party</label>
                <PartyCombobox
                  value={r.party_name}
                  options={partyOptions}
                  onChange={(name, partyId) =>
                    updateRef(r.id, {
                      party_name: name,
                      party_id: partyId ?? "",
                    })
                  }
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  r._isNew
                    ? onChange(refs.filter((x) => x.id !== r.id))
                    : updateRef(r.id, { _deleted: true })
                }
                aria-label="Delete peer reference"
                className="nd-action"
                style={{
                  color: "var(--color-danger-text)",
                  alignSelf: "flex-end",
                  minHeight: "var(--control-sm)",
                  marginBottom: 4,
                }}
              >
                <Icon name="delete" size={14} />
                Delete
              </button>
            </div>
            <label style={_editLabelStyle}>Peer title</label>
            <input
              type="text"
              className="nd-input"
              value={r.peer_title}
              onChange={(e) => updateRef(r.id, { peer_title: e.target.value })}
              style={_editInputStyle}
            />
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 6,
              }}
            >
              <div>
                <label style={_editLabelStyle}>Ring label</label>
                <input
                  type="text"
                  className="nd-input"
                  value={r.peer_ring_label ?? ""}
                  onChange={(e) =>
                    updateRef(r.id, { peer_ring_label: e.target.value || null })
                  }
                  style={_editInputStyle}
                />
              </div>
              <div>
                <label style={_editLabelStyle}>Segment label</label>
                <input
                  type="text"
                  className="nd-input"
                  value={r.peer_segment_label ?? ""}
                  onChange={(e) =>
                    updateRef(r.id, {
                      peer_segment_label: e.target.value || null,
                    })
                  }
                  style={_editInputStyle}
                />
              </div>
            </div>
            <label style={_editLabelStyle}>Time to mainstream label</label>
            <input
              type="text"
              className="nd-input"
              value={r.peer_time_to_mainstream_label ?? ""}
              onChange={(e) =>
                updateRef(r.id, {
                  peer_time_to_mainstream_label: e.target.value || null,
                })
              }
              style={_editInputStyle}
            />
            <label style={_editLabelStyle}>Summary</label>
            <textarea
              className="nd-input"
              value={r.summary ?? ""}
              onChange={(e) =>
                updateRef(r.id, { summary: e.target.value || null })
              }
              style={_editTextareaStyle}
            />
            <div style={{ marginTop: 8 }}>
              <div style={{ ..._editLabelStyle, marginBottom: 4 }}>URLs</div>
              {r.urls.length === 0 && (
                <div
                  style={{
                    fontSize: "var(--font-size-xs)",
                    color: "var(--neutral-ink-muted)",
                  }}
                >
                  No URLs yet
                </div>
              )}
              {r.urls.map((u) => (
                <div
                  key={u.id}
                  style={{
                    display: "flex",
                    gap: 4,
                    alignItems: "center",
                    marginBottom: 4,
                  }}
                >
                  <span
                    style={{
                      flex: 1,
                      fontSize: "var(--font-size-xs)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      color: "var(--neutral-ink)",
                    }}
                    title={u.url}
                  >
                    {u.label ? `${u.label}: ` : ""}
                    {u.url}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeUrl(r.id, u.id)}
                    aria-label="Remove URL"
                    className="nd-icon-btn nd-icon-btn--bare"
                    style={{ width: 24, height: 24 }}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              ))}
              <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
                <input
                  type="text"
                  className="nd-input"
                  placeholder="https://…"
                  value={r._newUrl?.url ?? ""}
                  onChange={(e) =>
                    updateRef(r.id, {
                      _newUrl: {
                        url: e.target.value,
                        label: r._newUrl?.label ?? "",
                      },
                    })
                  }
                  style={{ ..._editInputStyle, flex: 2, marginBottom: 0 }}
                />
                <input
                  type="text"
                  className="nd-input"
                  placeholder="label"
                  value={r._newUrl?.label ?? ""}
                  onChange={(e) =>
                    updateRef(r.id, {
                      _newUrl: {
                        url: r._newUrl?.url ?? "",
                        label: e.target.value,
                      },
                    })
                  }
                  style={{ ..._editInputStyle, flex: 1, marginBottom: 0 }}
                />
                <button
                  type="button"
                  onClick={() => stagePushUrl(r.id)}
                  aria-label="Add URL"
                  className="nd-icon-btn"
                >
                  <Icon name="plus" size={14} />
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function PartyCombobox({
  value,
  options,
  onChange,
}: {
  value: string;
  options: PartyOption[];
  onChange: (name: string, partyId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);
  const q = value.trim().toLowerCase();
  const filtered = q
    ? options.filter((o) => o.name.toLowerCase().includes(q))
    : options;
  const exact = options.find((o) => o.name.toLowerCase() === q);
  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <input
        type="text"
        value={value}
        onChange={(e) => {
          const name = e.target.value;
          const match = options.find(
            (o) => o.name.toLowerCase() === name.toLowerCase(),
          );
          onChange(name, match ? match.id : null);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder="Type or pick a party (e.g. Hooli)"
        className="nd-input"
        style={_editInputStyle}
      />
      {open && filtered.length + (q && !exact ? 1 : 0) > 0 && (
        <ul
          role="listbox"
          className="nd-menu"
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            right: 0,
            zIndex: 1000,
            margin: 0,
            listStyle: "none",
            maxHeight: 220,
            overflowY: "auto",
          }}
        >
          {filtered.map((p) => (
            <li
              key={p.id}
              role="option"
              aria-selected={p.id === exact?.id}
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(p.name, p.id);
                setOpen(false);
              }}
              className="nd-menu__item"
            >
              {p.name}
            </li>
          ))}
          {q && !exact && (
            <li
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(value, null);
                setOpen(false);
              }}
              className="nd-menu__item"
              style={{ color: "var(--brand-link)" }}
            >
              <Icon name="plus" size={14} />
              Create new party "{value}"
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
