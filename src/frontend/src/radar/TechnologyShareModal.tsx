import { useEffect, useRef, useState } from "react";
import { Modal } from "../shared/Modal";
import { Button } from "../shared/Button";
import { Icon } from "../shared/Icon";
import {
  CONTENT_GROUPS,
  exportTechnologyShare,
  previewTechnologyShare,
  type ContentGroup,
  type ExcludedTechnology,
  type ShareExportPreview,
  type ShareExportRequest,
  type TechnologyShareEnvelope,
} from "../api/technology-share";

type Props = {
  open: boolean;
  /** Slugs of the rows the user is exporting (current filter or ticked rows). */
  slugs: string[];
  onClose: () => void;
  onDownload: (share: TechnologyShareEnvelope) => void;
};

const SIZE_WARNING_BYTES = 40 * 1024 * 1024;

const REASON_LABEL: Record<ExcludedTechnology["reason"], string> = {
  private: "Flagged not for external publication",
  not_on_radar: "Not on the radar",
  not_found: "No longer exists",
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function technologies(count: number): string {
  return `${count} ${count === 1 ? "technology" : "technologies"}`;
}

export function TechnologyShareModal({
  open,
  slugs,
  onClose,
  onDownload,
}: Props) {
  const [preview, setPreview] = useState<ShareExportPreview | null>(null);
  const [include, setInclude] = useState<ContentGroup[] | null>(null);
  const [sourceName, setSourceName] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceTouched, setSourceTouched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  function buildRequest(groups: ContentGroup[] | null): ShareExportRequest {
    return {
      slugs,
      include: groups,
      source: sourceTouched
        ? { name: sourceName.trim(), url: sourceUrl.trim() || null }
        : null,
    };
  }

  async function refresh(groups: ContentGroup[] | null) {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const next = await previewTechnologyShare({ slugs, include: groups });
      if (id !== requestId.current) return;
      setPreview(next);
      if (groups === null) setInclude(next.content);
      if (!sourceTouched) {
        setSourceName(next.source.name);
        setSourceUrl(next.source.url ?? "");
      }
    } catch (e) {
      if (id !== requestId.current) return;
      setError(e instanceof Error ? e.message : "Could not prepare the export");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setInclude(null);
    setSourceTouched(false);
    void refresh(null);
    // Re-run only when the dialog opens; the slugs are fixed while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function toggle(group: ContentGroup) {
    const current = include ?? [];
    const next = current.includes(group)
      ? current.filter((g) => g !== group)
      : [...current, group];
    setInclude(next);
    void refresh(next);
  }

  async function download() {
    setDownloading(true);
    setError(null);
    try {
      onDownload(await exportTechnologyShare(buildRequest(include ?? [])));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setDownloading(false);
    }
  }

  const urlValid =
    sourceUrl.trim() === "" || /^https?:\/\//i.test(sourceUrl.trim());
  const tooLarge = (preview?.estimated_bytes ?? 0) > SIZE_WARNING_BYTES;

  return (
    <Modal open={open} onClose={onClose} title="Share technologies">
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-3)",
        }}
      >
        <p style={mutedText}>
          Creates a file another Nodus instance can import as technologies on
          its own radar. Name and summary are always included; choose the rest
          below.
        </p>

        {error && (
          <div className="nd-banner" data-tone="error" style={{ margin: 0 }}>
            <Icon name="warning" />
            <span className="nd-banner__text">{error}</span>
          </div>
        )}

        {preview ? (
          <p style={{ margin: 0, fontWeight: "var(--font-weight-semibold)" }}>
            {preview.included} of {technologies(preview.requested)} will be
            shared
          </p>
        ) : (
          <p style={mutedText}>Checking what can be shared…</p>
        )}

        {preview && preview.excluded.length > 0 && (
          <details style={{ fontSize: "var(--font-size-sm)" }}>
            <summary style={{ cursor: "pointer" }}>
              {technologies(preview.excluded.length)} left out
            </summary>
            <ul style={{ margin: "var(--space-2) 0 0", paddingLeft: 20 }}>
              {preview.excluded.map((item) => (
                <li key={item.slug}>
                  {item.canonical_name ?? item.slug}:{" "}
                  {REASON_LABEL[item.reason]}
                </li>
              ))}
            </ul>
          </details>
        )}

        <fieldset style={fieldsetStyle}>
          <legend className="nd-field__label">Content to include</legend>
          {CONTENT_GROUPS.map((group) => {
            const unavailable =
              preview?.unavailable_groups.includes(group.id) ?? false;
            const internal =
              preview?.internal_groups.includes(group.id) ?? false;
            return (
              <label key={group.id} style={checkRow}>
                <input
                  type="checkbox"
                  checked={(include ?? []).includes(group.id)}
                  disabled={!preview || unavailable}
                  onChange={() => toggle(group.id)}
                />
                <span>
                  {group.label}
                  {internal && (
                    <span
                      className="nd-status"
                      data-tone="warning"
                      style={{ marginLeft: 8 }}
                    >
                      internal on this instance
                    </span>
                  )}
                  <span style={hintText}>
                    {unavailable
                      ? "Your role cannot see this, so it cannot be shared"
                      : group.hint}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>

        <label className="nd-field">
          <span className="nd-field__label">Shared by (optional)</span>
          <input
            type="text"
            className="nd-input"
            value={sourceName}
            maxLength={200}
            onChange={(e) => {
              setSourceTouched(true);
              setSourceName(e.target.value);
            }}
            placeholder="Organisation name"
          />
        </label>
        <label className="nd-field">
          <span className="nd-field__label">Website (optional)</span>
          <input
            type="url"
            className="nd-input"
            value={sourceUrl}
            onChange={(e) => {
              setSourceTouched(true);
              setSourceUrl(e.target.value);
            }}
            placeholder="https://example.com/"
          />
          {!urlValid && (
            <span style={hintText}>Must start with http:// or https://</span>
          )}
        </label>

        <p style={mutedText}>
          Never included: people, users, projects, decisions, assessment notes,
          next steps, challenges, peer references and history.
        </p>

        {preview && (
          <p style={mutedText}>
            Estimated file size: {formatBytes(preview.estimated_bytes)}
            {loading ? " (updating…)" : ""}
          </p>
        )}
        {tooLarge && (
          <div className="nd-banner" data-tone="warning" style={{ margin: 0 }}>
            <Icon name="warning" />
            <span className="nd-banner__text">
              This file may be too large to import in one go. Leave out images
              or share fewer technologies.
            </span>
          </div>
        )}

        <div className="nd-dialog__actions">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void download()}
            disabled={
              !preview ||
              preview.included === 0 ||
              loading ||
              downloading ||
              !urlValid
            }
          >
            {downloading ? "Preparing…" : "Download"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

const mutedText: React.CSSProperties = {
  margin: 0,
  fontSize: "var(--font-size-sm)",
  color: "var(--neutral-ink-muted)",
};

const hintText: React.CSSProperties = {
  display: "block",
  fontSize: "var(--font-size-xs)",
  color: "var(--neutral-ink-muted)",
};

const fieldsetStyle: React.CSSProperties = {
  border: "1px solid var(--neutral-hairline)",
  borderRadius: "var(--radius-md)",
  padding: "var(--space-2) var(--space-3)",
  margin: 0,
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-2)",
};

const checkRow: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: "var(--space-2)",
  fontSize: "var(--font-size-sm)",
  cursor: "pointer",
};
