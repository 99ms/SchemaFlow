# SchemaFlow repository guide

- Use Python 3.12, Node 24, and PostgreSQL 16. Install dependencies from the checked-in lockfiles.
- Keep the canonical schema, PostgreSQL grammar and generation, and persistence independent. Core schema functions accept documents and never execute SQL.
- Keep diagram positions out of the structural schema. Project-scoped Zustand owns the editor draft and history. TanStack Query owns server reads.
- Preserve stable IDs, explicit rename mapping, project ownership, and revision compare-and-swap semantics.
- Run backend lint and pytest, frontend lint and Vitest, the production build, and the critical Playwright workflows. Use a disposable real PostgreSQL server for generated DDL tests. Exercise the Compose smoke test where the engine is available.
- Update the implementation plan, SQL support matrix, and benchmark documentation when behavior changes.
