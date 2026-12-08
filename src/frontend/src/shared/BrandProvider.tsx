import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { listSettings } from "../api/settings";
import {
  BRAND_ATTRIBUTES,
  BRAND_SETTING_KEYS,
  BRAND_VARIABLES,
  deriveBrand,
  parseHex,
} from "./brand";

export type BrandSettings = Record<string, string>;

export type BrandDefaults = { primary: string | null; accent: string | null };

export type BrandContextValue = {
  /** The saved `branding.*` settings, empty until loaded. */
  saved: BrandSettings;
  /** False while the settings are still being read. */
  loaded: boolean;
  /** Stylesheet colours in use when no setting is given, when readable. */
  defaults: BrandDefaults;
  /** Show unsaved settings on the whole app; `null` returns to the saved ones. */
  previewBrand: (settings: BrandSettings | null) => void;
  /** Record settings that were just saved, so they stay after a preview ends. */
  commitBrand: (settings: BrandSettings) => void;
};

const noop = () => undefined;

const BrandContext = createContext<BrandContextValue>({
  saved: {},
  loaded: true,
  defaults: { primary: null, accent: null },
  previewBrand: noop,
  commitBrand: noop,
});

function onlyBrandKeys(settings: BrandSettings): BrandSettings {
  const out: BrandSettings = {};
  for (const key of BRAND_SETTING_KEYS) {
    const value = settings[key];
    if (typeof value === "string" && value !== "") out[key] = value;
  }
  return out;
}

function readDefaults(): BrandDefaults {
  if (typeof document === "undefined") return { primary: null, accent: null };
  const computed = getComputedStyle(document.documentElement);
  const read = (name: string) =>
    parseHex(computed.getPropertyValue(name).trim());
  return { primary: read("--brand-primary"), accent: read("--brand-accent") };
}

/** Set the derived brand on an element and clear whatever it no longer sets. */
export function applyBrand(root: HTMLElement, settings: BrandSettings): void {
  const { variables, attributes } = deriveBrand(settings);
  for (const name of BRAND_VARIABLES) {
    const value = variables[name];
    if (value === undefined) root.style.removeProperty(name);
    else root.style.setProperty(name, value);
  }
  for (const name of BRAND_ATTRIBUTES) {
    const value = attributes[name];
    if (value === undefined) root.removeAttribute(name);
    else root.setAttribute(name, value);
  }
}

/**
 * Loads the branding settings once and applies them to the document root.
 *
 * A preview replaces the saved settings for as long as it is set, so the
 * branding menu can show unsaved choices on the real screens.
 */
export function BrandProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<BrandSettings>({});
  const [loaded, setLoaded] = useState(false);
  const [preview, setPreview] = useState<BrandSettings | null>(null);
  const [defaults] = useState(readDefaults);

  useEffect(() => {
    let cancelled = false;
    listSettings()
      .then((rows) => {
        if (cancelled) return;
        const all: BrandSettings = {};
        for (const row of rows) all[row.key] = row.value;
        setSaved(onlyBrandKeys(all));
      })
      .catch(noop)
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const active = preview ?? saved;
  useEffect(() => {
    applyBrand(document.documentElement, active);
  }, [active]);

  const previewBrand = useCallback((settings: BrandSettings | null) => {
    setPreview(settings ? onlyBrandKeys(settings) : null);
  }, []);

  const commitBrand = useCallback((settings: BrandSettings) => {
    setSaved(onlyBrandKeys(settings));
  }, []);

  const value = useMemo(
    () => ({ saved, loaded, defaults, previewBrand, commitBrand }),
    [saved, loaded, defaults, previewBrand, commitBrand],
  );

  return (
    <BrandContext.Provider value={value}>{children}</BrandContext.Provider>
  );
}

export function useBrand(): BrandContextValue {
  return useContext(BrandContext);
}
