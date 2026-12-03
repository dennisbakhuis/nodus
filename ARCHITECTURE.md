# Architecture

High-level architecture of Nodus. For the conceptual methodology the app implements, see [`docs/methodology.md`](docs/methodology.md). For the assessment data model in operator terms, see [`docs/assessment-criteria.md`](docs/assessment-criteria.md) and [`docs/assessment-api.md`](docs/assessment-api.md).

---

## Components

```
┌─────────────────────────┐         ┌──────────────────────────┐
│        Frontend         │ ──API──▶│         Backend          │
│ (Vite / React / D3.js)  │         │ (FastAPI / SQLAlchemy)   │
│                         │         │                          │
│ - Radar view            │         │ - REST API under /api/*  │
│ - List / tree / detail  │         │ - Auth (local / Entra)   │
│ - Admin / manage UI     │         │ - Swagger UI / ReDoc     │
│ - PDF export (jsPDF)    │         │ - CLI (uv run nodus ...) │
└─────────────────────────┘         └────────────┬─────────────┘
                                                 │
                                       ┌─────────▼──────────┐
                                       │     Database       │
                                       │ SQLite / Postgres  │
                                       │  / MySQL           │
                                       └────────────────────┘
```

The frontend is a static bundle. The backend is a stateless Python process. The database is the only stateful component.

---

## Stack

| Layer    | Technology                                          |
|----------|-----------------------------------------------------|
| Backend  | Python 3.14+, FastAPI, SQLAlchemy, Pydantic v2      |
| Auth     | JWT (local) or Entra ID OIDC                        |
| Frontend | Vite, React 19, TypeScript, D3.js, jsPDF            |
| Tests    | pytest (backend), vitest + Playwright (frontend)    |
| Tooling  | uv, pre-commit, ruff, mypy, eslint, prettier, tsc   |

Detailed versions and bundle sizes are in the per-module READMEs.

---

## Data model — the core entities

The model is built around a few entities. The full schema lives in [`src/backend/app/models/`](src/backend/app/models/).

- **Topic** — the named subject of scouting (e.g. "Quantum Computing"). Has one or more **Aliases** for dedup.
- **Technology** — a tracked technology with `registry_status` (`On Radar` / `Backlog` / `Archive`), `current_ring` (when on radar), `current_segment_id`, and `current_factsheet_id`.
- **Factsheet** — versioned descriptive record of a Technology. `UNIQUE(technology_id, version)`. Each new version is created via `POST /technologies/{tech_id}/factsheet`.
- **Assessment** — the six-criterion scoring. One-to-one with a Factsheet version (`UNIQUE(factsheet_id)`). Immutable once written — see [`docs/assessment-api.md`](docs/assessment-api.md).
- **MovementEvent** — append-only audit log. Emitted on status change, ring change, segment change, factsheet edit. The audit trail behind the cycle delta document.
- **Cycle** — scouting cycle, opened and closed by an Admin. Closure freezes a `snapshot_json` of radar state.
- **Initiative** — concrete pilot / PoC / programme attached to a Technology.

### Why immutability for Factsheet+Assessment

Past judgements are evidence of the state of knowledge at that time. Editing a prior factsheet in place would silently rewrite history and break the delta document. Instead, every revision is a new version. Database constraints enforce the "at most one assessment per factsheet" rule.

The rationale is repeated, with operator framing, in [`docs/assessment-api.md`](docs/assessment-api.md).

---

## Schema evolution

The schema is declared by `SQLModel.metadata` and versioned with Alembic. The
revisions live in `src/backend/app/migrations/` (inside the package, so they
ship in the wheel and the image); `0001_baseline` is the schema of release
0.8.10. How to add a revision, and the rule that every revision after the
baseline must be idempotent, is in
[`src/backend/app/migrations/README.md`](src/backend/app/migrations/README.md).
Read it before changing a model: `tests/test_migrations.py` fails while the
models and the revisions disagree.

At startup `create_db_and_tables()` (`src/backend/app/db.py`) calls
`migrate_schema()`, which works on SQLite and Postgres alike:

| Database holds | What happens |
|----------------|--------------|
| an `alembic_version` row | `alembic upgrade head` |
| application tables, no revision (created before Alembic) | the legacy steps below, `alembic stamp 0001_baseline`, then `upgrade head` |
| nothing | `alembic upgrade head` from empty |

`make migrate` (`python -m app.cli db migrate`) runs the same step on its own;
run it on deploy, before traffic is swapped.

### Legacy helpers (kept for one release)

Before Alembic, `create_all()` added missing *tables* and three hand-rolled
helpers covered what it cannot do. They still run, for databases that have no
`alembic_version` yet, before those databases are stamped:

| Helper | What it does | Dialects |
|--------|--------------|----------|
| `_ensure_column()` | `PRAGMA table_info` then `ALTER TABLE … ADD COLUMN` when absent | SQLite only |
| `_maybe_rebuild_user_table()` | Rebuilds `user` row-by-row to widen a CHECK constraint SQLite cannot alter in place | SQLite only |
| `_ensure_person_profiles()` | `CREATE UNIQUE INDEX IF NOT EXISTS` plus a profile backfill | SQLite + Postgres |

Only the third runs outside SQLite; `_apply_post_create_migrations()`, which
wraps the first two, runs on SQLite only. In the stamping path `create_all()` is
restricted to the baseline tables, so tables added by later revisions are always
created by those revisions. `_ensure_person_profiles()` also still runs after
every migration, for its profile backfill.

TODO for the next release: fold the helpers' remaining effect into a revision
and delete them. Take a backup before the first deploy that stamps a production
database.

---

## Authentication and visibility

Four roles, three modes — full reference in [`docs/auth.md`](docs/auth.md):

- **PublicReader** — external. Sees only the published radar with `not_for_external_publication` topics filtered out.
- **Reader** — internal stakeholders. Reads everything, including unpublished factsheets.
- **Writer** — curators. Reads + creates factsheets, assessments, initiatives; sets rings; closes cycles.
- **Admin** — DB lifecycle, user management, cycle administration.

Modes: `disabled` (open), `local` (DB-backed username/password), `entra` (Azure AD SSO).

Permission enforcement is centralised in `app/auth.py` and applied as FastAPI dependencies on the routes.

---

## API surface

Routes are namespaced under `/api/` and the OpenAPI schema is the source of truth.

- `/api/topics/*` — topic CRUD, dedup, aliases.
- `/api/technologies/*` — technology lifecycle, ring/segment, factsheets, assessments, initiatives, movements.
- `/api/segments/*`, `/api/strategic-innovation-fields/*` — taxonomy.
- `/api/cycles/*` — scouting cycle administration.
- `/api/auth/*` — login, logout, current user.
- `/api/docs`, `/api/redoc`, `/api/openapi.json` — interactive documentation (configurable exposure, see [`docs/api-docs-deployment.md`](docs/api-docs-deployment.md)).

The full endpoint table is maintained in [`src/backend/README.md`](src/backend/README.md). The assessment-related endpoints are explained in operator terms in [`docs/assessment-api.md`](docs/assessment-api.md).

---

## Repository structure

```
nodus/
├── docs/                       Subject-matter documentation
├── src/
│   ├── backend/                FastAPI app
│   │   ├── app/
│   │   │   ├── models/         SQLAlchemy ORM models
│   │   │   ├── schemas/        Pydantic request/response schemas
│   │   │   ├── routers/        FastAPI routers (one per entity)
│   │   │   ├── auth.py         Auth core
│   │   │   ├── auth_entra.py   Entra ID OIDC handling
│   │   │   ├── cli.py          uv run nodus ...
│   │   │   ├── config.py       Settings
│   │   │   ├── db.py           Engine, session, init
│   │   │   └── main.py         FastAPI app factory
│   │   ├── tests/              pytest
│   │   └── pyproject.toml
│   └── frontend/               React + Vite app
│       ├── src/
│       │   ├── radar/          D3.js radar view
│       │   ├── list/           List view
│       │   ├── tree/           Group + dependency tree view
│       │   ├── topic-detail/   Topic detail page
│       │   ├── manage/         Admin/Writer management UI
│       │   ├── shared/         Cross-view components
│       │   └── styles/
│       ├── tests/              vitest + Playwright
│       └── package.json
├── assets/                     Logos, screenshots, hero images
├── Makefile                    make help for the catalogue
└── ...meta files (LICENSE, CONTRIBUTING.md, etc.)
```

---

## See also

- [`docs/methodology.md`](docs/methodology.md) — the tech-radar methodology being implemented.
- [`docs/deployment.md`](docs/deployment.md) — deploying Nodus.
- [`docs/auth.md`](docs/auth.md) — authentication modes and roles in full.
- [`src/backend/README.md`](src/backend/README.md) — backend setup, CLI, endpoint table.
- [`src/frontend/README.md`](src/frontend/README.md) — frontend stack and scripts.
