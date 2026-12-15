"""Spreadsheet formula neutralisation for CSV exports."""

from __future__ import annotations

import csv
import io
from datetime import datetime

import pytest

from app.services.csv_safety import csv_text, neutralise_cell


@pytest.mark.parametrize("prefix", ["=", "+", "-", "@", "\t", "\r"])
def test_formula_prefixes_get_a_quote(prefix: str) -> None:
    assert neutralise_cell(f"{prefix}SUM(A1)") == f"'{prefix}SUM(A1)"


@pytest.mark.parametrize("text", ["plain", "a=b", "x - y", "", "'already"])
def test_ordinary_text_is_unchanged(text: str) -> None:
    assert neutralise_cell(text) == text


def test_segments_after_a_semicolon_are_neutralised() -> None:
    assert neutralise_cell('x;=HYPERLINK("http://evil.example")') == (
        'x;\'=HYPERLINK("http://evil.example")'
    )
    assert neutralise_cell("a; @b; ok") == "a;' @b; ok"


def test_values_are_rendered_like_the_export_expects() -> None:
    assert neutralise_cell(None) == ""
    assert neutralise_cell(True) == "yes"
    assert neutralise_cell(False) == "no"
    assert neutralise_cell(3) == "3"
    assert neutralise_cell(datetime(2026, 1, 2, 3, 4, 5)) == "2026-01-02T03:04:05"


def test_csv_text_quotes_every_cell_and_round_trips() -> None:
    document = csv_text(["id", "title"], [["P-1", "x;=cmd"], ["P-2", 'say "hi"\n=later']])
    rows = list(csv.reader(io.StringIO(document)))
    assert rows[0] == ["id", "title"]
    assert rows[1] == ["P-1", "x;'=cmd"]
    assert rows[2] == ["P-2", 'say "hi"\n\'=later']
    assert document.splitlines()[1] == '"P-1","x;\'=cmd"'
