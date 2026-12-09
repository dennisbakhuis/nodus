import { useEffect, useMemo, useRef, useState } from "react";
import {
  CONTENT_GROUPS,
  TECHNOLOGY_SHARE_FORMAT,
  importTechnologyShare,
  type ContentGroup,
  type ImportRow,
  type ImportSegmentRow,
  type SegmentChoice,
  type ShareImportOptions,
  type TechnologyImportReport,
  type TechnologyShareEnvelope,
} from "../api/technology-share";
import { listSegments } from "../api/segments";
import { StatusBanner } from "../shared/StatusBanner";
import { Button } from "../shared/Button";
import styles from "./ImportPage.module.css";
import pageStyles from "./ManagePage.module.css";

type ParsedFile = {
  envelope: TechnologyShareEnvelope;
  filename: string;
};

type LocalSegment = { slug: string; name: string; is_active: boolean };

/** "auto" follows the server's default: use a matching segment, else Backlog. */
type SegmentSetting = "auto" | "create" | "backlog" | `map:${string}`;

const PREVIEW_DELAY_MS = 300;

const PLAIN_FIELDSET: React.CSSProperties = {
  border: 0,
  padding: 0,
  minWidth: 0,
};

export function parseTechnologyShare(text: string): TechnologyShareEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("File is not valid JSON.");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("File is not a JSON object.");
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== TECHNOLOGY_SHARE_FORMAT) {
    throw new Error(
      `Wrong format. Expected ${TECHNOLOGY_SHARE_FORMAT}, got ${String(obj.format)}.`,
    );
  }
  if (typeof obj.version !== "string") {
    throw new Error("Missing version field.");
  }
  if (!Array.isArray(obj.technologies)) {
    throw new Error("Missing technologies array.");
  }
  return parsed as TechnologyShareEnvelope;
}

/** Groups the file says it carries; a file without the list may carry any. */
export function groupsInFile(
  envelope: TechnologyShareEnvelope,
): ContentGroup[] {
  const all = CONTENT_GROUPS.map((g) => g.id);
  if (!Array.isArray(envelope.content) || envelope.content.length === 0) {
    return all;
  }
  return all.filter((id) => envelope.content.includes(id));
}

export function buildImportOptions(
  envelope: TechnologyShareEnvelope,
  placement: "as_shared" | "backlog",
  take: ContentGroup[],
  segmentSettings: Record<string, SegmentSetting>,
  deselected: Set<string>,
): ShareImportOptions {
  const segments: Record<string, SegmentChoice> = {};
  for (const [slug, setting] of Object.entries(segmentSettings)) {
    if (setting === "create") segments[slug] = { action: "create" };
    else if (setting === "backlog") segments[slug] = { action: "backlog" };
    else if (setting.startsWith("map:")) {
      segments[slug] = { action: "map", to: setting.slice(4) };
    }
  }
  return {
    slugs:
      deselected.size === 0
        ? null
        : envelope.technologies
            .map((t) => t.slug)
            .filter((slug) => !deselected.has(slug)),
    placement,
    take,
    segments,
  };
}

function countTechnologies(count: number): string {
  return `${count} ${count === 1 ? "technology" : "technologies"}`;
}

export function TechnologyImportPage() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [parsed, setParsed] = useState<ParsedFile | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [localSegments, setLocalSegments] = useState<LocalSegment[]>([]);

  const [placement, setPlacement] = useState<"as_shared" | "backlog">(
    "as_shared",
  );
  const [take, setTake] = useState<ContentGroup[]>([]);
  const [segmentSettings, setSegmentSettings] = useState<
    Record<string, SegmentSetting>
  >({});
  const [deselected, setDeselected] = useState<Set<string>>(new Set());

  const [preview, setPreview] = useState<TechnologyImportReport | null>(null);
  const [committed, setCommitted] = useState<TechnologyImportReport | null>(
    null,
  );
  const [previewBusy, setPreviewBusy] = useState(false);
  const [commitBusy, setCommitBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    listSegments()
      .then((segments) => {
        if (!cancelled) setLocalSegments(segments);
      })
      .catch(() => {
        // Non-fatal: without the list, segments can still be created or sent
        // to the Backlog; only mapping to another segment is unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const options = useMemo(
    () =>
      parsed
        ? buildImportOptions(
            parsed.envelope,
            placement,
            take,
            segmentSettings,
            deselected,
          )
        : null,
    [parsed, placement, take, segmentSettings, deselected],
  );

  useEffect(() => {
    if (!parsed || !options || committed) return;
    const id = ++requestId.current;
    setPreviewBusy(true);
    const timer = window.setTimeout(
      () => {
        importTechnologyShare(parsed.envelope, options, true)
          .then((report) => {
            if (id !== requestId.current) return;
            setPreview(report);
            setServerError(null);
          })
          .catch((e) => {
            if (id !== requestId.current) return;
            setServerError(e instanceof Error ? e.message : "Preview failed");
          })
          .finally(() => {
            if (id === requestId.current) setPreviewBusy(false);
          });
      },
      preview ? PREVIEW_DELAY_MS : 0,
    );
    return () => window.clearTimeout(timer);
    // `preview` only decides the delay; it must not retrigger the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed, options, committed]);

  function resetState() {
    requestId.current += 1;
    setParsed(null);
    setParseError(null);
    setPreview(null);
    setCommitted(null);
    setServerError(null);
    setPlacement("as_shared");
    setSegmentSettings({});
    setDeselected(new Set());
    setPreviewBusy(false);
  }

  async function handleFile(file: File | null) {
    resetState();
    if (!file) return;
    try {
      const envelope = parseTechnologyShare(await file.text());
      setTake(groupsInFile(envelope));
      setParsed({ envelope, filename: file.name });
    } catch (e) {
      setParseError(e instanceof Error ? e.message : "Could not read file");
    }
  }

  async function runCommit() {
    if (!parsed || !options) return;
    setCommitBusy(true);
    setServerError(null);
    try {
      setCommitted(
        await importTechnologyShare(parsed.envelope, options, false),
      );
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setCommitBusy(false);
    }
  }

  function toggleRow(slug: string, include: boolean) {
    setDeselected((prev) => {
      const next = new Set(prev);
      if (include) next.delete(slug);
      else next.add(slug);
      return next;
    });
  }

  function toggleGroup(group: ContentGroup) {
    setTake((prev) =>
      prev.includes(group) ? prev.filter((g) => g !== group) : [...prev, group],
    );
  }

  const report = committed ?? preview;
  const locked = committed !== null || commitBusy;
  const available = parsed ? groupsInFile(parsed.envelope) : [];
  const selectable = (report?.rows ?? []).filter(
    (r) => r.status === "new" || r.status === "not_selected",
  );
  const sourceName = parsed?.envelope.source?.name?.trim() || "";

  return (
    <div className={pageStyles.subPage}>
      <div className={pageStyles.header}>
        <h1>Import technologies</h1>
        <p>
          Add technologies from a technology share file made by another Nodus
          instance. You choose which technologies to take, what to take from
          them and where they land. Technologies you already have are never
          changed.
        </p>
      </div>

      <section className={pageStyles.section}>
        <h2 className={pageStyles.sectionTitle}>1. Upload file</h2>
        <p className={pageStyles.sectionDesc}>
          Select a technology share JSON file. On the other instance it comes
          from the Export menu, under Technology share (JSON).
        </p>
        <div className={styles.fileRow}>
          <Button
            type="button"
            variant="secondary"
            onClick={() => fileInputRef.current?.click()}
            disabled={commitBusy}
          >
            {parsed ? "Replace file…" : "Choose file…"}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className={styles.hiddenInput}
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              e.target.value = "";
              void handleFile(file);
            }}
            aria-label="Technology share JSON file"
          />
          {parsed && (
            <span className={styles.fileMeta}>
              <strong>{parsed.filename}</strong>,{" "}
              {countTechnologies(parsed.envelope.technologies.length)}
              {sourceName && (
                <>
                  {" "}
                  from <strong>{sourceName}</strong>
                </>
              )}
            </span>
          )}
          {parsed && (
            <button
              type="button"
              className={pageStyles.rowAction}
              onClick={resetState}
              disabled={commitBusy}
            >
              Clear
            </button>
          )}
        </div>
        {parseError && (
          <div className={styles.banner}>
            <StatusBanner variant="error" message={parseError} />
          </div>
        )}
      </section>

      {parsed && (
        <section className={pageStyles.section}>
          <h2 className={pageStyles.sectionTitle}>2. Choose what to take</h2>
          <p className={pageStyles.sectionDesc}>
            Name and summary always come along. Content the file does not carry
            cannot be ticked.
          </p>

          <fieldset
            className={styles.peer}
            style={PLAIN_FIELDSET}
            disabled={locked}
          >
            <legend className={styles.subTitle} style={{ padding: 0 }}>
              Content
            </legend>
            <div className={styles.toolbarLeft}>
              {CONTENT_GROUPS.map((group) => (
                <label key={group.id} title={group.hint}>
                  <input
                    type="checkbox"
                    checked={take.includes(group.id)}
                    disabled={!available.includes(group.id)}
                    onChange={() => toggleGroup(group.id)}
                  />{" "}
                  {group.label}
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset
            className={styles.peer}
            style={PLAIN_FIELDSET}
            disabled={locked}
          >
            <legend className={styles.subTitle} style={{ padding: 0 }}>
              Where new technologies go
            </legend>
            <div className={styles.toolbarLeft}>
              <label>
                <input
                  type="radio"
                  name="placement"
                  checked={placement === "as_shared"}
                  onChange={() => setPlacement("as_shared")}
                />{" "}
                On the radar, in the ring from the file
              </label>
              <label>
                <input
                  type="radio"
                  name="placement"
                  checked={placement === "backlog"}
                  onChange={() => setPlacement("backlog")}
                />{" "}
                All in the Backlog, to place yourself
              </label>
            </div>
          </fieldset>

          {placement === "as_shared" &&
            take.includes("placement") &&
            report &&
            report.segments.length > 0 && (
              <div className={styles.peer}>
                <h3 className={styles.subTitle}>Segments in the file</h3>
                <div className={pageStyles.tableWrap}>
                  <table className={pageStyles.table}>
                    <thead>
                      <tr>
                        <th>Segment in file</th>
                        <th>Here</th>
                        <th>Use</th>
                        <th className={styles.matchCol}>Technologies</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.segments.map((segment) => (
                        <SegmentRow
                          key={segment.slug}
                          segment={segment}
                          localSegments={localSegments}
                          setting={segmentSettings[segment.slug] ?? "auto"}
                          disabled={locked}
                          onChange={(setting) =>
                            setSegmentSettings((prev) => ({
                              ...prev,
                              [segment.slug]: setting,
                            }))
                          }
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
        </section>
      )}

      {parsed && (
        <section className={pageStyles.section}>
          <h2 className={pageStyles.sectionTitle}>3. Review and import</h2>
          <p className={pageStyles.sectionDesc}>
            Nothing is written until you run the import.
          </p>

          {serverError && (
            <div className={styles.banner}>
              <StatusBanner variant="error" message={serverError} />
            </div>
          )}
          {report?.warnings.map((warning) => (
            <div key={warning} className={styles.banner}>
              <StatusBanner variant="warning" message={warning} />
            </div>
          ))}

          {!report ? (
            <p className={pageStyles.hint}>Checking the file…</p>
          ) : (
            <>
              <div className={styles.tableToolbar}>
                <div className={styles.toolbarLeft} aria-live="polite">
                  {committed ? (
                    <>
                      <span>
                        <strong>{committed.created}</strong> added
                      </span>
                      {committed.failed > 0 && (
                        <span className="nd-status" data-tone="danger">
                          {committed.failed} failed
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span>
                        <strong>{report.selected}</strong> selected
                      </span>
                      <span>{report.to_radar} to the radar</span>
                      <span>{report.to_backlog} to the Backlog</span>
                    </>
                  )}
                  <span>{report.existing} already here</span>
                  {previewBusy && !committed && <span>updating…</span>}
                </div>
                {!committed && (
                  <div className={styles.toolbarLeft}>
                    <button
                      type="button"
                      className={pageStyles.rowAction}
                      onClick={() => setDeselected(new Set())}
                      disabled={locked || deselected.size === 0}
                    >
                      Select all new
                    </button>
                    <button
                      type="button"
                      className={pageStyles.rowAction}
                      onClick={() =>
                        setDeselected(new Set(selectable.map((r) => r.slug)))
                      }
                      disabled={locked || report.selected === 0}
                    >
                      Select none
                    </button>
                  </div>
                )}
              </div>

              <div className={pageStyles.tableWrap}>
                <table className={pageStyles.table}>
                  <thead>
                    <tr>
                      <th className={styles.checkCol}></th>
                      <th>Technology</th>
                      <th className={styles.matchCol}>Status</th>
                      <th>Destination</th>
                      <th className={styles.matchCol}>Image</th>
                      {committed && <th className={styles.matchCol}>Result</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((row, i) => (
                      <TechnologyRow
                        key={`${row.slug}-${i}`}
                        row={row}
                        showResult={committed !== null}
                        disabled={locked}
                        onToggle={(include) => toggleRow(row.slug, include)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <div className={pageStyles.actionsRow}>
            <Button
              type="button"
              onClick={() => void runCommit()}
              disabled={
                !preview ||
                preview.selected === 0 ||
                previewBusy ||
                locked ||
                serverError !== null
              }
            >
              {commitBusy
                ? "Importing…"
                : committed
                  ? "Imported"
                  : `Import ${countTechnologies(preview?.selected ?? 0)}`}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

function SegmentRow({
  segment,
  localSegments,
  setting,
  disabled,
  onChange,
}: {
  segment: ImportSegmentRow;
  localSegments: LocalSegment[];
  setting: SegmentSetting;
  disabled: boolean;
  onChange: (setting: SegmentSetting) => void;
}) {
  const here =
    segment.status === "matched"
      ? "Exists"
      : segment.status === "inactive"
        ? "Exists, but inactive"
        : "Does not exist";
  const autoLabel =
    segment.status === "matched"
      ? `Use ${segment.name}`
      : "Put its technologies in the Backlog";
  return (
    <tr>
      <td>
        <span className={styles.sourceTitle}>{segment.name}</span>
        <span className={styles.sourceSlug}>{segment.slug}</span>
      </td>
      <td className={styles.cellSm}>{here}</td>
      <td>
        <select
          className={styles.select}
          value={setting}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value as SegmentSetting)}
          aria-label={`What to do with segment ${segment.name}`}
        >
          <option value="auto">{autoLabel}</option>
          {segment.status === "missing" && (
            <option value="create">Create segment {segment.name}</option>
          )}
          {segment.status === "matched" && (
            <option value="backlog">Put its technologies in the Backlog</option>
          )}
          {localSegments
            .filter((s) => s.is_active && s.slug !== segment.local_slug)
            .map((s) => (
              <option key={s.slug} value={`map:${s.slug}`}>
                Use {s.name}
              </option>
            ))}
          {setting.startsWith("map:") &&
            segment.local_slug === setting.slice(4) && (
              <option value={setting}>Use {segment.local_name}</option>
            )}
        </select>
      </td>
      <td className={styles.cellSm}>{segment.technology_count}</td>
    </tr>
  );
}

const STATUS: Record<ImportRow["status"], { label: string; tone: string }> = {
  new: { label: "new", tone: "info" },
  not_selected: { label: "not selected", tone: "neutral" },
  exists: { label: "already here", tone: "quiet" },
  duplicate_in_file: { label: "twice in file", tone: "quiet" },
};

function TechnologyRow({
  row,
  showResult,
  disabled,
  onToggle,
}: {
  row: ImportRow;
  showResult: boolean;
  disabled: boolean;
  onToggle: (include: boolean) => void;
}) {
  const selectable = row.status === "new" || row.status === "not_selected";
  const status = STATUS[row.status];
  let destination: React.ReactNode = "";
  if (row.status === "exists" && row.match) {
    destination = `Matches ${row.match.canonical_name} (same ${row.match.matched_on})`;
  } else if (row.status === "duplicate_in_file") {
    destination = "Same as an earlier row in this file";
  } else if (row.outcome === "radar") {
    destination = `Radar: ${row.ring}, ${row.local_segment}`;
  } else if (row.outcome === "backlog") {
    destination = (
      <>
        Backlog
        {row.reason && <span className={styles.sourceSlug}>{row.reason}</span>}
      </>
    );
  }
  return (
    <tr className={row.status === "new" ? undefined : styles.rowMuted}>
      <td>
        <input
          type="checkbox"
          className={styles.checkbox}
          checked={row.status === "new"}
          disabled={disabled || !selectable}
          onChange={(e) => onToggle(e.target.checked)}
          aria-label={`Import ${row.canonical_name}`}
        />
      </td>
      <td>
        <span className={styles.sourceTitle}>{row.canonical_name}</span>
      </td>
      <td>
        <span className="nd-status" data-tone={status.tone}>
          {status.label}
        </span>
      </td>
      <td className={styles.cellSm}>{destination}</td>
      <td className={styles.cellSm}>
        {row.image === "ok" ? (
          "yes"
        ) : row.image === "unreadable" ? (
          <span className="nd-status" data-tone="warning">
            unreadable
          </span>
        ) : (
          ""
        )}
      </td>
      {showResult && (
        <td>
          {row.result === "created" ? (
            <span className="nd-status" data-tone="success">
              added
            </span>
          ) : row.result === "failed" ? (
            <span
              className="nd-status"
              data-tone="danger"
              title={row.error ?? ""}
            >
              failed
            </span>
          ) : (
            ""
          )}
        </td>
      )}
    </tr>
  );
}
