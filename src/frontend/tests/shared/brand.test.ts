import { describe, expect, it } from "vitest";
import {
  BRAND_KEYS,
  brandWarnings,
  contrastRatio,
  deriveBrand,
  parseHex,
  relativeLuminance,
} from "../../src/shared/brand";
import { FONT_OPTIONS } from "../../src/styles/fonts";

const WHITE = "#ffffff";

describe("parseHex", () => {
  it("accepts six-digit hex in either case and normalises it", () => {
    expect(parseHex("#003584")).toBe("#003584");
    expect(parseHex("#FF6428")).toBe("#ff6428");
  });

  it.each([
    "",
    "003584",
    "#fff",
    "#00358",
    "#0035841",
    "#00358g",
    " #003584",
    "red",
    "rgb(0,0,0)",
    "red; background:url(x)",
    "#003584; background:url(x)",
    "#003584\n",
    "var(--x)",
  ])("refuses %j", (value) => {
    expect(parseHex(value)).toBeNull();
  });

  it("refuses values that are not strings", () => {
    expect(parseHex(undefined)).toBeNull();
    expect(parseHex(null)).toBeNull();
    expect(parseHex(3584)).toBeNull();
  });
});

describe("contrast helpers", () => {
  it("gives the luminance of black and white", () => {
    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance(WHITE)).toBeCloseTo(1, 5);
  });

  it("gives 21:1 for black on white, in either order", () => {
    expect(contrastRatio("#000000", WHITE)).toBeCloseTo(21, 5);
    expect(contrastRatio(WHITE, "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBe(1);
  });

  it("matches a known ratio", () => {
    expect(contrastRatio("#767676", WHITE)).toBeCloseTo(4.54, 1);
  });
});

describe("deriveBrand", () => {
  it("returns nothing for empty settings", () => {
    expect(deriveBrand({})).toEqual({ variables: {}, attributes: {} });
  });

  it("derives a mid-tone primary", () => {
    const { variables } = deriveBrand({ [BRAND_KEYS.primary]: "#003584" });
    expect(variables["--brand-primary"]).toBe("#003584");
    expect(variables["--brand-on-primary"]).toBe(WHITE);
    expect(variables["--brand-link"]).toBe("#003584");
    const hover = variables["--brand-primary-hover"]!;
    expect(relativeLuminance(hover)).toBeLessThan(relativeLuminance("#003584"));
    const soft = variables["--brand-primary-soft"]!;
    expect(relativeLuminance(soft)).toBeGreaterThan(0.8);
    expect(soft).not.toBe(WHITE);
  });

  it("darkens a mid-tone that is too light for text until links reach 4.5:1", () => {
    const { variables } = deriveBrand({ [BRAND_KEYS.primary]: "#3C8CFA" });
    const link = variables["--brand-link"]!;
    expect(link).not.toBe("#3c8cfa");
    expect(contrastRatio(link, WHITE)).toBeGreaterThanOrEqual(4.5);
  });

  it("handles a very light primary", () => {
    const { variables } = deriveBrand({ [BRAND_KEYS.primary]: "#ffe680" });
    expect(variables["--brand-primary"]).toBe("#ffe680");
    expect(variables["--brand-on-primary"]).toBe("#171a1f");
    expect(
      contrastRatio(variables["--brand-on-primary"]!, "#ffe680"),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(variables["--brand-link"]!, WHITE),
    ).toBeGreaterThanOrEqual(4.5);
    expect(relativeLuminance(variables["--brand-primary-hover"]!)).toBeLessThan(
      relativeLuminance("#ffe680"),
    );
  });

  it("handles a very dark primary", () => {
    const { variables } = deriveBrand({ [BRAND_KEYS.primary]: "#050505" });
    expect(variables["--brand-on-primary"]).toBe(WHITE);
    expect(variables["--brand-link"]).toBe("#050505");
    expect(
      relativeLuminance(variables["--brand-primary-hover"]!),
    ).toBeGreaterThan(relativeLuminance("#050505"));
  });

  it("derives pure white without leaving the hex range", () => {
    const { variables } = deriveBrand({ [BRAND_KEYS.primary]: WHITE });
    for (const value of Object.values(variables)) {
      expect(parseHex(value)).not.toBeNull();
    }
    expect(
      contrastRatio(variables["--brand-link"]!, WHITE),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("passes a valid accent through and maps a font key to its stack", () => {
    const font = FONT_OPTIONS[0]!;
    const { variables } = deriveBrand({
      [BRAND_KEYS.accent]: "#FF6428",
      [BRAND_KEYS.font]: font.key,
    });
    expect(variables["--brand-accent"]).toBe("#ff6428");
    expect(variables["--font-family"]).toBe(font.stack);
    expect(variables["--brand-primary"]).toBeUndefined();
  });

  it("sets the attributes only for known options", () => {
    expect(
      deriveBrand({
        [BRAND_KEYS.header]: "brand",
        [BRAND_KEYS.corners]: "square",
      }).attributes,
    ).toEqual({ "data-header": "brand", "data-corners": "square" });
    expect(
      deriveBrand({
        [BRAND_KEYS.header]: "dark",
        [BRAND_KEYS.corners]: "round",
      }).attributes,
    ).toEqual({});
  });

  it("drops every injection attempt", () => {
    const attempt = "red; background:url(x)";
    const derived = deriveBrand({
      [BRAND_KEYS.primary]: attempt,
      [BRAND_KEYS.accent]: "#ff6428; background:url(x)",
      [BRAND_KEYS.font]: "Arial; } body { display: none",
      [BRAND_KEYS.header]: 'brand" onload="x',
      [BRAND_KEYS.corners]: attempt,
    });
    expect(derived).toEqual({ variables: {}, attributes: {} });
  });

  it("keeps valid entries when another one is invalid", () => {
    const { variables } = deriveBrand({
      [BRAND_KEYS.primary]: "nonsense",
      [BRAND_KEYS.accent]: "#ff6428",
    });
    expect(variables).toEqual({ "--brand-accent": "#ff6428" });
  });
});

describe("brandWarnings", () => {
  it("has nothing to say about defaults or a dark primary", () => {
    expect(brandWarnings({})).toEqual([]);
    expect(
      brandWarnings({
        [BRAND_KEYS.primary]: "#003584",
        [BRAND_KEYS.accent]: "#b3400f",
      }),
    ).toEqual([]);
  });

  it("says when near-black text replaces white on a light primary", () => {
    const warnings = brandWarnings({ [BRAND_KEYS.primary]: "#ffe680" });
    expect(warnings.every((w) => w.field === "primary")).toBe(true);
    expect(warnings.map((w) => w.message).join(" ")).toMatch(/near-black/);
    expect(warnings.map((w) => w.message).join(" ")).toMatch(/darker shade/);
  });

  it("says when the accent is hard to see on white", () => {
    expect(brandWarnings({ [BRAND_KEYS.accent]: "#ffe680" })).toEqual([
      { field: "accent", message: expect.stringMatching(/hard to see/) },
    ]);
  });

  it("ignores invalid values", () => {
    expect(
      brandWarnings({
        [BRAND_KEYS.primary]: "red; background:url(x)",
        [BRAND_KEYS.accent]: "yellow",
      }),
    ).toEqual([]);
  });
});
