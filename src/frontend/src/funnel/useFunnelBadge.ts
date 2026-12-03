import { useEffect, useState } from "react";
import { getMyWork } from "../api/funnel";

/**
 * Number waiting for the caller in the funnel (open actions plus attention).
 *
 * One request when enabled and one each time the window regains focus; there
 * is no polling. Returns 0 until known and when the request fails.
 */
export function useFunnelBadge(enabled: boolean): number {
  const [badge, setBadge] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setBadge(0);
      return;
    }
    let cancelled = false;
    const load = () => {
      getMyWork()
        .then((data) => {
          if (!cancelled) setBadge(data.counts.badge);
        })
        .catch(() => undefined);
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", load);
    };
  }, [enabled]);

  return badge;
}
