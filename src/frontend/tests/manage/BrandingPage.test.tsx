import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BrandingPage } from "../../src/manage/BrandingPage";
import { MANAGE_NAV } from "../../src/manage/manageNav";
import { BrandProvider } from "../../src/shared/BrandProvider";
import { ProtectedRoute } from "../../src/shared/ProtectedRoute";

const api = vi.hoisted(() => ({
  listSettings: vi.fn(),
  getSetting: vi.fn(),
  upsertSetting: vi.fn(),
}));
vi.mock("../../src/api/settings", () => api);

let mockAuth = { isLoading: false, isWriter: true, isAdmin: true };
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => mockAuth,
}));

const root = document.documentElement;

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/manage/branding"]}>
      <BrandProvider>
        <Routes>
          <Route
            path="/manage/branding"
            element={
              <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
                <BrandingPage />
              </ProtectedRoute>
            }
          />
          <Route path="/manage/cycles" element={<div>Cycles page</div>} />
        </Routes>
      </BrandProvider>
    </MemoryRouter>,
  );
}

function hexField(label: string): HTMLInputElement {
  return screen.getByRole("textbox", { name: label });
}

function radio(name: string): HTMLInputElement {
  return screen.getByRole("radio", { name });
}

describe("BrandingPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth = { isLoading: false, isWriter: true, isAdmin: true };
    root.removeAttribute("style");
    root.removeAttribute("data-header");
    root.removeAttribute("data-corners");
    api.listSettings.mockResolvedValue([]);
    api.upsertSetting.mockImplementation((key: string, value: string) =>
      Promise.resolve({ key, value }),
    );
  });

  it("starts empty when nothing is saved, with nothing to save", async () => {
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "Branding" }),
    ).toBeInTheDocument();
    expect(hexField("Primary colour").value).toBe("");
    expect(hexField("Accent colour").value).toBe("");
    expect(radio("Light").checked).toBe(true);
    expect(radio("Soft").checked).toBe(true);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(
      screen.getByRole("link", { name: "Manage, Settings" }),
    ).toHaveAttribute("href", "/manage/settings");
  });

  it("fills the fields from a preset and previews without saving", async () => {
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Classic blue" }),
    );
    expect(hexField("Primary colour").value).toBe("#003584");
    expect(hexField("Accent colour").value).toBe("#ff6428");
    expect(radio("Brand colour").checked).toBe(true);
    expect(radio("Soft").checked).toBe(true);
    expect(api.upsertSetting).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(root.style.getPropertyValue("--brand-primary")).toBe("#003584"),
    );
    expect(root.getAttribute("data-header")).toBe("brand");

    fireEvent.click(screen.getByRole("button", { name: "Neutral" }));
    expect(hexField("Primary colour").value).toBe("");
    expect(hexField("Accent colour").value).toBe("");
    expect(radio("Light").checked).toBe(true);
    await waitFor(() =>
      expect(root.style.getPropertyValue("--brand-primary")).toBe(""),
    );
    expect(root.hasAttribute("data-header")).toBe(false);
  });

  it("refuses an invalid hex with a message and does not preview it", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Branding" });
    const field = hexField("Primary colour");
    fireEvent.change(field, { target: { value: "red; background:url(x)" } });
    fireEvent.blur(field);
    expect(screen.getByRole("alert")).toHaveTextContent(/Enter a colour as #/);
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(root.getAttribute("style") ?? "").toBe("");

    fireEvent.change(field, { target: { value: "#1A5FB4" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("keeps the picker and the hex field in sync", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Branding" });
    fireEvent.change(screen.getByLabelText("Accent colour picker"), {
      target: { value: "#00aa55" },
    });
    expect(hexField("Accent colour").value).toBe("#00aa55");
    fireEvent.change(hexField("Accent colour"), {
      target: { value: "#AA0055" },
    });
    expect(
      (screen.getByLabelText("Accent colour picker") as HTMLInputElement).value,
    ).toBe("#aa0055");
    fireEvent.click(
      screen.getByRole("button", { name: "Use default accent colour" }),
    );
    expect(hexField("Accent colour").value).toBe("");
  });

  it("shows a warning next to the colour it concerns", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Branding" });
    fireEvent.change(hexField("Primary colour"), {
      target: { value: "#ffe680" },
    });
    expect(screen.getByText(/near-black text instead/)).toBeInTheDocument();
    expect(hexField("Primary colour").getAttribute("aria-describedby")).toBe(
      screen.getByText(/near-black text instead/).parentElement?.id,
    );
  });

  it("saves only the keys that changed", async () => {
    api.listSettings.mockResolvedValue([
      { key: "branding.primary_color", value: "#003584" },
      { key: "branding.accent_color", value: "#ff6428" },
      { key: "branding.header_style", value: "brand" },
    ]);
    renderPage();
    await screen.findByRole("heading", { name: "Branding" });
    expect(hexField("Primary colour").value).toBe("#003584");

    fireEvent.change(hexField("Accent colour"), {
      target: { value: "#b3400f" },
    });
    fireEvent.click(radio("Square"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(api.upsertSetting.mock.calls).toEqual([
      ["branding.accent_color", "#b3400f"],
      ["branding.corners", "square"],
    ]);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(root.style.getPropertyValue("--brand-accent")).toBe("#b3400f");
    expect(root.getAttribute("data-corners")).toBe("square");
  });

  it("clears a key by saving an empty value", async () => {
    api.listSettings.mockResolvedValue([
      { key: "branding.primary_color", value: "#003584" },
    ]);
    renderPage();
    await screen.findByRole("heading", { name: "Branding" });
    fireEvent.click(
      screen.getByRole("button", { name: "Use default primary colour" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(api.upsertSetting.mock.calls).toEqual([
      ["branding.primary_color", ""],
    ]);
    expect(root.style.getPropertyValue("--brand-primary")).toBe("");
  });

  it("discards changes and drops the preview on leaving", async () => {
    api.listSettings.mockResolvedValue([
      { key: "branding.primary_color", value: "#003584" },
    ]);
    const view = renderPage();
    await screen.findByRole("heading", { name: "Branding" });
    fireEvent.change(hexField("Primary colour"), {
      target: { value: "#aa0055" },
    });
    await waitFor(() =>
      expect(root.style.getPropertyValue("--brand-primary")).toBe("#aa0055"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(hexField("Primary colour").value).toBe("#003584");
    await waitFor(() =>
      expect(root.style.getPropertyValue("--brand-primary")).toBe("#003584"),
    );
    expect(api.upsertSetting).not.toHaveBeenCalled();
    view.unmount();
  });

  it("reports a failed save and keeps the changes", async () => {
    api.upsertSetting.mockRejectedValue(new Error("Not allowed"));
    renderPage();
    await screen.findByRole("heading", { name: "Branding" });
    fireEvent.change(hexField("Primary colour"), {
      target: { value: "#aa0055" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Not allowed")).toBeInTheDocument();
    expect(hexField("Primary colour").value).toBe("#aa0055");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("is not shown to someone who is not an administrator", async () => {
    mockAuth = { isLoading: false, isWriter: true, isAdmin: false };
    renderPage();
    expect(await screen.findByText("Cycles page")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Branding" })).toBeNull();
    expect(MANAGE_NAV.find((i) => i.to === "/manage/branding")).toMatchObject({
      label: "Branding",
      role: "admin",
      group: "system",
    });
  });
});
