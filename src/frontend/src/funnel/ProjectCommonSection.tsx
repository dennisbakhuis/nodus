import { useState, type ReactNode } from "react";
import { ApiError } from "../api/client";
import type { ProjectDetail } from "./projectTypes";
import styles from "./ProjectPage.module.css";

/** Runs a mutation, stores the returned detail and rethrows readable errors. */
export type ApplyMutation = (
  mutation: Promise<ProjectDetail>,
) => Promise<ProjectDetail>;

export type SectionProps = {
  detail: ProjectDetail;
  apply: ApplyMutation;
};

/**
 * Turn any thrown value into a sentence for the reader.
 *
 * @param error - The value caught from an API call.
 * @returns The server's `detail` text when there is one, else the message.
 */
export function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    const detail = error.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      const first = detail[0] as { msg?: string } | undefined;
      if (first?.msg) return first.msg;
    }
    return error.message;
  }
  return error instanceof Error ? error.message : "Something went wrong";
}

/**
 * Wrap an async handler with a busy flag and an error message.
 *
 * @returns The handler runner plus busy and error state.
 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(task: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await task();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run, setError };
}

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className={styles.error}>
      {message}
    </p>
  );
}

type SectionCardProps = {
  title: string;
  count?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  id?: string;
  prominent?: boolean;
};

/** A titled block of the project page; `count` follows the title as a muted number. */
export function SectionCard({
  title,
  count,
  children,
  actions,
  id,
  prominent = false,
}: SectionCardProps) {
  return (
    <section
      className={prominent ? `${styles.card} ${styles.journey}` : styles.card}
      aria-labelledby={id}
    >
      <div className={styles.cardHeader}>
        <h2 id={id} className={styles.cardTitle}>
          {title}
          {count !== undefined && (
            <>
              {" "}
              <span className={styles.cardCount}>{count}</span>
            </>
          )}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

/**
 * Format an ISO date or timestamp for display.
 *
 * @param value - A `YYYY-MM-DD` date or ISO timestamp.
 * @returns A short date such as "4 Dec 2026", or an empty string.
 */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * Resolve a phase key to its label.
 *
 * @param detail - The project detail.
 * @param key - The phase key.
 */
export function phaseLabel(detail: ProjectDetail, key: string | null): string {
  if (!key) return "";
  return detail.phases.find((p) => p.key === key)?.label ?? key;
}

export function nextPhase(detail: ProjectDetail) {
  return detail.phases.find((p) => p.index === detail.phase_index + 1) ?? null;
}
