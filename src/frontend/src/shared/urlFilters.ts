import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * Generic URL search-param primitives for filter state.
 *
 * The URL is the canonical store for filter state. Readers never throw and
 * return a fallback for missing or malformed values; writers omit values that
 * equal their default so URLs stay short and stable.
 */

/** Read a single string param, or `fallback` when absent. */
export function parseString(
  params: URLSearchParams,
  key: string,
  fallback = "",
): string {
  return params.get(key) ?? fallback;
}

/** Read every value of a repeated param. */
export function parseStringList(
  params: URLSearchParams,
  key: string,
): string[] {
  return params.getAll(key);
}

/** Read a repeated param keeping only values found in `allowed`. */
export function parseEnumList<T extends string>(
  params: URLSearchParams,
  key: string,
  allowed: readonly T[],
): T[] {
  return params
    .getAll(key)
    .filter((value): value is T =>
      (allowed as readonly string[]).includes(value),
    );
}

/** Read a tri-state boolean: `1` is true, `0` is false, anything else null. */
export function parseBoolean(
  params: URLSearchParams,
  key: string,
): boolean | null {
  const raw = params.get(key);
  if (raw === "1") return true;
  if (raw === "0") return false;
  return null;
}

/** Read a finite number, or null when absent, empty or not numeric. */
export function parseNumber(
  params: URLSearchParams,
  key: string,
): number | null {
  const raw = params.get(key);
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Read a param restricted to `allowed`, or null when absent or not allowed. */
export function parseEnum<T extends string>(
  params: URLSearchParams,
  key: string,
  allowed: readonly T[],
): T | null {
  const raw = params.get(key);
  if (raw !== null && (allowed as readonly string[]).includes(raw)) {
    return raw as T;
  }
  return null;
}

/** Set a string param unless it is empty or equals `defaultValue`. */
export function setString(
  params: URLSearchParams,
  key: string,
  value: string | null | undefined,
  defaultValue = "",
): void {
  if (value && value !== defaultValue) params.set(key, value);
}

/** Append one entry per value for a repeated param. */
export function appendStringList(
  params: URLSearchParams,
  key: string,
  values: readonly string[] | null | undefined,
): void {
  values?.forEach((value) => params.append(key, value));
}

/** Write a tri-state boolean as `1` / `0`; null is omitted. */
export function setBoolean(
  params: URLSearchParams,
  key: string,
  value: boolean | null | undefined,
): void {
  if (value === true) params.set(key, "1");
  else if (value === false) params.set(key, "0");
}

/** Write a number unless it is null or undefined. */
export function setNumber(
  params: URLSearchParams,
  key: string,
  value: number | null | undefined,
): void {
  if (value != null) params.set(key, String(value));
}

/** Write an enum value unless it equals `defaultValue` or is unset. */
export function setEnum<T extends string>(
  params: URLSearchParams,
  key: string,
  value: T | null | undefined,
  defaultValue?: T,
): void {
  if (value != null && value !== defaultValue) params.set(key, value);
}

export type ParamValue = string | number | boolean | null | undefined;

/**
 * Build a URLSearchParams from a record, omitting defaults.
 *
 * Arrays become repeated params, booleans become `1` / `0`, and null, undefined,
 * empty strings, empty arrays and values equal to their entry in `defaults` are
 * left out.
 */
export function buildParams(
  values: Record<string, ParamValue | readonly string[]>,
  defaults: Record<string, ParamValue | readonly string[]> = {},
): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value == null || value === "") continue;
    const fallback = defaults[key];
    if (Array.isArray(value)) {
      if (
        Array.isArray(fallback) &&
        value.length === fallback.length &&
        value.every((item, i) => item === fallback[i])
      ) {
        continue;
      }
      appendStringList(params, key, value);
      continue;
    }
    if (value === fallback) continue;
    if (typeof value === "boolean") params.set(key, value ? "1" : "0");
    else params.set(key, String(value));
  }
  return params;
}

/**
 * Mirror a built param set into the address bar without adding history
 * entries, the way the radar, list and tree pages keep filters shareable.
 */
export function useSyncSearchParams(params: URLSearchParams): void {
  const [, setSearchParams] = useSearchParams();
  const serialised = params.toString();
  useEffect(() => {
    setSearchParams(new URLSearchParams(serialised), { replace: true });
  }, [serialised, setSearchParams]);
}
