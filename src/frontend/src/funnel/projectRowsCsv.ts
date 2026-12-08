/** Client-side CSV of the project rows a funnel view has published. */

const HEADERS = [
  "identifier",
  "title",
  "summary",
  "method",
  "version",
  "track",
  "phase",
  "status",
  "end_state",
  "division",
  "business_owner",
  "maintainer",
  "owner",
  "last_reviewed_at",
  "stale",
  "technologies",
  "open_actions",
  "strategic_priorities",
  "next_decision_date",
  "created_at",
  "updated_at",
];

function name(value: unknown): string {
  return value && typeof value === "object" && "name" in value
    ? String((value as { name: unknown }).name ?? "")
    : "";
}

function text(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function escapeCell(raw: string): string {
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Serialise published project rows to CSV text with the server's columns. */
export function projectRowsToCsv(rows: Record<string, unknown>[]): string {
  const lines = rows.map((row) =>
    [
      text(row.identifier),
      text(row.title),
      text(row.summary),
      text(row.method_name),
      text(row.method_version),
      text(row.track_label),
      text(row.phase_label),
      text(row.status),
      text(row.end_state_label),
      text(row.division),
      name(row.business_owner),
      name(row.maintainer),
      name(row.owner),
      text(row.last_reviewed_at),
      text(row.is_stale),
      Array.isArray(row.technologies) ? String(row.technologies.length) : "0",
      text(row.open_action_count),
      Array.isArray(row.strategic_priorities)
        ? row.strategic_priorities.map(name).join("; ")
        : "",
      text(row.next_decision_date),
      text(row.created_at),
      text(row.updated_at),
    ]
      .map(escapeCell)
      .join(","),
  );
  return [HEADERS.join(","), ...lines].join("\r\n") + "\r\n";
}

/** Save the published project rows as a CSV file named after `fileBase`. */
export function downloadProjectsCsv(
  fileBase: string,
  rows: Record<string, unknown>[],
): void {
  const blob = new Blob([projectRowsToCsv(rows)], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${fileBase}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
