"""Alembic environment for the Nodus backend.

Runs on the connection passed in ``config.attributes["connection"]`` when one
is given (application start-up, ``app.cli db migrate``, tests). Otherwise it
falls back to ``app.db.engine``, which resolves ``NODUS_DATABASE_URL`` the same
way the application does. No URL lives in ``alembic.ini``.
"""

from __future__ import annotations

from alembic import context
from sqlalchemy.engine import Connection, make_url

import app.models  # noqa: F401
from app import config as app_config
from app.migrations import context_options

config = context.config


def _offline_url() -> str:
    """Resolve the URL without building ``app.db.engine``, so no database driver is needed."""
    explicit = config.get_main_option("sqlalchemy.url") or app_config.database_url()
    if explicit:
        return explicit
    from app import db

    return db.DATABASE_URL


def _run_offline() -> None:
    """Emit SQL to stdout for ``alembic upgrade --sql``."""
    url = _offline_url()
    context.configure(
        url=url,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        **context_options(make_url(url).get_backend_name()),
    )
    with context.begin_transaction():
        context.run_migrations()


def _run_on_connection(connection: Connection) -> None:
    """Configure the migration context on ``connection`` and run the migrations."""
    context.configure(connection=connection, **context_options(connection.dialect.name))
    with context.begin_transaction():
        context.run_migrations()


def _run_online() -> None:
    """Run against the supplied connection, or open one on ``app.db.engine``."""
    supplied = config.attributes.get("connection")
    if supplied is not None:
        _run_on_connection(supplied)
        return
    from app import db

    with db.engine.connect() as connection:
        _run_on_connection(connection)
        connection.commit()


if context.is_offline_mode():
    _run_offline()
else:
    _run_online()
