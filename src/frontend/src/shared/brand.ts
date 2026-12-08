import { FONT_OPTIONS } from "../styles/fonts";

export const BRAND_KEYS = {
  primary: "branding.primary_color",
  accent: "branding.accent_color",
  header: "branding.header_style",
  font: "branding.font",
  corners: "branding.corners",
} as const;

export type BrandField = keyof typeof BRAND_KEYS;

export const BRAND_SETTING_KEYS: string[] = Object.values(BRAND_KEYS);

export const BRAND_VARIABLES = [
  "--brand-primary",
  "--brand-primary-hover",
  "--brand-primary-soft",
  "--brand-on-primary",
  "--brand-link",
  "--brand-accent",
  "--font-family",
] as const;

export const BRAND_ATTRIBUTES = ["data-header", "data-corners"] as const;

export type BrandVariable = (typeof BRAND_VARIABLES)[number];
export type BrandAttribute = (typeof BRAND_ATTRIBUTES)[number];

export type DerivedBrand = {
  variables: Partial<Record<BrandVariable, string>>;
  attributes: Partial<Record<BrandAttribute, string>>;
};

export type BrandWarning = { field: BrandField; message: string };

/**
 * Colour data for the contrast sums; CSS cannot be read here. WHITE is the
 * default of `--neutral-page` and `--brand-on-primary`, INK the default of
 * `--neutral-ink` in `tokens.css`; BLACK is only the end point for darkening.
 */
const WHITE = "#ffffff";
const BLACK = "#000000";
const INK = "#171a1f";
const TEXT_CONTRAST = 4.5;
const MARK_CONTRAST = 3;
const VERY_DARK_LUMINANCE = 0.03;
const HEADER_STYLES = ["light", "brand"];
const CORNER_STYLES = ["soft", "square"];

/** Normalised `#rrggbb` for a strict six-digit hex colour, otherwise null. */
export function parseHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}

function channels(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function toHex(rgb: number[]): string {
  return `#${rgb
    .map((c) =>
      Math.round(Math.min(255, Math.max(0, c)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Blend `amount` (0 to 1) of `target` into `hex`. Both must be parsed hex. */
export function mix(hex: string, target: string, amount: number): string {
  const from = channels(hex);
  const to = channels(target);
  return toHex(from.map((c, i) => c + ((to[i] ?? c) - c) * amount));
}

/** WCAG relative luminance of a parsed hex colour, 0 (black) to 1 (white). */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two parsed hex colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** White or near-black, whichever reads better on the given colour. */
export function onColour(hex: string): string {
  return contrastRatio(WHITE, hex) >= contrastRatio(INK, hex) ? WHITE : INK;
}

/** The colour darkened in steps until it has at least 4.5:1 on white. */
export function linkColour(hex: string): string {
  let current = hex;
  for (let step = 0; step < 20; step += 1) {
    if (contrastRatio(current, WHITE) >= TEXT_CONTRAST) return current;
    current = mix(current, BLACK, 0.1);
  }
  return current;
}

function hoverColour(hex: string): string {
  return relativeLuminance(hex) < VERY_DARK_LUMINANCE
    ? mix(hex, WHITE, 0.18)
    : mix(hex, BLACK, 0.16);
}

function fontStack(key: string | undefined): string | null {
  return FONT_OPTIONS.find((option) => option.key === key)?.stack ?? null;
}

/**
 * CSS variables and root attributes for a set of branding settings.
 *
 * Values are untrusted. Only a strict hex colour, a known font key or a known
 * option name produces an entry; anything else is left out so the stylesheet
 * default applies.
 */
export function deriveBrand(settings: Record<string, string>): DerivedBrand {
  const variables: DerivedBrand["variables"] = {};
  const attributes: DerivedBrand["attributes"] = {};

  const primary = parseHex(settings[BRAND_KEYS.primary]);
  if (primary) {
    variables["--brand-primary"] = primary;
    variables["--brand-primary-hover"] = hoverColour(primary);
    variables["--brand-primary-soft"] = mix(WHITE, primary, 0.08);
    variables["--brand-on-primary"] = onColour(primary);
    variables["--brand-link"] = linkColour(primary);
  }

  const accent = parseHex(settings[BRAND_KEYS.accent]);
  if (accent) variables["--brand-accent"] = accent;

  const stack = fontStack(settings[BRAND_KEYS.font]);
  if (stack) variables["--font-family"] = stack;

  const header = settings[BRAND_KEYS.header];
  if (header !== undefined && HEADER_STYLES.includes(header)) {
    attributes["data-header"] = header;
  }

  const corners = settings[BRAND_KEYS.corners];
  if (corners !== undefined && CORNER_STYLES.includes(corners)) {
    attributes["data-corners"] = corners;
  }

  return { variables, attributes };
}

/** Plain-language notes on the chosen colours, each tied to its field. */
export function brandWarnings(
  settings: Record<string, string>,
): BrandWarning[] {
  const warnings: BrandWarning[] = [];

  const primary = parseHex(settings[BRAND_KEYS.primary]);
  if (primary) {
    const text = onColour(primary);
    if (text !== WHITE) {
      warnings.push({
        field: "primary",
        message:
          "White text is hard to read on this colour, so buttons and a brand colour header use near-black text instead.",
      });
    }
    if (contrastRatio(text, primary) < TEXT_CONTRAST) {
      warnings.push({
        field: "primary",
        message:
          "Neither white nor near-black text reads well on this colour. A slightly darker or lighter shade works better.",
      });
    }
    if (linkColour(primary) !== primary) {
      warnings.push({
        field: "primary",
        message:
          "This colour is too light for text on white, so links use a darker shade of it.",
      });
    }
  }

  const accent = parseHex(settings[BRAND_KEYS.accent]);
  if (accent && contrastRatio(accent, WHITE) < MARK_CONTRAST) {
    warnings.push({
      field: "accent",
      message:
        "This accent is hard to see on a white background. A darker shade stands out better.",
    });
  }

  return warnings;
}
