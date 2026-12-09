import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import { ManageSidebar } from "../../src/manage/ManageSidebar";
import { MANAGE_NAV } from "../../src/manage/manageNav";

let mockAuth: { isAdmin: boolean };
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => mockAuth,
}));
vi.mock("../../src/shared/NodusFooterLink", () => ({
  NodusFooterLink: () => <div />,
}));

function renderSidebar() {
  return render(
    <MemoryRouter>
      <ManageSidebar />
    </MemoryRouter>,
  );
}

function groupLabels(name: string): string[] {
  const group = screen.getByRole("group", { name });
  return within(group)
    .getAllByRole("link")
    .map((a) => a.textContent ?? "");
}

describe("Manage navigation grouping", () => {
  it("groups items under headings for an admin, keeping order", () => {
    mockAuth = { isAdmin: true };
    renderSidebar();
    expect(groupLabels("Radar")).toEqual([
      "Cycles",
      "Segments",
      "Technology groups",
      "People",
      "Import peer references",
      "Import technologies",
    ]);
    expect(groupLabels("Access")).toEqual([
      "Users",
      "Teams",
      "Data visibility",
      "API",
    ]);
    expect(groupLabels("System")).toEqual([
      "Backup and restore",
      "Help pages",
      "Branding",
      "Settings",
    ]);
    expect(groupLabels("Projects")).toEqual([
      "Process",
      "Strategic priorities",
    ]);
  });

  it("omits headings that have no visible items for a writer", () => {
    mockAuth = { isAdmin: false };
    renderSidebar();
    expect(groupLabels("Radar")).toEqual([
      "Cycles",
      "Technology groups",
      "People",
      "Import peer references",
    ]);
    expect(groupLabels("Access")).toEqual(["API"]);
    expect(groupLabels("System")).toEqual(["Settings"]);
    expect(screen.queryByRole("group", { name: "Projects" })).toBeNull();
  });

  it("assigns every item to a group and keeps routes", () => {
    expect(MANAGE_NAV).toHaveLength(16);
    expect(MANAGE_NAV.every((i) => i.group)).toBe(true);
    expect(MANAGE_NAV.find((i) => i.to === "/manage/groups")?.label).toBe(
      "Technology groups",
    );
  });
});
