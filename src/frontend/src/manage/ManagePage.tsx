import { useEffect } from "react";
import { Outlet } from "react-router-dom";
import { useRadarCycle } from "../shared/RadarCycleContext";
import { ManageSidebar } from "./ManageSidebar";
import styles from "./ManagePage.module.css";

export function ManagePage() {
  const { setFullBleed } = useRadarCycle();
  useEffect(() => {
    setFullBleed(true);
    return () => setFullBleed(false);
  }, [setFullBleed]);

  return (
    <div className={styles.shell}>
      <ManageSidebar />
      <main className={styles.main}>
        <Outlet />
      </main>
    </div>
  );
}
