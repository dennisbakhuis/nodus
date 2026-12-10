import { useEffect, useState } from "react";
import { getIntake } from "../api/proposals";
import {
  startLabel,
  type IntakeMethod,
  type StartLabel,
} from "./proposalTypes";

export type IntakeMethodsState = {
  methods: IntakeMethod[] | null;
  failed: boolean;
};

/**
 * The intake methods the caller may see, loaded once.
 *
 * Parameters
 * ----------
 * enabled
 *     Whether to ask the server; when false the methods stay unknown.
 *
 * Returns
 * -------
 * The methods, null while they are unknown, and whether loading failed.
 */
export function useIntakeMethods(enabled = true): IntakeMethodsState {
  const [methods, setMethods] = useState<IntakeMethod[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    getIntake()
      .then((data) => {
        if (!cancelled) setMethods(data.methods);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return { methods, failed };
}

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
 * "Start a project", "Propose a project", or null when methods are
 * published but the caller may start a project in none of them. While the
 * methods are unknown, when they cannot be loaded, or when none is
 * published, "Propose a project".
 */
export function useStartLabel(enabled = true): StartLabel | null {
  return startLabel(useIntakeMethods(enabled).methods);
}
