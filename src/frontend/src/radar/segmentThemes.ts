/**
 * Predefined color themes for radar segments.
 *
 * Each theme bundles every color that radar elements need for a single segment:
 * a dim background fill for the wedge, a brighter dot color for technologies in
 * that segment, and complementary label/chip styling. Segments persist a
 * `theme_key` referring to one of these entries, so the visual appearance is
 * decoupled from segment ordering.
 *
 * The values are literal colours, not tokens, because an exported image has
 * to carry the colour itself.
 */

export type SegmentTheme = {
  key: string;
  label: string;
  sliceFill: string;
  sliceStroke: string;
  dot: string;
  labelText: string;
  chipBg: string;
  chipText: string;
};

export const SEGMENT_THEMES: SegmentTheme[] = [
  {
    key: "dark-blue",
    label: "Deep Blue",
    sliceFill: "#dde5f3",
    sliceStroke: "#9db0cf",
    dot: "#24478a",
    labelText: "#1f3d78",
    chipBg: "#dde5f3",
    chipText: "#1f3d78",
  },
  {
    key: "bright-blue",
    label: "Sky Blue",
    sliceFill: "#d9e9f7",
    sliceStroke: "#9cc4e2",
    dot: "#2d86c4",
    labelText: "#1d5d8c",
    chipBg: "#d9e9f7",
    chipText: "#1d5d8c",
  },
  {
    key: "green",
    label: "Forest Green",
    sliceFill: "#dbeed8",
    sliceStroke: "#9cc893",
    dot: "#2b8a3e",
    labelText: "#1f6330",
    chipBg: "#dbeed8",
    chipText: "#1f6330",
  },
  {
    key: "violet",
    label: "Violet",
    sliceFill: "#e5dcf6",
    sliceStroke: "#b5a1de",
    dot: "#7446c9",
    labelText: "#56309e",
    chipBg: "#e5dcf6",
    chipText: "#56309e",
  },
  {
    key: "gold",
    label: "Gold",
    sliceFill: "#f6e9c8",
    sliceStroke: "#d9bd7c",
    dot: "#d99a1b",
    labelText: "#8a6210",
    chipBg: "#f6e9c8",
    chipText: "#8a6210",
  },
  {
    key: "rose",
    label: "Rose",
    sliceFill: "#f6dde5",
    sliceStroke: "#dc9bae",
    dot: "#c2456f",
    labelText: "#8c2349",
    chipBg: "#f6dde5",
    chipText: "#8c2349",
  },
  {
    key: "teal",
    label: "Teal",
    sliceFill: "#d5ecea",
    sliceStroke: "#8fc4bf",
    dot: "#0e8a85",
    labelText: "#0a605c",
    chipBg: "#d5ecea",
    chipText: "#0a605c",
  },
  {
    key: "amber",
    label: "Amber",
    sliceFill: "#f6dfd0",
    sliceStroke: "#dda47f",
    dot: "#cf6a26",
    labelText: "#8a4513",
    chipBg: "#f6dfd0",
    chipText: "#8a4513",
  },
  {
    key: "slate",
    label: "Slate",
    sliceFill: "#e1e6ed",
    sliceStroke: "#a3aebd",
    dot: "#51607a",
    labelText: "#2b3545",
    chipBg: "#e1e6ed",
    chipText: "#2b3545",
  },
  {
    key: "magenta",
    label: "Magenta",
    sliceFill: "#f5dceb",
    sliceStroke: "#d79abf",
    dot: "#b8257a",
    labelText: "#84155a",
    chipBg: "#f5dceb",
    chipText: "#84155a",
  },
];

export const DEFAULT_SEGMENT_THEME: SegmentTheme = SEGMENT_THEMES[0]!;

export function themeByKey(key: string | null | undefined): SegmentTheme {
  if (!key) return DEFAULT_SEGMENT_THEME;
  const match = SEGMENT_THEMES.find((t) => t.key === key);
  return match ?? DEFAULT_SEGMENT_THEME;
}
