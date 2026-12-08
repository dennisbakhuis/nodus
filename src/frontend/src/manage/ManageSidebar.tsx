import { NavLink } from "react-router-dom";
import { useAuth } from "../shared/AuthContext";
import { SidebarShell } from "../shared/SidebarShell";
import { MANAGE_NAV, MANAGE_NAV_GROUPS } from "./manageNav";
import styles from "./ManagePage.module.css";

export function ManageSidebar() {
  const { isAdmin } = useAuth();
  const visible = MANAGE_NAV.filter((i) => i.role !== "admin" || isAdmin);

  return (
    <SidebarShell
      widthStorageKey="manage.sidebar.width"
      minWidth={200}
      maxWidth={400}
      initialWidth={200}
    >
      <nav aria-label="Manage navigation" className={styles.nav}>
        {MANAGE_NAV_GROUPS.map((group) => {
          const items = visible.filter((i) => i.group === group.id);
          if (items.length === 0) return null;
          return (
            <div
              key={group.id}
              role="group"
              aria-labelledby={`manage-nav-${group.id}`}
              className={styles.navGroup}
            >
              <div id={`manage-nav-${group.id}`} className={styles.navHeading}>
                {group.heading}
              </div>
              {items.map((item) => (
                <NavLink key={item.to} to={item.to} className={styles.navLink}>
                  {item.label}
                </NavLink>
              ))}
            </div>
          );
        })}
      </nav>
    </SidebarShell>
  );
}
