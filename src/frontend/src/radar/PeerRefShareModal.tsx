import { useEffect, useState } from "react";
import { Modal } from "../shared/Modal";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import type { PeerRefExportSource } from "./dataExport/jsonPeerRef";

type Props = {
  open: boolean;
  initial?: Partial<PeerRefExportSource>;
  onCancel: () => void;
  onConfirm: (source: PeerRefExportSource) => void;
  droppedPrivateCount: number | null;
};

export function PeerRefShareModal({
  open,
  initial,
  onCancel,
  onConfirm,
  droppedPrivateCount,
}: Props) {
  const [partyName, setPartyName] = useState(initial?.party_name ?? "");
  const [partySlug, setPartySlug] = useState(initial?.party_slug ?? "");
  const [partyUrl, setPartyUrl] = useState(initial?.party_url ?? "");
  const [sourceName, setSourceName] = useState(initial?.source_name ?? "");
  const [sourceUrl, setSourceUrl] = useState(initial?.source_url ?? "");

  useEffect(() => {
    if (open) {
      setPartyName(initial?.party_name ?? "");
      setPartySlug(initial?.party_slug ?? "");
      setPartyUrl(initial?.party_url ?? "");
      setSourceName(initial?.source_name ?? "");
      setSourceUrl(initial?.source_url ?? "");
    }
  }, [open, initial]);

  function submit() {
    onConfirm({
      party_name: partyName.trim(),
      party_slug: partySlug.trim() || null,
      party_url: partyUrl.trim() || null,
      source_name: sourceName.trim(),
      source_url: sourceUrl.trim() || null,
    });
  }

  const canSubmit = partyName.trim().length > 0 && sourceName.trim().length > 0;

  return (
    <Modal open={open} onClose={onCancel} title="Share peer reference export">
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-3)",
        }}
      >
        <p
          style={{
            margin: 0,
            fontSize: "var(--font-size-sm)",
            color: "var(--neutral-ink-muted)",
          }}
        >
          Identify the organisation this export will appear as on another Nodus
          radar. Private topics are excluded automatically.
        </p>
        {droppedPrivateCount != null && droppedPrivateCount > 0 && (
          <div
            className="nd-banner"
            data-tone="warning"
            style={{ marginBottom: 0 }}
          >
            <Icon name="warning" />
            <span className="nd-banner__text">
              {droppedPrivateCount} topic
              {droppedPrivateCount === 1 ? "" : "s"} flagged
              not_for_external_publication will be omitted.
            </span>
          </div>
        )}
        <Field label="Organisation name *">
          <input
            type="text"
            className="nd-input"
            value={partyName}
            onChange={(e) => setPartyName(e.target.value)}
            placeholder="Acme Co"
          />
        </Field>
        <Field label="Slug">
          <input
            type="text"
            className="nd-input"
            value={partySlug}
            onChange={(e) => setPartySlug(e.target.value)}
            placeholder="acme-co"
          />
        </Field>
        <Field label="Organisation website">
          <input
            type="url"
            className="nd-input"
            value={partyUrl}
            onChange={(e) => setPartyUrl(e.target.value)}
            placeholder="https://example.com/"
          />
        </Field>
        <Field label="Source identifier *">
          <input
            type="text"
            className="nd-input"
            value={sourceName}
            onChange={(e) => setSourceName(e.target.value)}
            placeholder="peer-radar-2026"
          />
        </Field>
        <Field label="Public radar URL">
          <input
            type="url"
            className="nd-input"
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            placeholder="https://radar.example.com/"
          />
        </Field>
        <div className="nd-dialog__actions">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={!canSubmit}>
            Download
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="nd-field">
      <span className="nd-field__label">{label}</span>
      {children}
    </label>
  );
}
