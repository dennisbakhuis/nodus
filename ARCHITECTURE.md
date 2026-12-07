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
| Backend  | Python 3.14, FastAPI, SQLAlchemy, Pydantic v2      |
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

## Innovation funnel

The funnel is an optional second part of Nodus: projects that move through the phases of a method and test technologies. The operator view is in [`docs/funnel.md`](docs/funnel.md), the file format in [`docs/method-format.md`](docs/method-format.md).

### Backend modules

| Area | Where |
|------|-------|
| Models | `app/models/`: `team.py`, `record_grant.py`, `method.py`, `project.py`, `decision.py` (proposals, decision sessions, checkpoint reviews), `project_initiative.py`, `strategic_priority.py` |
| Method definition | `app/schemas/method.py` (the document schema), `app/services/method_validation.py` (checks), `app/services/method_logic.py` (phases, paths, comparison of versions) |
| Services | `methods.py`, `method_migration.py`, `teams.py`, `grants.py`, `projects.py`, `project_checkpoints.py`, `project_decisions.py`, `project_assessments.py`, `proposals.py`, `project_views.py`, `decision_views.py`, `project_radar.py`, `strategic_priorities.py`, `project_overview.py`, `project_similar.py`, `project_pairing.py`; visibility rules in `visibility.py` |
| Routers | `methods.py`, `teams.py`, `funnel.py` (projects), `funnel_proposals.py`, `funnel_decisions.py`, `funnel_assessments.py`, `funnel_radar.py`, `funnel_portfolio.py` (strategic priorities, overview, similar items, second stream) |
| Seed | `app/seed/methods/five-phase-funnel.nodus-method.json`, installed only when no method exists |
| CLI and script | `app.cli method validate\|import\|export\|list`; `scripts/import-method.py` for a running deployment |
| Migrations | `app/migrations/versions/`, listed below |

Alembic revisions, in order:

| Revision | Adds |
|----------|------|
| `0001_baseline` | the schema of release 0.8.10 |
| `0002_teams_and_record_grants` | teams and per-record grants |
| `0003_methods` | methods, versions and authority bindings |
| `0004_projects` | projects and everything that hangs off them |
| `0005_proposals_and_decisions` | proposals, decision sessions, per-authority reviews |
| `0006_project_initiative` | the link between projects and initiatives |
| `0007_help_page` | admin overrides of the bundled help pages and their revisions |
| `0008_strategic_priorities` | strategic priorities, their links to projects, and `project.next_decision_date` |

### Frontend modules

- `src/frontend/src/funnel/` — the Funnel tab: My work, Board, All projects, Decisions, Proposals, Radar links, the project page, self-assessment and review pages, the method viewer.
- `src/frontend/src/manage/process-editor/` — the method editor: outline forms, the visual canvas (`canvas/`), the issue panel and a dry run.
- `src/frontend/src/manage/process-publish/` — the publish dialog with the migration preview and the mapping form for projects.
- The Process and Teams pages in `src/frontend/src/manage/`.

### New tables

| Purpose | Tables |
|---------|--------|
| Access | `team`, `team_member`, `record_grant` |
| Methods | `method`, `method_version`, `authority_binding` |
| Projects | `project`, `project_counter`, `project_role_assignment`, `project_technology`, `project_initiative`, `project_link`, `project_relation`, `project_action`, `project_event` |
| Portfolio | `strategic_priority` (kept by admins), `project_strategic_priority` |
| Decisions | `checkpoint_attempt`, `checkpoint_review`, `decision_session` |
| Intake | `project_proposal` |
| Help | `help_page`, `help_page_revision` (overrides of bundled help pages, newest 20 revisions per page; API under `/api/help`) |

### The funnel is additive

No existing table gained, lost or changed a column, and no existing response changed shape. Everything new is behind the `funnel.enabled` setting and the `funnel_view` capability, and public and anonymous callers never receive funnel data: the server checks this in the routes and in the helpers that add linked projects to radar responses (`project_radar.py`). One addition sits inside stored JSON: a cycle snapshot also lists the linked projects of each entry, and that list is removed for callers without funnel access.

### How a method is stored

One method version is one JSON document in `method_version.definition` (a text column, like other JSON in the schema). It is parsed into `MethodDefinition` on every save and import, which refuses unknown properties and oversized documents, and then checked by `validate_definition`. A draft with errors can be saved but not published. A published version never changes; publishing a new one retires the old one and compares the two to upgrade or migrate running projects. A project stores keys only (phase, track, path, checkpoint), so labels can change freely.

### Backup format

`BACKUP_FORMAT_VERSION` is 2 and the restore accepts versions 1 and 2 (`SUPPORTED_FORMAT_VERSIONS`). A version 1 backup restores without funnel data, after which the bundled method is installed when no method exists. An older Nodus accepts only version 1 and refuses a version 2 backup.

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
- `/api/funnel/*`, `/api/methods/*`, `/api/teams/*` — the innovation funnel, its methods and the teams that decide.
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
│   │   │   ├── services/       Business logic, including the funnel
│   │   │   ├── migrations/     Alembic revisions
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
│       │   ├── funnel/         Innovation funnel tab
│       │   ├── manage/         Admin/Writer management UI (process-editor/, process-publish/)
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
- [`docs/funnel.md`](docs/funnel.md) — the optional innovation funnel.
- [`src/backend/README.md`](src/backend/README.md) — backend setup, CLI, endpoint table.
- [`src/frontend/README.md`](src/frontend/README.md) — frontend stack and scripts.
