# Implementation plan

The first release targets PostgreSQL schema design and offline migration review. Each phase is implemented in the workspace. Verification uses locked dependencies, disposable PostgreSQL databases, and Chromium against the compiled client.

| Phase | Acceptance criteria | Workspace result |
| --- | --- | --- |
| 1. Foundation | Modular FastAPI and React projects, persistent PostgreSQL, documented local launch | Workspace, locks, Alembic and Compose configuration added |
| 2. Accounts and projects | Register, log in, edit account, own and manage projects | Session cookies, Argon2id, CSRF, search, sort, copy, and explicit deletion |
| 3. Canonical model | Bounded, versioned IDs and JSON round trips | Pydantic format 1 and separate position document |
| 4. Visual designer | Create and edit tables, columns, relationships, keys, and indexes | React Flow canvas, explorer, inspector, and keyboard alternatives |
| 5. Editor reliability | Undo, autosave, conflict detection, and dependency-aware deletion | Project-scoped Zustand transactions, 40-operation history, revision checks, and dependency previews |
| 6. SQL import and export | Preview supported PostgreSQL, report omitted syntax, generate deterministic SQL | Bounded statement recognition, SQLGlot expressions, canonical DDL generation |
| 7. Schema validation | Show structural errors and actionable diagnostics | Health and connectivity reports, designer links, and supporting-index fix |
| 8. Versioning | Immutable snapshots and confirmed restore | Sequential transactions, hashes, detailed version inspection, and revision-checked restore |
| 9. Schema comparison | Match stable identities and review structural differences | Structured changes, ambiguity mappings, risk filters, related relationships, and unified diff |
| 10. Migrations | Dependency-ordered PostgreSQL SQL with risks and blocked cases | Forward and reverse plans, preflight SQL, and explicit backfill requirements |
| 11. Portability | Documentation, diagrams, backups, and examples | Markdown, JSON, SQL, Mermaid, PNG, and four opt-in example projects |
| 12. Quality | Test core, API, browser and performance paths | Pytest, Vitest, Playwright, disposable PostgreSQL, and reproducible benchmark |
| 13. Release preparation | CI, documentation, screenshots, and production build | CI workflows, README, screenshot capture, architecture, interview guide, and release notes |

## Scope boundaries

- The comparison interface uses a unified structural view. It lists relationships touching changed tables and provides historical table inspection.
- The parser preserves unsupported types and reports statements beyond its DDL subset. The planner blocks identity sequence changes, required-column backfills, unsupported casts, and rename collisions that need intermediate names.
- Complex diagram editing targets desktop and tablet. Smaller screens use stacked explorer, canvas, and inspector panels.
- On narrow viewports, the project breadcrumb truncates to keep the PostgreSQL label readable. The browser check covers widths of 390 and 320 pixels.
- Canvas layout is deterministic. Placement of larger diagrams can be refined by hand. Project backup size and version counts are bounded.

## Verification evidence

- 22 Pytest tests passed, including generated DDL and migrations against disposable PostgreSQL 16.9 databases. Alembic upgrade and metadata comparison passed.
- PostgreSQL integration tests reuse the fixture's connection settings for SQLAlchemy inspection, including authentication to the disposable CI database.
- 6 Vitest tests and 9 Playwright runs passed. The Playwright runs used the built frontend and PostgreSQL and covered the seven user workflows, screenshots, and the browser benchmark.
- Python format and lint checks, frontend lint and TypeScript checks, the production build, and both dependency audits passed.
- Compose built and started locally after the Windows restart. PostgreSQL 16.16 and the API reported healthy, Alembic reported `0001 (head)`, and the browser verified registration, SQL import, version comparison, migration download, and persistence across sign-ins at `http://localhost:8080`. The disposable test account was removed.

See the actual local timing results and reproduction commands. [Benchmarks](docs/BENCHMARKS.md)
