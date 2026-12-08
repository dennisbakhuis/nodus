# Schema migrations

Alembic revisions for the Nodus backend. They live inside the `app` package so
they ship in the wheel and the container image.

- `env.py` — runs on a connection passed in by the application, or on
  `app.db.engine` (which resolves `NODUS_DATABASE_URL`). Uses
  `SQLModel.metadata` and `render_as_batch=True` on SQLite.
- `versions/0001_baseline.py` — the schema of release 0.8.10, written out.
- `helpers.py` — `table_exists`, `column_exists`, `create_table_if_missing`,
  `create_index_if_missing`, `drop_table_if_exists`.

## How the schema reaches head

`app.db.create_db_and_tables` (start-up) and `python -m app.cli db migrate`
(`make migrate`) call `app.db.migrate_schema`:

| Database holds | What happens |
|---|---|
| an `alembic_version` row | `upgrade head` |
| application tables, no revision | `create_all` of the baseline tables + the SQLite helpers, `stamp 0001_baseline`, `upgrade head` |
| nothing | `upgrade head` from empty |

## Adding a revision

1. Change or add the model and import it in `app/models/__init__.py`.
2. From `src/backend`, build a scratch database at head and autogenerate
   against it (the command compares the models with `NODUS_DATABASE_URL`):

   ```sh
   rm -f /tmp/nodus-head.db
   NODUS_DATABASE_URL=sqlite:////tmp/nodus-head.db UV_PYTHON=3.14 uv run python -m app.cli db migrate
   NODUS_DATABASE_URL=sqlite:////tmp/nodus-head.db UV_PYTHON=3.14 uv run alembic revision --autogenerate -m "add foo table"
   ```

   The new file's `down_revision` must be the current head; `uv run alembic
   heads` must list exactly one head (two agents branching from the same
   parent produce two; fix `down_revision` on the later one).
3. Read the generated file and make it idempotent (below). Ruff runs on it
   automatically.
4. `UV_PYTHON=3.14 uv run pytest tests/test_migrations.py` — it fails while the
   models and the revisions disagree.

## Rule: revisions after the baseline must be idempotent

`SQLModel.metadata.create_all` still runs outside Alembic (test fixtures,
`app.cli db reset`), so a table a revision adds may already exist when the
revision runs. Every `op.create_table` after the baseline is therefore guarded:

```python
from app.migrations.helpers import table_exists


def upgrade() -> None:
    if not table_exists("foo"):
        op.create_table("foo", ...)
        op.create_index(op.f("ix_foo_bar"), "foo", ["bar"], unique=False)


def downgrade() -> None:
    op.drop_table("foo")
```

Use `create_index_if_missing` for an index added to a table that already
exists, and guard an added column with `column_exists`. Do not change columns of existing tables; if that ever becomes
necessary, use `op.batch_alter_table` so the revision works on SQLite.
Revisions must run on both SQLite and Postgres: no raw SQLite-only SQL.
