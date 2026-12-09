export type ManageRole = "writer" | "admin";

export type ManageNavGroup = "radar" | "funnel" | "access" | "system";

export const MANAGE_NAV_GROUPS: { id: ManageNavGroup; heading: string }[] = [
  { id: "radar", heading: "Radar" },
  { id: "funnel", heading: "Projects" },
  { id: "access", heading: "Access" },
  { id: "system", heading: "System" },
];

export type ManageNavItem = {
  to: string;
  label: string;
  role: ManageRole;
  group: ManageNavGroup;
};

/**
 * Single source of truth for the management section: drives both the sidebar
 * link visibility (ManageSidebar) and the client-side route guards (App). The
 * whole section requires Writer+; items marked `admin` require Admin.
 */
export const MANAGE_NAV: ManageNavItem[] = [
  { to: "/manage/cycles", label: "Cycles", role: "writer", group: "radar" },
  { to: "/manage/segments", label: "Segments", role: "admin", group: "radar" },
  {
    to: "/manage/groups",
    label: "Technology groups",
    role: "writer",
    group: "radar",
  },
  { to: "/manage/persons", label: "People", role: "writer", group: "radar" },
  { to: "/manage/process", label: "Process", role: "admin", group: "funnel" },
  {
    to: "/manage/strategic-priorities",
    label: "Strategic priorities",
    role: "admin",
    group: "funnel",
  },
  { to: "/manage/users", label: "Users", role: "admin", group: "access" },
  { to: "/manage/teams", label: "Teams", role: "admin", group: "access" },
  {
    to: "/manage/visibility",
    label: "Data visibility",
    role: "admin",
    group: "access",
  },
  {
    to: "/manage/backup",
    label: "Backup and restore",
    role: "admin",
    group: "system",
  },
  {
    to: "/manage/import",
    label: "Import peer references",
    role: "writer",
    group: "radar",
  },
  {
    to: "/manage/import-technologies",
    label: "Import technologies",
    role: "admin",
    group: "radar",
  },
  { to: "/manage/help", label: "Help pages", role: "admin", group: "system" },
  { to: "/manage/branding", label: "Branding", role: "admin", group: "system" },
  {
    to: "/manage/settings",
    label: "Settings",
    role: "writer",
    group: "system",
  },
  { to: "/manage/api", label: "API", role: "writer", group: "access" },
];
