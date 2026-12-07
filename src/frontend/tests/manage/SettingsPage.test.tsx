import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { SettingsPage } from "../../src/manage/SettingsPage";

const getSetting = vi.fn();
const upsertSetting = vi.fn();

vi.mock("../../src/manage/api", () => ({
  getSetting: (...a: unknown[]) => getSetting(...a),
  upsertSetting: (...a: unknown[]) => upsertSetting(...a),
}));

function seed(values: Record<string, string>) {
  getSetting.mockImplementation(async (key: string) => ({
    key,
    value: values[key] ?? "",
  }));
}

describe("SettingsPage — innovation funnel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed({});
    upsertSetting.mockImplementation(async (key: string, value: string) => ({
      key,
      value,
    }));
  });

  it("renders the section with the switch off and the label disabled", async () => {
    render(<SettingsPage />);
    expect(await screen.findByText("Projects")).toBeInTheDocument();
    expect(screen.getByLabelText("Show the Projects tab")).not.toBeChecked();
    expect(screen.getByLabelText("Tab label")).toBeDisabled();
  });

  it("enables the label input when the switch is on", async () => {
    render(<SettingsPage />);
    fireEvent.click(await screen.findByLabelText("Show the Projects tab"));
    const label = screen.getByLabelText("Tab label") as HTMLInputElement;
    expect(label).not.toBeDisabled();
    expect(label.maxLength).toBe(24);
  });

  it("saves the enabled flag and label through the settings API", async () => {
    render(<SettingsPage />);
    fireEvent.click(await screen.findByLabelText("Show the Projects tab"));
    fireEvent.change(screen.getByLabelText("Tab label"), {
      target: { value: "  Pipeline " },
    });
    const section = screen
      .getByText("Projects")
      .closest("section") as HTMLElement;
    const save = section.querySelector("button") as HTMLButtonElement;
    fireEvent.click(save);

    await waitFor(() => {
      expect(upsertSetting).toHaveBeenCalledWith("funnel.enabled", "true");
    });
    expect(upsertSetting).toHaveBeenCalledWith("funnel.tab_label", "Pipeline");
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("shows the error when saving fails", async () => {
    upsertSetting.mockRejectedValue(new Error("Admin only"));
    render(<SettingsPage />);
    fireEvent.click(await screen.findByLabelText("Show the Projects tab"));
    const section = screen
      .getByText("Projects")
      .closest("section") as HTMLElement;
    fireEvent.click(section.querySelector("button") as HTMLButtonElement);
    expect(await screen.findByText("Admin only")).toBeInTheDocument();
  });

  it("loads stored values", async () => {
    seed({ "funnel.enabled": "true", "funnel.tab_label": "Ideas" });
    render(<SettingsPage />);
    expect(await screen.findByLabelText("Show the Projects tab")).toBeChecked();
    expect(screen.getByLabelText("Tab label")).toHaveValue("Ideas");
  });
});
