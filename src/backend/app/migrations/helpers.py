"""Idempotency helpers for revisions after the baseline.

``SQLModel.metadata.create_all`` still runs in a few places (the test
fixtures, ``app.cli db reset``), so a table a revision adds may already exist
when the revision runs. Guard every ``op.create_table`` with these helpers;
see ``README.md`` in this folder.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op


def table_exists(table_name: str) -> bool:
    """Return whether ``table_name`` exists in the database the revision runs on."""
    return sa.inspect(op.get_bind()).has_table(table_name)


def index_exists(table_name: str, index_name: str) -> bool:
    """Return whether ``index_name`` exists on ``table_name``."""
    if not table_exists(table_name):
        return False
    indexes = sa.inspect(op.get_bind()).get_indexes(table_name)
    return any(index["name"] == index_name for index in indexes)


def column_exists(table_name: str, column_name: str) -> bool:
    """Return whether ``column_name`` exists on ``table_name``."""
    if not table_exists(table_name):
        return False
    columns = sa.inspect(op.get_bind()).get_columns(table_name)
    return any(column["name"] == column_name for column in columns)


def create_table_if_missing(table_name: str, *elements: Any, **kwargs: Any) -> bool:
    """Run ``op.create_table`` unless the table already exists.

    Returns
    -------
    bool
        True when the table was created by this call.
    """
    if table_exists(table_name):
        return False
    op.create_table(table_name, *elements, **kwargs)
    return True


def create_index_if_missing(
    index_name: str, table_name: str, columns: Sequence[str], **kwargs: Any
) -> bool:
    """Run ``op.create_index`` unless an index of that name already exists on the table.

    Returns
    -------
    bool
        True when the index was created by this call.
    """
    if index_exists(table_name, index_name):
        return False
    op.create_index(index_name, table_name, list(columns), **kwargs)
    return True


def drop_table_if_exists(table_name: str) -> None:
    """Run ``op.drop_table`` only when the table is present, for symmetric downgrades."""
    if table_exists(table_name):
        op.drop_table(table_name)
