import { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client";
import { upsertSetting } from "./api";
import { Button } from "../shared/Button";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import {
  BRAND_KEYS,
  brandWarnings,
  parseHex,
  type BrandField,
} from "../shared/brand";
import { useBrand, type BrandSettings } from "../shared/BrandProvider";
import { FONT_OPTIONS } from "../styles/fonts";
import { AboutThisPage } from "./AboutThisPage";
import styles from "./BrandingPage.module.css";

type Draft = Record<BrandField, string>;
type ColourField = "primary" | "accent";

const FIELDS = Object.keys(BRAND_KEYS) as BrandField[];
const DEFAULT_HEADER = "light";
const DEFAULT_CORNERS = "soft";
const SWATCH_FALLBACK = "#000000";
const HEX_HELP =
  "Enter a colour as # followed by six characters from 0 to 9 or a to f, for example #1a5fb4.";

const EMPTY_DRAFT: Draft = {
  primary: "",
  accent: "",
  header: "",
  font: "",
  corners: "",
};

function knownFont(key: string): string {
  return FONT_OPTIONS.some((option) => option.key === key) ? key : "";
}

const CLASSIC_BLUE: Draft = {
  primary: "#003584",
  accent: "#ff6428",
  header: "brand",
  font: knownFont("system"),
  corners: "",
};

function toDraft(settings: BrandSettings): Draft {
  const header = settings[BRAND_KEYS.header];
  const corners = settings[BRAND_KEYS.corners];
  return {
    primary: parseHex(settings[BRAND_KEYS.primary]) ?? "",
    accent: parseHex(settings[BRAND_KEYS.accent]) ?? "",
    header: header === "brand" ? "brand" : "",
    font: knownFont(settings[BRAND_KEYS.font] ?? ""),
    corners: corners === "square" ? "square" : "",
  };
}

function toSettings(draft: Draft): BrandSettings {
  const settings: BrandSettings = {};
  for (const field of FIELDS) settings[BRAND_KEYS[field]] = draft[field];
  return settings;
}

function errorMessage(e: unknown): string {
  if (e instanceof ApiError && typeof e.detail === "string") return e.detail;
  return e instanceof Error ? e.message : "Save failed";
}

type ColourFieldProps = {
  label: string;
  value: string;
  text: string;
  fallback: string | null;
  warnings: string[];
  onText: (text: string) => void;
  onClear: () => void;
};

function ColourFieldRow({
  label,
  value,
  text,
  fallback,
  warnings,
  onText,
  onClear,
}: ColourFieldProps) {
  const id = useId();
  const [touched, setTouched] = useState(false);
  const trimmed = text.trim();
  const invalid = trimmed !== "" && parseHex(trimmed) === null;
  const showError = invalid && (touched || trimmed.length >= 7);

  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={`${id}-hex`}>
        {label}
      </label>
      <div className={styles.colourRow}>
        <input
          type="color"
          className={styles.swatch}
          aria-label={`${label} picker`}
          value={value || fallback || SWATCH_FALLBACK}
          onChange={(e) => onText(e.target.value)}
        />
        <input
          id={`${id}-hex`}
          type="text"
          className={styles.input}
          value={text}
          placeholder="Default"
          spellCheck={false}
          autoComplete="off"
          maxLength={32}
          aria-invalid={showError || undefined}
          aria-describedby={`${id}-notes`}
          onChange={(e) => onText(e.target.value)}
          onBlur={() => setTouched(true)}
        />
        <Button
          variant="ghost"
          aria-label={`Use default ${label.toLowerCase()}`}
          disabled={text === ""}
          onClick={() => {
            setTouched(false);
            onClear();
          }}
        >
          Use default
        </Button>
      </div>
      <div id={`${id}-notes`}>
        {showError && (
          <p role="alert" className={styles.fieldError}>
            {HEX_HELP}
          </p>
        )}
        {!invalid &&
          warnings.map((warning) => (
            <p key={warning} className={styles.fieldWarning}>
              {warning}
            </p>
          ))}
      </div>
    </div>
  );
}

type RadioFieldProps = {
  legend: string;
  name: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
};

function RadioField({
  legend,
  name,
  value,
  options,
  onChange,
}: RadioFieldProps) {
  return (
    <fieldset className={styles.fieldset}>
      <legend className={styles.label}>{legend}</legend>
      <div className={styles.radioRow}>
        {options.map((option) => (
          <label key={option.value} className={styles.radioOption}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function SampleStrip({ brandHeader }: { brandHeader: boolean }) {
  return (
    <section className={styles.sample} aria-label="Preview">
      <h2 className={styles.sampleTitle}>Preview</h2>
      <div
        className={`${styles.sampleHeader} ${brandHeader ? styles.sampleHeaderBrand : ""}`}
        data-testid="branding-sample-header"
      >
        <span className={styles.sampleLogo}>Logo</span>
        <span className={styles.sampleNavCurrent}>Radar</span>
        <span className={styles.sampleNav}>Projects</span>
      </div>
      <div className={styles.sampleBody}>
        <div className={styles.sampleButtons}>
          <button type="button" className={styles.samplePrimary}>
            Primary button
          </button>
          <button type="button" className={styles.sampleSecondary}>
            Secondary button
          </button>
        </div>
        <p className={styles.sampleText}>
          Body text with{" "}
          <a
            href="#preview"
            className={styles.sampleLink}
            onClick={(e) => e.preventDefault()}
          >
            a link
          </a>{" "}
          in it.
        </p>
        <ul className={styles.sampleList}>
          <li>A row</li>
          <li className={styles.sampleSelected} aria-current="true">
            The selected row
          </li>
          <li>Another row</li>
        </ul>
      </div>
    </section>
  );
}

function BrandingForm() {
  const { saved, defaults, previewBrand, commitBrand } = useBrand();
  const savedDraft = toDraft(saved);
  const [draft, setDraft] = useState<Draft>(savedDraft);
  const [text, setText] = useState<Record<ColourField, string>>({
    primary: savedDraft.primary,
    accent: savedDraft.accent,
  });
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{
    kind: "success" | "error";
    msg: string;
  } | null>(null);

  const changed = FIELDS.filter((field) => draft[field] !== savedDraft[field]);
  const invalidText = (["primary", "accent"] as const).some((field) => {
    const value = text[field].trim();
    return value !== "" && parseHex(value) === null;
  });
  const dirty = changed.length > 0 || invalidText;
  const settings = toSettings(draft);
  const settingsKey = JSON.stringify(settings);
  const hasChanges = changed.length > 0;

  useEffect(() => {
    previewBrand(
      hasChanges ? (JSON.parse(settingsKey) as BrandSettings) : null,
    );
  }, [hasChanges, settingsKey, previewBrand]);

  useEffect(() => () => previewBrand(null), [previewBrand]);

  const warnings = brandWarnings(settings);
  const warningsFor = (field: BrandField) =>
    warnings.filter((w) => w.field === field).map((w) => w.message);

  function setField(field: BrandField, value: string) {
    setStatus(null);
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function setColourText(field: ColourField, value: string) {
    setStatus(null);
    setText((current) => ({ ...current, [field]: value }));
    const trimmed = value.trim();
    const parsed = parseHex(trimmed);
    if (trimmed === "" || parsed !== null) {
      setDraft((current) => ({ ...current, [field]: parsed ?? "" }));
    }
  }

  function fill(next: Draft) {
    setStatus(null);
    setDraft(next);
    setText({ primary: next.primary, accent: next.accent });
  }

  async function handleSave() {
    if (!hasChanges || invalidText) return;
    setSaving(true);
    setStatus(null);
    const written: BrandSettings = {};
    try {
      for (const field of changed) {
        const key = BRAND_KEYS[field];
        await upsertSetting(key, draft[field]);
        written[key] = draft[field];
      }
      setStatus({ kind: "success", msg: "Saved." });
    } catch (e) {
      setStatus({ kind: "error", msg: errorMessage(e) });
    } finally {
      commitBrand({ ...toSettings(savedDraft), ...written });
      setSaving(false);
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <h1>Branding</h1>
        <p>
          Change the logo area, the header, primary buttons, links and the
          selected state.
        </p>
        <AboutThisPage>
          These settings change the logo area, the header, primary buttons,
          links and the selected state. Data colours on the radar do not change.
        </AboutThisPage>
      </div>

      <StatusBanner
        variant={status?.kind ?? "success"}
        message={status?.msg ?? null}
        onDismiss={() => setStatus(null)}
      />

      <div className={styles.columns}>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave();
          }}
        >
          <div className={styles.group}>
            <h2 className={styles.groupTitle}>Start from a preset</h2>
            <p className={styles.hint}>
              A preset fills the fields below. Nothing is saved until you choose
              Save.
            </p>
            <div className={styles.buttonRow}>
              <Button
                type="button"
                variant="secondary"
                onClick={() => fill(EMPTY_DRAFT)}
              >
                Neutral
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => fill(CLASSIC_BLUE)}
              >
                Classic blue
              </Button>
            </div>
          </div>

          <div className={styles.group}>
            <h2 className={styles.groupTitle}>Colours</h2>
            <ColourFieldRow
              label="Primary colour"
              value={draft.primary}
              text={text.primary}
              fallback={defaults.primary}
              warnings={warningsFor("primary")}
              onText={(value) => setColourText("primary", value)}
              onClear={() => setColourText("primary", "")}
            />
            <ColourFieldRow
              label="Accent colour"
              value={draft.accent}
              text={text.accent}
              fallback={defaults.accent}
              warnings={warningsFor("accent")}
              onText={(value) => setColourText("accent", value)}
              onClear={() => setColourText("accent", "")}
            />
          </div>

          <div className={styles.group}>
            <h2 className={styles.groupTitle}>Header, font and corners</h2>
            <RadioField
              legend="Header style"
              name="branding-header"
              value={draft.header || DEFAULT_HEADER}
              options={[
                { value: "light", label: "Light" },
                { value: "brand", label: "Brand colour" },
              ]}
              onChange={(value) =>
                setField("header", value === DEFAULT_HEADER ? "" : value)
              }
            />
            <div className={styles.field}>
              <label className={styles.label} htmlFor="branding-font">
                Font
              </label>
              <select
                id="branding-font"
                className={styles.input}
                value={draft.font || FONT_OPTIONS[0]?.key || ""}
                onChange={(e) => setField("font", e.target.value)}
              >
                {FONT_OPTIONS.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <RadioField
              legend="Corners"
              name="branding-corners"
              value={draft.corners || DEFAULT_CORNERS}
              options={[
                { value: "soft", label: "Soft" },
                { value: "square", label: "Square" },
              ]}
              onChange={(value) =>
                setField("corners", value === DEFAULT_CORNERS ? "" : value)
              }
            />
          </div>

          <div className={styles.group}>
            <h2 className={styles.groupTitle}>Logo</h2>
            <p className={styles.hint}>
              The logo is set under{" "}
              <Link to="/manage/settings" className={styles.link}>
                Manage, Settings
              </Link>
              .
            </p>
          </div>

          <div className={styles.actions}>
            <Button
              type="submit"
              variant="primary"
              disabled={saving || !hasChanges || invalidText}
            >
              {saving ? "Saving…" : "Save"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={saving || !dirty}
              onClick={() => fill(savedDraft)}
            >
              Discard changes
            </Button>
            {hasChanges && !invalidText && (
              <span className={styles.hint}>
                You are looking at unsaved changes.
              </span>
            )}
          </div>
        </form>

        <SampleStrip brandHeader={draft.header === "brand"} />
      </div>
    </div>
  );
}

/** Manage page for the colours, header style, font and corners of the app. */
export function BrandingPage() {
  const { loaded } = useBrand();
  if (!loaded) return <LoadingState>Loading branding…</LoadingState>;
  return <BrandingForm />;
}
