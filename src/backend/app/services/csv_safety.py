import csv
import io
from collections.abc import Iterable, Sequence
from datetime import datetime
from typing import Any

FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _guard_segment(segment: str) -> str:
    stripped = segment.lstrip(" ")
    if stripped and stripped[0] in FORMULA_PREFIXES:
        return "'" + segment
    return segment


def neutralise_cell(value: Any) -> str:
    """Return ``value`` as CSV cell text that a spreadsheet will not run as a formula.

    A cell, and every ``;``-separated segment of it (spreadsheets with ``;`` as list
    separator split there), that starts with ``=``, ``+``, ``-``, ``@``, a tab or a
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
