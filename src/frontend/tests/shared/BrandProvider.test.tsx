import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BrandProvider, useBrand } from "../../src/shared/BrandProvider";

const api = vi.hoisted(() => ({ listSettings: vi.fn() }));
vi.mock("../../src/api/settings", () => api);

const root = document.documentElement;

let brand: ReturnType<typeof useBrand>;
function Probe() {
  brand = useBrand();
  return <div>{brand.loaded ? "loaded" : "loading"}</div>;
}

async function renderProvider() {
  const view = render(
    <BrandProvider>
      <Probe />
    </BrandProvider>,
  );
  await screen.findByText("loaded");
  return view;
}

describe("BrandProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    root.removeAttribute("style");
    root.removeAttribute("data-header");
    root.removeAttribute("data-corners");
  });

  it("applies the saved settings with one request", async () => {
    api.listSettings.mockResolvedValue([
      { key: "radar.title", value: "Technology Radar" },
      { key: "branding.primary_color", value: "#003584" },
      { key: "branding.header_style", value: "brand" },
    ]);
    await renderProvider();
    await waitFor(() =>
      expect(root.style.getPropertyValue("--brand-primary")).toBe("#003584"),
    );
    expect(root.style.getPropertyValue("--brand-on-primary")).toBe("#ffffff");
    expect(root.getAttribute("data-header")).toBe("brand");
    expect(root.hasAttribute("data-corners")).toBe(false);
    expect(api.listSettings).toHaveBeenCalledTimes(1);
    expect(brand.saved).toEqual({
      "branding.primary_color": "#003584",
      "branding.header_style": "brand",
    });
  });

  it("never writes an invalid value to the document", async () => {
    api.listSettings.mockResolvedValue([
      { key: "branding.primary_color", value: "red; background:url(x)" },
      { key: "branding.font", value: "Arial; } body { display:none" },
      { key: "branding.corners", value: "round" },
    ]);
    await renderProvider();
    expect(root.getAttribute("style") ?? "").toBe("");
    expect(root.hasAttribute("data-corners")).toBe(false);
  });

  it("leaves the defaults alone when the request fails", async () => {
    api.listSettings.mockRejectedValue(new Error("offline"));
    await renderProvider();
    expect(root.getAttribute("style") ?? "").toBe("");
    expect(brand.saved).toEqual({});
  });

  it("previews unsaved settings and drops them again", async () => {
    api.listSettings.mockResolvedValue([
      { key: "branding.primary_color", value: "#003584" },
      { key: "branding.corners", value: "square" },
    ]);
    await renderProvider();

    act(() => brand.previewBrand({ "branding.accent_color": "#ff6428" }));
    expect(root.style.getPropertyValue("--brand-accent")).toBe("#ff6428");
    expect(root.style.getPropertyValue("--brand-primary")).toBe("");
    expect(root.style.getPropertyValue("--brand-link")).toBe("");
    expect(root.hasAttribute("data-corners")).toBe(false);

    act(() => brand.previewBrand(null));
    expect(root.style.getPropertyValue("--brand-accent")).toBe("");
    expect(root.style.getPropertyValue("--brand-primary")).toBe("#003584");
    expect(root.getAttribute("data-corners")).toBe("square");
  });

  it("keeps committed settings after the preview ends", async () => {
    api.listSettings.mockResolvedValue([]);
    await renderProvider();
    act(() => brand.previewBrand({ "branding.primary_color": "#112233" }));
    act(() => brand.commitBrand({ "branding.primary_color": "#112233" }));
    act(() => brand.previewBrand(null));
    expect(root.style.getPropertyValue("--brand-primary")).toBe("#112233");
    act(() => brand.commitBrand({ "branding.primary_color": "" }));
    expect(root.style.getPropertyValue("--brand-primary")).toBe("");
  });
});
