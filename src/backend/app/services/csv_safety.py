import csv
import io
import re
from collections.abc import Iterable, Sequence
from datetime import datetime
from typing import Any

FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


_LINE_BREAK = re.compile(r"([\r\n])")


def _guard_line(line: str) -> str:
    stripped = line.lstrip(" ")
    if stripped and stripped[0] in FORMULA_PREFIXES:
        return "'" + line
    return line


def _guard_segment(segment: str) -> str:
    parts = _LINE_BREAK.split(_guard_line(segment))
    for index in range(2, len(parts), 2):
        parts[index] = _guard_line(parts[index])
    return "".join(parts)


def neutralise_cell(value: Any) -> str:
    """Return ``value`` as CSV cell text that a spreadsheet will not run as a formula.

    A cell, and every ``;``-separated and every line-separated (LF or CR) segment of
    it (spreadsheets with ``;`` as list separator split there, and a line break
    starts a new row), that starts with ``=``, ``+``, ``-``, ``@``, a tab or a
    carriage return gets a leading single quote.
    """
    if value is None:
        return ""
    if isinstance(value, datetime):
        text = value.isoformat()
    elif isinstance(value, bool):
        text = "yes" if value else "no"
    else:
        text = str(value)
    return ";".join(_guard_segment(segment) for segment in text.split(";"))


def csv_text(header: Sequence[str], rows: Iterable[Sequence[Any]]) -> str:
    """Serialise ``header`` and ``rows`` to CSV text with every cell neutralised and quoted."""
    buffer = io.StringIO()
    writer = csv.writer(buffer, quoting=csv.QUOTE_ALL)
    writer.writerow(header)
    for row in rows:
        writer.writerow([neutralise_cell(value) for value in row])
    return buffer.getvalue()
