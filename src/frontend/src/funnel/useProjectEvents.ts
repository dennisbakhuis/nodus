import { useCallback, useEffect, useState } from "react";
import { listProjectEvents } from "../api/funnel";
import { errorText } from "./ProjectCommonSection";
import type { CheckpointAttempt, ProjectEvent } from "./projectTypes";

const PAGE_SIZE = 50;

const FOLDED_KINDS = new Set([
  "held",
  "resumed",
  "stopped",
  "reopened",
  "admin_correction",
  "phase_advanced",
]);

/**
 * Whether an event belongs in the decisions timeline: a phase or status
 * change that no recorded decision already tells.
 *
 * @param event - The activity event.
 * @param decisions - The project's decisions.
 */
export function isFolded(
  event: ProjectEvent,
  decisions: CheckpointAttempt[],
): boolean {
  if (!FOLDED_KINDS.has(event.kind)) return false;
  const attemptId = event.detail?.attempt_id;
  return !(
    typeof attemptId === "string" && decisions.some((d) => d.id === attemptId)
  );
}

export type ProjectEvents = {
  events: ProjectEvent[];
  total: number;
  busy: boolean;
  error: string | null;
  more: () => void;
};

/**
 * Load a project's activity events, newest first, and reload them when the
 * project changes.
 *
 * @param identifier - The project identifier; null waits until it is known.
 * @param version - Any value that changes when the project changed.
 */
export function useProjectEvents(
  identifier: string | null,
  version: string,
): ProjectEvents {
  const [events, setEvents] = useState<ProjectEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (offset: number) => {
      if (identifier === null) return;
      setBusy(true);
      setError(null);
      try {
        const page = await listProjectEvents(identifier, {
          limit: PAGE_SIZE,
          offset,
        });
        setEvents((prev) =>
          offset === 0 ? page.items : [...prev, ...page.items],
        );
        setTotal(page.total);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    [identifier],
  );

  useEffect(() => {
    void load(0);
  }, [load, version]);

  const more = useCallback(() => void load(events.length), [load, events]);
  return { events, total, busy, error, more };
}
