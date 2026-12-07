# Onboarding

Your first 30 minutes with Nodus, ordered for a working developer who has just cloned the repo.

## 0. Five-minute orientation (read first)

1. [`README.md`](README.md) — what Nodus is, the architecture at a glance, key features.
2. [`ARCHITECTURE.md`](ARCHITECTURE.md) — components, stack, data model.

## 1. Local setup (10 minutes)

Prerequisites: `uv` for Python, `node` LTS for the frontend, and `make`. The backend currently needs Python 3.14, because a dependency has no 3.15 build yet. If `uv` picks a newer interpreter, set `UV_PYTHON=3.14` in your environment (fish: `set -x UV_PYTHON 3.14`).

```bash
# clone
git clone https://github.com/dennisbakhuis/nodus.git
cd nodus

# install pre-commit hooks
uv tool install pre-commit
pre-commit install

# discover the rest
make help
```

Then bring up backend and frontend. Per-module instructions are in:

- [`src/backend/README.md`](src/backend/README.md) — `uv sync`, DB init, seed, run.
- [`src/frontend/README.md`](src/frontend/README.md) — `npm install`, dev server.

A typical local run uses SQLite (the default) and the seed data — no external dependencies required.

### Projects, locally

Projects is off in a fresh database. Sign in as an admin and switch it on under Settings → Projects; the Projects tab appears at once and its pages live under `/projects`. The code keeps the internal name funnel (folders, `/api/funnel` endpoints, setting keys). The bundled five-phase method is installed on first start. Where the code lives:

- backend: `src/backend/app/models/` (`project.py`, `method.py`, `decision.py`, `team.py`), `app/services/` (`projects.py`, `methods.py`, `project_*.py`), `app/routers/` (`funnel*.py`, `methods.py`, `teams.py`);
- frontend: `src/frontend/src/funnel/`, `src/frontend/src/manage/process-editor/` and `process-publish/`; help pages in `src/frontend/src/help/content/` (`projects*.md`), diagrams in `src/frontend/src/help/figures/`.

To change the schema, add an Alembic revision: read [`src/backend/app/migrations/README.md`](src/backend/app/migrations/README.md) first (revisions after the baseline must be idempotent, and `tests/test_migrations.py` fails while models and revisions disagree). Projects is additive: do not change existing tables or response shapes. Operators' view: [`docs/funnel.md`](docs/funnel.md); file format: [`docs/method-format.md`](docs/method-format.md).

## 2. Read the methodology (10 minutes)

The product exists to serve a specific scouting practice. You will design and review changes much more confidently if you understand it.

In order:

1. [`docs/methodology.md`](docs/methodology.md) — the practice the tool implements (skim the section headings, read §1 and §2).
2. [`docs/assessment-criteria.md`](docs/assessment-criteria.md) — the six criteria. Skim the tables.
3. [`docs/ring-placement.md`](docs/ring-placement.md) — Invest / Pilot / Explore / Monitor.

The deeper docs ([`docs/assessment-workflow.md`](docs/assessment-workflow.md) and [`docs/assessment-api.md`](docs/assessment-api.md)) are reference material you'll come back to.

## 3. Make your first change (5 minutes)

A safe first task: pick a typo or a clarification in any `docs/` file.

```bash
git checkout -b fix/<short-name>
# edit
pre-commit run --all-files
make test
git commit -m "Fix typo in <doc>"
```

This validates that your local environment, pre-commit hooks, and test suite all work end-to-end.

## 4. Reference, for later

- [`CONTRIBUTING.md`](CONTRIBUTING.md) — PR workflow, required checks.
- [`CONVENTIONS.md`](CONVENTIONS.md) — code and AI-agent conventions.
- [`docs/auth.md`](docs/auth.md) — authentication modes and roles, if you touch auth.
- [`docs/deployment.md`](docs/deployment.md) — deployment checklist, if you operate the app.

## Questions

If you get stuck, open an issue with the **question** label. The maintainers prefer questions in the open so other contributors benefit from the answer.
