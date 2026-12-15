const FORMULA_PREFIX = /^ *[=+\-@\t\r]/;

/**
 * Prefix a quote to the cell, and to every `;`-separated segment of it, that a
 * spreadsheet could read as a formula (starts with `=`, `+`, `-`, `@`, tab or CR).
 */
export function neutraliseCell(raw: string): string {
  return raw
    .split(";")
    .map((segment) => (FORMULA_PREFIX.test(segment) ? `'${segment}` : segment))
    .join(";");
}

/** Neutralise a cell and quote it when it holds `;`, `,`, `"` or a line break. */
export function csvField(raw: string): string {
  const safe = neutraliseCell(raw);
  return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
