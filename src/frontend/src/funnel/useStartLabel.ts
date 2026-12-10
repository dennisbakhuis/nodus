import { useEffect, useState } from "react";
import { getIntake } from "../api/proposals";
import {
  startLabel,
  type IntakeMethod,
  type StartLabel,
} from "./proposalTypes";

/**
 * Wording of the entry point to the proposal form, from the intake methods.
 *
 * Parameters
 * ----------
 * enabled
 *     Whether to ask the server; when false the methods stay unknown.
 *
 * Returns
 * -------
 * "Start a project", "Propose a project", or null when the caller may start
 * a project in no published method. While the methods are unknown, or when
 * they cannot be loaded, "Propose a project".
 */
export function useStartLabel(enabled = true): StartLabel | null {
  const [methods, setMethods] = useState<IntakeMethod[] | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    getIntake()
      .then((data) => {
        if (!cancelled) setMethods(data.methods);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return startLabel(methods);
}
