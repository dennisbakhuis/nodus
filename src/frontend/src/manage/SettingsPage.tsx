import { useEffect, useRef, useState } from "react";
import { getSetting, upsertSetting } from "./api";
import { Field } from "../shared/Field";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { notifyFunnelSettingsChanged } from "../shared/CapabilityRoute";
import styles from "./SettingsPage.module.css";

const RADAR_LOGO_KEY = "radar.center_logo_url";

const ORG_NAME_KEY = "org.name";
const ORG_SLUG_KEY = "org.slug";
const ORG_URL_KEY = "org.url";
const ORG_CONTACT_EMAIL_KEY = "org.contact_email";
const ORG_ADDRESS_KEY = "org.address";

const GROUP_MAX_DEPTH_KEY = "groups.max_depth";
// Mirrors `app/services/grouping.py`; the backend clamps to the same bounds,
// so a stale frontend can only ever be more restrictive than the server.
const GROUP_DEPTH_DEFAULT = 8;
const GROUP_DEPTH_MIN = 1;
const GROUP_DEPTH_HARD_LIMIT = 12;

function parseGroupDepth(raw: string): number {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return GROUP_DEPTH_DEFAULT;
  return Math.min(GROUP_DEPTH_HARD_LIMIT, Math.max(GROUP_DEPTH_MIN, n));
}

const FUNNEL_ENABLED_KEY = "funnel.enabled";
const FUNNEL_TAB_LABEL_KEY = "funnel.tab_label";
const FUNNEL_TAB_LABEL_MAX = 24;
const FUNNEL_TAB_LABEL_DEFAULT = "Projects";

const DEMO_ENABLED_KEY = "demo.enabled";
const DEMO_SECONDS_PER_STEP_KEY = "demo.seconds_per_step";
const DEMO_SCROLL_PROBABILITY_KEY = "demo.scroll_probability";
const DEMO_MODAL_PROBABILITY_KEY = "demo.modal_probability";
const DEMO_SECONDS_DEFAULT = 6;
const DEMO_SECONDS_MIN = 1;
const DEMO_SECONDS_MAX = 60;
const DEMO_SCROLL_PCT_DEFAULT = 40;
const DEMO_MODAL_PCT_DEFAULT = 40;

function parseDemoSeconds(raw: string): number {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return DEMO_SECONDS_DEFAULT;
  return Math.min(DEMO_SECONDS_MAX, Math.max(DEMO_SECONDS_MIN, n));
}

/** Stored value is a 0–1 fraction; UI presents 0–100 percent. */
function probabilityToPercent(raw: string, fallback: number): number {
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(1, Math.max(0, n)) * 100);
}

function clampPercent(pct: number, fallback: number): number {
  if (!Number.isFinite(pct)) return fallback;
  return Math.min(100, Math.max(0, Math.round(pct)));
}

const NODUS_LOGO_SENTINEL = "nodus";

// Custom logos are stored inline in the setting value as data: URLs so we
// don't depend on the hero-image upload pipeline (which centre-crops to
// 1200×630). 512 KB is comfortably above any reasonable logo size; the
// base64 expansion (~33%) still leaves headroom in the TEXT column.
const LOGO_ACCEPTED_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
];
const LOGO_MAX_BYTES = 512 * 1024;

type LogoMode = "nodus" | "custom";

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Read failed"));
    reader.readAsDataURL(file);
  });
}

export function SettingsPage() {
  const [logoMode, setLogoMode] = useState<LogoMode>("nodus");
  const [customLogo, setCustomLogo] = useState<string>("");
  const [savedUrl, setSavedUrl] = useState<string>("");
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [orgName, setOrgName] = useState<string>("");
  const [savedOrgName, setSavedOrgName] = useState<string>("");
  const [orgSlug, setOrgSlug] = useState<string>("");
  const [savedOrgSlug, setSavedOrgSlug] = useState<string>("");
  const [orgUrl, setOrgUrl] = useState<string>("");
  const [savedOrgUrl, setSavedOrgUrl] = useState<string>("");
  const [orgContactEmail, setOrgContactEmail] = useState<string>("");
  const [savedOrgContactEmail, setSavedOrgContactEmail] = useState<string>("");
  const [orgAddress, setOrgAddress] = useState<string>("");
  const [savedOrgAddress, setSavedOrgAddress] = useState<string>("");
  const [demoEnabled, setDemoEnabled] = useState<boolean>(false);
  const [savedDemoEnabled, setSavedDemoEnabled] = useState<boolean>(false);
  const [demoSeconds, setDemoSeconds] = useState<number>(DEMO_SECONDS_DEFAULT);
  const [savedDemoSeconds, setSavedDemoSeconds] =
    useState<number>(DEMO_SECONDS_DEFAULT);
  const [demoScrollPct, setDemoScrollPct] = useState<number>(
    DEMO_SCROLL_PCT_DEFAULT,
  );
  const [savedDemoScrollPct, setSavedDemoScrollPct] = useState<number>(
    DEMO_SCROLL_PCT_DEFAULT,
  );
  const [demoModalPct, setDemoModalPct] = useState<number>(
    DEMO_MODAL_PCT_DEFAULT,
  );
  const [savedDemoModalPct, setSavedDemoModalPct] = useState<number>(
    DEMO_MODAL_PCT_DEFAULT,
  );
  const [funnelEnabled, setFunnelEnabled] = useState<boolean>(false);
  const [savedFunnelEnabled, setSavedFunnelEnabled] = useState<boolean>(false);
  const [funnelLabel, setFunnelLabel] = useState<string>("");
  const [savedFunnelLabel, setSavedFunnelLabel] = useState<string>("");
  const [savingFunnel, setSavingFunnel] = useState(false);
  const [funnelStatus, setFunnelStatus] = useState<{
    kind: "ok" | "err";
    msg: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingOrg, setSavingOrg] = useState(false);
  const [savingDemo, setSavingDemo] = useState(false);
  const [savingGroups, setSavingGroups] = useState(false);
  const [groupStatus, setGroupStatus] = useState<{
    kind: "ok" | "err";
    msg: string;
  } | null>(null);
  const [groupMaxDepth, setGroupMaxDepth] = useState(GROUP_DEPTH_DEFAULT);
  const [savedGroupMaxDepth, setSavedGroupMaxDepth] =
    useState(GROUP_DEPTH_DEFAULT);
  const [status, setStatus] = useState<{
    kind: "ok" | "err";
    msg: string;
  } | null>(null);
  const [orgStatus, setOrgStatus] = useState<{
    kind: "ok" | "err";
    msg: string;
  } | null>(null);
  const [demoStatus, setDemoStatus] = useState<{
    kind: "ok" | "err";
    msg: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getSetting(RADAR_LOGO_KEY).catch(() => ({
        key: RADAR_LOGO_KEY,
        value: "",
      })),
      getSetting(ORG_NAME_KEY).catch(() => ({ key: ORG_NAME_KEY, value: "" })),
      getSetting(ORG_SLUG_KEY).catch(() => ({ key: ORG_SLUG_KEY, value: "" })),
      getSetting(ORG_URL_KEY).catch(() => ({ key: ORG_URL_KEY, value: "" })),
      getSetting(ORG_CONTACT_EMAIL_KEY).catch(() => ({
        key: ORG_CONTACT_EMAIL_KEY,
        value: "",
      })),
      getSetting(ORG_ADDRESS_KEY).catch(() => ({
        key: ORG_ADDRESS_KEY,
        value: "",
      })),
      getSetting(DEMO_ENABLED_KEY).catch(() => ({
        key: DEMO_ENABLED_KEY,
        value: "false",
      })),
      getSetting(DEMO_SECONDS_PER_STEP_KEY).catch(() => ({
        key: DEMO_SECONDS_PER_STEP_KEY,
        value: String(DEMO_SECONDS_DEFAULT),
      })),
      getSetting(DEMO_SCROLL_PROBABILITY_KEY).catch(() => ({
        key: DEMO_SCROLL_PROBABILITY_KEY,
        value: String(DEMO_SCROLL_PCT_DEFAULT / 100),
      })),
      getSetting(DEMO_MODAL_PROBABILITY_KEY).catch(() => ({
        key: DEMO_MODAL_PROBABILITY_KEY,
        value: String(DEMO_MODAL_PCT_DEFAULT / 100),
      })),
      getSetting(GROUP_MAX_DEPTH_KEY).catch(() => ({
        key: GROUP_MAX_DEPTH_KEY,
        value: String(GROUP_DEPTH_DEFAULT),
      })),
      getSetting(FUNNEL_ENABLED_KEY).catch(() => ({
        key: FUNNEL_ENABLED_KEY,
        value: "false",
      })),
      getSetting(FUNNEL_TAB_LABEL_KEY).catch(() => ({
        key: FUNNEL_TAB_LABEL_KEY,
        value: "",
      })),
    ])
      .then(
        ([
          logo,
          name,
          slug,
          url,
          email,
          address,
          demoOn,
          demoSec,
          demoScroll,
          demoModal,
          groupDepth,
          funnelOn,
          funnelTabLabel,
        ]) => {
          if (cancelled) return;
          if (logo.value === NODUS_LOGO_SENTINEL) {
            setLogoMode("nodus");
            setCustomLogo("");
          } else {
            // Empty or legacy URL/data: value → Custom mode with the existing
            // value carried over (so the preview shows what's currently saved).
            setLogoMode("custom");
            setCustomLogo(logo.value);
          }
          setSavedUrl(logo.value);
          setOrgName(name.value);
          setSavedOrgName(name.value);
          setOrgSlug(slug.value);
          setSavedOrgSlug(slug.value);
          setOrgUrl(url.value);
          setSavedOrgUrl(url.value);
          setOrgContactEmail(email.value);
          setSavedOrgContactEmail(email.value);
          setOrgAddress(address.value);
          setSavedOrgAddress(address.value);
          const enabled = demoOn.value === "true";
          setDemoEnabled(enabled);
          setSavedDemoEnabled(enabled);
          const sec = parseDemoSeconds(demoSec.value);
          setDemoSeconds(sec);
          setSavedDemoSeconds(sec);
          const scrollPct = probabilityToPercent(
            demoScroll.value,
            DEMO_SCROLL_PCT_DEFAULT,
          );
          setDemoScrollPct(scrollPct);
          setSavedDemoScrollPct(scrollPct);
          const modalPct = probabilityToPercent(
            demoModal.value,
            DEMO_MODAL_PCT_DEFAULT,
          );
          setDemoModalPct(modalPct);
          setSavedDemoModalPct(modalPct);
          const depth = parseGroupDepth(groupDepth.value);
          setGroupMaxDepth(depth);
          setSavedGroupMaxDepth(depth);
          const funnelIsOn = funnelOn.value === "true";
          setFunnelEnabled(funnelIsOn);
          setSavedFunnelEnabled(funnelIsOn);
          setFunnelLabel(funnelTabLabel.value);
          setSavedFunnelLabel(funnelTabLabel.value);
        },
      )
      .catch((e) => {
        if (cancelled) return;
        setStatus({
          kind: "err",
          msg: e instanceof Error ? e.message : "Failed to load",
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const valueToSave = logoMode === "nodus" ? NODUS_LOGO_SENTINEL : customLogo;
  const dirty = valueToSave !== savedUrl;

  async function handleLogoFile(file: File) {
    setFileError(null);
    if (!LOGO_ACCEPTED_TYPES.includes(file.type)) {
      setFileError(
        `Unsupported file type: ${file.type || "unknown"}. Accepted: PNG, JPEG, WebP, SVG.`,
      );
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setFileError(
        `File too large: ${(file.size / 1024).toFixed(0)} KB. Max ${
          LOGO_MAX_BYTES / 1024
        } KB.`,
      );
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setCustomLogo(dataUrl);
    } catch (e) {
      setFileError(e instanceof Error ? e.message : "Failed to read file");
    }
  }

  async function handleSave() {
    setSaving(true);
    setStatus(null);
    try {
      const result = await upsertSetting(RADAR_LOGO_KEY, valueToSave);
      setSavedUrl(result.value);
      if (result.value === NODUS_LOGO_SENTINEL) {
        setLogoMode("nodus");
        setCustomLogo("");
      } else {
        setLogoMode("custom");
        setCustomLogo(result.value);
      }
      setStatus({ kind: "ok", msg: "Saved." });
    } catch (e) {
      setStatus({
        kind: "err",
        msg: e instanceof Error ? e.message : "Save failed",
      });
    } finally {
      setSaving(false);
    }
  }

  const orgDirty =
    orgName !== savedOrgName ||
    orgSlug !== savedOrgSlug ||
    orgUrl !== savedOrgUrl ||
    orgContactEmail !== savedOrgContactEmail ||
    orgAddress !== savedOrgAddress;

  async function handleSaveOrg() {
    setSavingOrg(true);
    setOrgStatus(null);
    try {
      const [nameRow, slugRow, urlRow, emailRow, addressRow] =
        await Promise.all([
          upsertSetting(ORG_NAME_KEY, orgName.trim()),
          upsertSetting(ORG_SLUG_KEY, orgSlug.trim()),
          upsertSetting(ORG_URL_KEY, orgUrl.trim()),
          upsertSetting(ORG_CONTACT_EMAIL_KEY, orgContactEmail.trim()),
          upsertSetting(ORG_ADDRESS_KEY, orgAddress),
        ]);
      setOrgName(nameRow.value);
      setSavedOrgName(nameRow.value);
      setOrgSlug(slugRow.value);
      setSavedOrgSlug(slugRow.value);
      setOrgUrl(urlRow.value);
      setSavedOrgUrl(urlRow.value);
      setOrgContactEmail(emailRow.value);
      setSavedOrgContactEmail(emailRow.value);
      setOrgAddress(addressRow.value);
      setSavedOrgAddress(addressRow.value);
      setOrgStatus({ kind: "ok", msg: "Saved." });
    } catch (e) {
      setOrgStatus({
        kind: "err",
        msg: e instanceof Error ? e.message : "Save failed",
      });
    } finally {
      setSavingOrg(false);
    }
  }

  const groupsDirty = groupMaxDepth !== savedGroupMaxDepth;

  async function handleSaveGroups() {
    setSavingGroups(true);
    setGroupStatus(null);
    try {
      const clamped = parseGroupDepth(String(groupMaxDepth));
      const row = await upsertSetting(GROUP_MAX_DEPTH_KEY, String(clamped));
      const saved = parseGroupDepth(row.value);
      setGroupMaxDepth(saved);
      setSavedGroupMaxDepth(saved);
      setGroupStatus({ kind: "ok", msg: "Saved." });
    } catch (e) {
      setGroupStatus({
        kind: "err",
        msg: e instanceof Error ? e.message : "Save failed",
      });
    } finally {
      setSavingGroups(false);
    }
  }

  const funnelDirty =
    funnelEnabled !== savedFunnelEnabled ||
    funnelLabel.trim() !== savedFunnelLabel;

  async function handleSaveFunnel() {
    setSavingFunnel(true);
    setFunnelStatus(null);
    try {
      const [enabledRow, labelRow] = await Promise.all([
        upsertSetting(FUNNEL_ENABLED_KEY, funnelEnabled ? "true" : "false"),
        upsertSetting(
          FUNNEL_TAB_LABEL_KEY,
          funnelLabel.trim().slice(0, FUNNEL_TAB_LABEL_MAX),
        ),
      ]);
      const enabled = enabledRow.value === "true";
      setFunnelEnabled(enabled);
      setSavedFunnelEnabled(enabled);
      setFunnelLabel(labelRow.value);
      setSavedFunnelLabel(labelRow.value);
      setFunnelStatus({ kind: "ok", msg: "Saved." });
      notifyFunnelSettingsChanged();
    } catch (e) {
      setFunnelStatus({
        kind: "err",
        msg: e instanceof Error ? e.message : "Save failed",
      });
    } finally {
      setSavingFunnel(false);
    }
  }

  const demoDirty =
    demoEnabled !== savedDemoEnabled ||
    demoSeconds !== savedDemoSeconds ||
    demoScrollPct !== savedDemoScrollPct ||
    demoModalPct !== savedDemoModalPct;

  async function handleSaveDemo() {
    setSavingDemo(true);
    setDemoStatus(null);
    try {
      const clamped = parseDemoSeconds(String(demoSeconds));
      const scrollPctClamped = clampPercent(
        demoScrollPct,
        DEMO_SCROLL_PCT_DEFAULT,
      );
      const modalPctClamped = clampPercent(
        demoModalPct,
        DEMO_MODAL_PCT_DEFAULT,
      );
      const [enabledRow, secRow, scrollRow, modalRow] = await Promise.all([
        upsertSetting(DEMO_ENABLED_KEY, demoEnabled ? "true" : "false"),
        upsertSetting(DEMO_SECONDS_PER_STEP_KEY, String(clamped)),
        upsertSetting(
          DEMO_SCROLL_PROBABILITY_KEY,
          String(scrollPctClamped / 100),
        ),
        upsertSetting(
          DEMO_MODAL_PROBABILITY_KEY,
          String(modalPctClamped / 100),
        ),
      ]);
      const enabled = enabledRow.value === "true";
      setDemoEnabled(enabled);
      setSavedDemoEnabled(enabled);
      const sec = parseDemoSeconds(secRow.value);
      setDemoSeconds(sec);
      setSavedDemoSeconds(sec);
      const savedScrollPct = probabilityToPercent(
        scrollRow.value,
        DEMO_SCROLL_PCT_DEFAULT,
      );
      setDemoScrollPct(savedScrollPct);
      setSavedDemoScrollPct(savedScrollPct);
      const savedModalPct = probabilityToPercent(
        modalRow.value,
        DEMO_MODAL_PCT_DEFAULT,
      );
      setDemoModalPct(savedModalPct);
      setSavedDemoModalPct(savedModalPct);
      setDemoStatus({ kind: "ok", msg: "Saved." });
    } catch (e) {
      setDemoStatus({
        kind: "err",
        msg: e instanceof Error ? e.message : "Save failed",
      });
    } finally {
      setSavingDemo(false);
    }
  }

  if (loading) {
    return (
      <div className={styles.page}>
        <LoadingState>Loading settings…</LoadingState>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <h1>Settings</h1>
        <p>Global configuration for the radar.</p>
      </div>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Organization details</h2>
        <p className={styles.sectionDesc}>
          Identity of this radar's owning organization. Used as default values
          for peer-reference exports and shown on other surfaces (e.g. exports,
          shared payloads) where an authoritative organization identity is
          needed.
        </p>

        <div className={styles.field}>
          <Field label="Organization name" helper="Display name, e.g. Acme Co.">
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                className={styles.input}
                value={orgName}
                placeholder="e.g. Acme Co"
                onChange={(e) => setOrgName(e.target.value)}
              />
            )}
          </Field>
        </div>

        <div className={styles.field}>
          <Field
            label="Slug"
            helper="Short, URL-safe identifier, e.g. acme-co."
          >
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                className={styles.input}
                value={orgSlug}
                placeholder="e.g. acme-co"
                onChange={(e) => setOrgSlug(e.target.value)}
              />
            )}
          </Field>
        </div>

        <div className={styles.field}>
          <Field label="Website" helper="Public organization URL.">
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                className={styles.input}
                type="url"
                value={orgUrl}
                placeholder="https://example.org/"
                onChange={(e) => setOrgUrl(e.target.value)}
              />
            )}
          </Field>
        </div>

        <div className={styles.field}>
          <Field
            label="Contact email"
            helper="Inbox other parties can reach about this radar."
          >
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                className={styles.input}
                type="email"
                value={orgContactEmail}
                placeholder="scouting@example.org"
                onChange={(e) => setOrgContactEmail(e.target.value)}
              />
            )}
          </Field>
        </div>

        <div className={styles.field}>
          <Field
            label="Address"
            helper="Postal address (optional, multi-line)."
          >
            {({ id, describedBy }) => (
              <textarea
                id={id}
                aria-describedby={describedBy}
                className={styles.textarea}
                value={orgAddress}
                rows={3}
                placeholder="Street, city, country"
                onChange={(e) => setOrgAddress(e.target.value)}
              />
            )}
          </Field>
        </div>

        <StatusBanner
          variant={orgStatus?.kind === "ok" ? "success" : "error"}
          message={orgStatus ? orgStatus.msg : null}
          onDismiss={() => setOrgStatus(null)}
        />
        <div className={styles.actions}>
          <button
            className={styles.saveBtn}
            onClick={handleSaveOrg}
            disabled={savingOrg || !orgDirty}
          >
            {savingOrg ? "Saving…" : "Save"}
          </button>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Radar center logo</h2>
        <p className={styles.sectionDesc}>
          Image shown in the empty space at the bottom-center of the radar
          half-circle. <em>Nodus</em> uses the bundled mark + wordmark and
          suppresses the corner watermark on exports (otherwise the logo would
          appear twice). <em>Custom</em> lets you upload your own image.
        </p>

        <div
          className={styles.field}
          role="radiogroup"
          aria-label="Center logo source"
        >
          <span className={styles.label}>Logo</span>
          <div className={styles.radioGroup}>
            <label className={styles.radioOption}>
              <input
                type="radio"
                name="logo-mode"
                value="nodus"
                checked={logoMode === "nodus"}
                onChange={() => {
                  setLogoMode("nodus");
                  setFileError(null);
                }}
              />
              <span>Nodus logo + text (default)</span>
            </label>
            <label className={styles.radioOption}>
              <input
                type="radio"
                name="logo-mode"
                value="custom"
                checked={logoMode === "custom"}
                onChange={() => setLogoMode("custom")}
              />
              <span>Custom</span>
            </label>
          </div>
        </div>

        {logoMode === "custom" && (
          <div className={styles.field}>
            <span className={styles.label}>Upload image</span>
            <div className={styles.uploadRow}>
              <button
                type="button"
                className={styles.presetBtn}
                onClick={() => fileInputRef.current?.click()}
              >
                {customLogo ? "Replace image…" : "Choose image…"}
              </button>
              {customLogo && (
                <button
                  type="button"
                  className={styles.presetBtn}
                  onClick={() => {
                    setCustomLogo("");
                    setFileError(null);
                  }}
                >
                  Remove
                </button>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept={LOGO_ACCEPTED_TYPES.join(",")}
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  // Clear the input so re-selecting the same file fires
                  // onChange again.
                  e.target.value = "";
                  if (file) void handleLogoFile(file);
                }}
                aria-label="Custom logo file"
              />
            </div>
            <p className={styles.uploadHint}>
              PNG, JPEG, WebP, or SVG — max {LOGO_MAX_BYTES / 1024} KB.
            </p>
            {fileError && <p className={styles.uploadError}>{fileError}</p>}
          </div>
        )}

        <div className={styles.field}>
          <span className={styles.label}>Preview</span>
          <div className={styles.previewBox}>
            {logoMode === "nodus" ? (
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <img
                  src="/nodus_mark.svg"
                  alt=""
                  style={{ width: 32, height: 32 }}
                />
                <span
                  style={{
                    fontFamily: "system-ui, -apple-system, sans-serif",
                    fontSize: 16,
                    fontWeight: 700,
                    color: "#161616",
                  }}
                >
                  Nodus
                </span>
              </div>
            ) : customLogo ? (
              <img
                src={customLogo}
                alt="Custom logo preview"
                className={styles.previewImg}
              />
            ) : (
              <span className={styles.previewEmpty}>
                No custom image yet — choose a file above.
              </span>
            )}
          </div>
        </div>

        <StatusBanner
          variant={status?.kind === "ok" ? "success" : "error"}
          message={status ? status.msg : null}
          onDismiss={() => setStatus(null)}
        />
        <div className={styles.actions}>
          <button
            className={styles.saveBtn}
            onClick={handleSave}
            disabled={saving || !dirty}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Group hierarchy</h2>
        <p className={styles.sectionDesc}>
          Technologies can be nested under group topics, which is what the Tree
          view draws. This caps how deep that nesting may go — the limit is
          checked when a parent is assigned, so lowering it leaves existing
          deeper branches in place and only blocks new ones.
        </p>

        <div className={styles.field}>
          <Field
            label="Maximum nesting depth"
            helper={`How many generations a group chain may have, ${GROUP_DEPTH_MIN}–${GROUP_DEPTH_HARD_LIMIT}. Past ${GROUP_DEPTH_HARD_LIMIT} the tree runs out of distinct level colours and the layout stops being readable, so that is a hard ceiling.`}
          >
            {({ id, describedBy }) => (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "var(--space-3)",
                }}
              >
                <input
                  id={id}
                  aria-describedby={describedBy}
                  type="range"
                  min={GROUP_DEPTH_MIN}
                  max={GROUP_DEPTH_HARD_LIMIT}
                  step={1}
                  value={groupMaxDepth}
                  onChange={(e) => setGroupMaxDepth(Number(e.target.value))}
                  style={{ flex: 1, accentColor: "var(--color-active-filter)" }}
                />
                <span
                  style={{
                    minWidth: 64,
                    fontWeight: "var(--font-weight-medium)",
                  }}
                >
                  {groupMaxDepth} level{groupMaxDepth === 1 ? "" : "s"}
                </span>
              </div>
            )}
          </Field>
        </div>

        <StatusBanner
          variant={groupStatus?.kind === "ok" ? "success" : "error"}
          message={groupStatus ? groupStatus.msg : null}
          onDismiss={() => setGroupStatus(null)}
        />
        <div className={styles.actions}>
          <button
            className={styles.saveBtn}
            onClick={handleSaveGroups}
            disabled={savingGroups || !groupsDirty}
          >
            {savingGroups ? "Saving…" : "Save"}
          </button>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Projects</h2>
        <p className={styles.sectionDesc}>
          Adds a Projects tab where innovation projects move through your
          process. Off by default; turning it off hides the tab and keeps all
          data.
        </p>

        <div className={styles.field}>
          <Field
            label="Show the Projects tab"
            helper="Turning it off hides the tab and keeps all data."
          >
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                type="checkbox"
                role="switch"
                checked={funnelEnabled}
                onChange={(e) => setFunnelEnabled(e.target.checked)}
                style={{ width: 18, height: 18 }}
              />
            )}
          </Field>
        </div>

        <div className={styles.field}>
          <Field
            label="Tab label"
            helper={`Name shown on the tab, up to ${FUNNEL_TAB_LABEL_MAX} characters. Leave empty to use "${FUNNEL_TAB_LABEL_DEFAULT}".`}
          >
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                className={styles.input}
                value={funnelLabel}
                maxLength={FUNNEL_TAB_LABEL_MAX}
                disabled={!funnelEnabled}
                placeholder={FUNNEL_TAB_LABEL_DEFAULT}
                onChange={(e) => setFunnelLabel(e.target.value)}
              />
            )}
          </Field>
        </div>

        <StatusBanner
          variant={funnelStatus?.kind === "ok" ? "success" : "error"}
          message={funnelStatus ? funnelStatus.msg : null}
          onDismiss={() => setFunnelStatus(null)}
        />
        <div className={styles.actions}>
          <button
            className={styles.saveBtn}
            onClick={handleSaveFunnel}
            disabled={savingFunnel || !funnelDirty}
          >
            {savingFunnel ? "Saving…" : "Save"}
          </button>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Presentation mode</h2>
        <p className={styles.sectionDesc}>
          Self-running tour of the radar — a simulated cursor visits dots and
          labels at random, opens their detail panels, and may also scroll
          through the panel or expand the full detail modal. Useful for demos
          and unattended displays. When enabled, a ▶ button appears in the
          top-right of the radar. Any real mouse or keyboard activity stops the
          tour.
        </p>

        <div className={styles.field}>
          <Field
            label="Enable presentation mode"
            helper="Shows the ▶ button on the radar so anyone can start the tour."
          >
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                type="checkbox"
                checked={demoEnabled}
                onChange={(e) => setDemoEnabled(e.target.checked)}
                style={{ width: 18, height: 18 }}
              />
            )}
          </Field>
        </div>

        <div className={styles.field}>
          <Field
            label="Seconds per step"
            helper={`How long each detail panel stays open before moving on. ${DEMO_SECONDS_MIN}–${DEMO_SECONDS_MAX} seconds.`}
          >
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                className={styles.input}
                type="number"
                min={DEMO_SECONDS_MIN}
                max={DEMO_SECONDS_MAX}
                step={1}
                value={demoSeconds}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  setDemoSeconds(
                    Number.isFinite(parsed) ? parsed : DEMO_SECONDS_DEFAULT,
                  );
                }}
                onBlur={() =>
                  setDemoSeconds((s) => parseDemoSeconds(String(s)))
                }
              />
            )}
          </Field>
        </div>

        <div className={styles.field}>
          <Field
            label="Scroll the side panel (% of visits)"
            helper="Chance, per dot, that the simulated user scrolls through the side-panel content within the step time. When scrolling fires, the modal is skipped for that dot. 0 disables scrolling."
          >
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                className={styles.input}
                type="number"
                min={0}
                max={100}
                step={1}
                value={demoScrollPct}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  setDemoScrollPct(
                    Number.isFinite(parsed) ? parsed : DEMO_SCROLL_PCT_DEFAULT,
                  );
                }}
                onBlur={() =>
                  setDemoScrollPct((p) =>
                    clampPercent(p, DEMO_SCROLL_PCT_DEFAULT),
                  )
                }
              />
            )}
          </Field>
        </div>

        <div className={styles.field}>
          <Field
            label="Open full detail modal (% of visits)"
            helper="Chance, per dot, that the simulated user expands the side panel into the full detail modal within the step time. Only evaluated when scrolling did not fire. 0 disables the modal sub-flow."
          >
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                className={styles.input}
                type="number"
                min={0}
                max={100}
                step={1}
                value={demoModalPct}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  setDemoModalPct(
                    Number.isFinite(parsed) ? parsed : DEMO_MODAL_PCT_DEFAULT,
                  );
                }}
                onBlur={() =>
                  setDemoModalPct((p) =>
                    clampPercent(p, DEMO_MODAL_PCT_DEFAULT),
                  )
                }
              />
            )}
          </Field>
        </div>

        <StatusBanner
          variant={demoStatus?.kind === "ok" ? "success" : "error"}
          message={demoStatus ? demoStatus.msg : null}
          onDismiss={() => setDemoStatus(null)}
        />
        <div className={styles.actions}>
          <button
            className={styles.saveBtn}
            onClick={handleSaveDemo}
            disabled={savingDemo || !demoDirty}
          >
            {savingDemo ? "Saving…" : "Save"}
          </button>
        </div>
      </section>
    </div>
  );
}
