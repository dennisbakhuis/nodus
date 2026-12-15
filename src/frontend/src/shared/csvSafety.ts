const FORMULA_PREFIX = /^ *[=+\-@\t\r]/;

function guardLine(line: string): string {
  return FORMULA_PREFIX.test(line) ? `'${line}` : line;
}

function guardSegment(segment: string): string {
  return guardLine(segment)
    .split(/([\r\n])/)
    .map((part, index) =>
      index % 2 === 0 && index > 0 ? guardLine(part) : part,
    )
    .join("");
}

/**
 * Prefix a quote to the cell, and to every `;`-separated and every line-separated
 * (LF or CR) segment of it, that a spreadsheet could read as a formula (starts
 * with `=`, `+`, `-`, `@`, tab or CR).
 */
export function neutraliseCell(raw: string): string {
  return raw.split(";").map(guardSegment).join(";");
}

/** Neutralise a cell and quote it when it holds `;`, `,`, `"` or a line break. */
export function csvField(raw: string): string {
  const safe = neutraliseCell(raw);
  return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
