# SchemaFlow

SchemaFlow is a self-hosted PostgreSQL design workspace. Build entity-relationship diagrams, review imported DDL, save immutable schema versions, and compare changes before writing a migration.

Read the [v1.0.0 release notes](https://github.com/99ms/SchemaFlow/releases/tag/v1.0.0).

![SchemaFlow designer with the E-commerce example](docs/designer.png)

![SchemaFlow dashboard with an example project and saved versions](docs/dashboard.png)

## What you can do

- Design tables, columns, constraints, indexes, and composite relationships in an interactive diagram and keyboard-accessible inspector.
- Import SQL after previewing detected tables and unsupported statements. Design changes have undo and redo, optional autosave, and revision conflict detection.
- Review schema errors and warnings, inspect historical snapshots, restore a saved version, and map renames when comparing independently imported schemas.
- Generate PostgreSQL DDL and ordered migrations with operation risks, preflight SQL, and forward and reverse plans where supported.
- Export Markdown, canonical JSON, Mermaid, PostgreSQL SQL, a PNG diagram, or a versioned project backup.
- Copy four opt-in example projects in E-commerce, project management, issue tracking, and library management.

## Quick start with Docker

```sh
docker compose up --build
```

Open [SchemaFlow](http://localhost:8080), register, and copy **E-commerce** under **Examples**. Its saved versions show a catalog rename, an index, a CHECK constraint, the addition of an inventory table, and a destructive column removal.

The default stack binds the frontend to loopback, runs Alembic before the API starts, and stores its database in a named volume. Run `docker compose exec api alembic current` to inspect its migration version. Run `docker compose down` to stop the stack and retain the volume.

## Local development without Docker

Use PostgreSQL 16, Python 3.12, and Node.js 24. Create a PostgreSQL login with access to an empty application database. The following temporary connection string is an example. Use your local credentials in development.

**Windows PowerShell**, from the workspace root:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.lock
$env:DATABASE_URL = 'postgresql+psycopg://schemaflow:local-password@127.0.0.1:5432/schemaflow'
$env:COOKIE_SECURE = 'false'
Set-Location backend
..\.venv\Scripts\python.exe -m alembic upgrade head
..\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

**Linux and macOS**, from the workspace root:

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements-dev.lock
export DATABASE_URL='postgresql+psycopg://schemaflow:local-password@127.0.0.1:5432/schemaflow'
export COOKIE_SECURE=false
cd backend
../.venv/bin/python -m alembic upgrade head
../.venv/bin/python -m uvicorn app.main:app --reload
```

In a second terminal, run `npm ci` and `npm run dev` from `frontend`. In PowerShell use `npm.cmd` if execution policy restricts the npm script. Browse to [the Vite app](http://localhost:5173). The API’s OpenAPI UI is available through [the development proxy](http://localhost:5173/api/docs).

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | SQLAlchemy URL for the application datastore in standalone mode. |
| `POSTGRES_PASSWORD` | URL-safe password for Compose PostgreSQL. The included default is for loopback development. |
| `ALLOWED_ORIGINS` | Comma-separated browser origins, including the scheme and port. |
| `COOKIE_SECURE` | Enable for HTTPS. The Compose example disables it for loopback HTTP. |
| `SCHEMAFLOW_BIND`, `SCHEMAFLOW_PORT` | Host bind address and port for the Compose frontend. |
| `SCHEMAFLOW_API` | Backend URL for the Vite proxy. Default is `http://127.0.0.1:8000`. |

For shared hosting, put the frontend behind a TLS reverse proxy, enable secure cookies, set the public origin, generate a unique database password, and back up the PostgreSQL database. The API and PostgreSQL need only be reachable from the private service network.

## PostgreSQL support

| Area | Supported |
| --- | --- |
| Types | `SMALLINT`, `INTEGER`, `BIGINT`, `NUMERIC`, `REAL`, `DOUBLE PRECISION`, `VARCHAR`, `CHAR`, `TEXT`, `DATE`, `TIME`, `TIMESTAMP`, `TIMESTAMPTZ`, `BOOLEAN`, `UUID`, `JSON`, `JSONB`, `BYTEA`. Common aliases are normalized. |
| Parameters and identity | Character length, numeric precision and scale, temporal fractional precision, and integer identity with `ALWAYS` or `BY DEFAULT`. |
| DDL import | `CREATE SCHEMA`, `CREATE TABLE`, `ALTER TABLE ADD COLUMN`, `ALTER TABLE ADD CONSTRAINT`, simple B-tree indexes, and table and column comments. Supports quoted names, composite keys, and forward FK references. Unqualified names resolve under `public`. |
| Defaults and CHECK | Allowlisted scalar expressions, including common literals, arithmetic, comparisons, casts, current date and time, and a small set of functions. CHECK may reference local columns. |
| Migration | Table moves and renames, column operations, compatible type conversions, defaults, nullability, comments, constraints, and ordinary indexes. Plans use transactional DDL and stage foreign keys around dependencies. |
| Partial or blocked | Unknown types are preserved for inspection. Advanced types, arbitrary expressions, identity sequence changes, required columns needing backfill, ambiguous casts, and name swaps may need manual work. |

SchemaFlow parses a bounded subset of PostgreSQL DDL. Unsupported statements are reported, and partial imports require acknowledgement. SQL files may contain up to 240,000 characters, with up to 60,000 characters per statement. A project supports up to 200 tables, 250 columns per table, and 100 saved versions. The API limits uploads to 2 MiB. Larger backups can be exported for inspection and require reducing the document size for re-import. Backups and application data may contain sensitive design metadata.

Generated SQL reflects schema metadata. Review actual data, dependencies, and lock impact before applying a migration. Reverse SQL cannot recover dropped values and may require a manual backfill. [Security policy](SECURITY.md)

## Verification

Run these from the indicated directory after installing the locked dependencies.

| Directory | Commands |
| --- | --- |
| `backend` | `python -m ruff check .`, `python -m pytest -q`, `python -m alembic check` against the upgraded application database |
| `frontend` | `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npx playwright install chromium`, `npm run e2e -- workflows` |

Set `POSTGRES_TEST_DSN` to a PostgreSQL administrative connection against a **disposable test server** to enable the real DDL tests. They create temporary databases, execute only trusted fixture-generated SQL, and introspect the result. Playwright uses a migrated PostgreSQL database when `DATABASE_URL` is set and a disposable local SQLite database otherwise. It accepts an absolute Python interpreter path via `SCHEMAFLOW_PYTHON`. Set `SCHEMAFLOW_PRODUCTION=1` to use the compiled frontend in Playwright.

See the implementation notes, measured performance, and project walkthrough. [Architecture](ARCHITECTURE.md) · [Benchmarks](docs/BENCHMARKS.md) · [Interview guide](INTERVIEW_GUIDE.md)

## Future improvements

Potential additions include a diagram overlay for structural comparisons, broader PostgreSQL expression support, and typed adapters for additional SQL dialects.

## Stack and license

React, TypeScript, Vite, React Router, React Flow, TanStack Query, Zustand, Lucide, FastAPI, Pydantic, SQLAlchemy, Alembic, SQLGlot, PostgreSQL, Docker Compose, and GitHub Actions. Licensed under [MIT](LICENSE).
