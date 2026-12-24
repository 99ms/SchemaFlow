# SchemaFlow architecture

## System

```mermaid
flowchart LR
  Browser["React browser workspace"] -->|Same-origin API| Proxy["Nginx or Vite proxy"]
  Proxy --> API["FastAPI monolith"]
  API --> Auth["Accounts and ownership"]
  API --> Projects["Project persistence"]
  API --> Core["Schema validation, parser, diff, and planner"]
  Projects --> DB[("PostgreSQL")]
  Auth --> DB
```

The browser stores server reads in TanStack Query. A project-scoped Zustand store owns the working schema, coordinates, selection, clipboard, and bounded undo history. React Flow projects nodes and edges from the current schema and layout. Drag previews are transient, and a completed drag records a single undoable operation. The explorer and inspector provide alternate keyboard-accessible entry points.

FastAPI routes validate contracts, load owned resources, and call persistence or pure algorithms. The SQL importer tokenizes a limited statement grammar and delegates expression AST parsing to SQLGlot. The DDL renderer and planner emit text only.

## Application storage

```mermaid
erDiagram
  USER ||--o{ SESSION : has
  USER ||--o{ PROJECT : owns
  PROJECT ||--o{ SCHEMA_VERSION : records
```

Ownership, session expiry, and snapshot ordinals use relational columns and indexes. Working schemas, layouts, and version documents use PostgreSQL JSONB because the app saves and snapshots these values together. Separate layouts keep presentation changes out of structural comparisons. UTC timestamps and per-project snapshot numbers track activity. Snapshot content hashes cover the canonical schema JSON.

A working save updates only the project row with the matching owner and revision. A mismatch returns HTTP 409. The client updates its persisted pointer to the submitted draft and retains any later edits. Making a snapshot allocates the next ordinal in the same transaction. Restoring copies the selected snapshot into a new working revision and preserves the version list.

## Canonical schema format

```mermaid
erDiagram
  SCHEMA ||--o{ NAMESPACE : declares
  NAMESPACE ||--o{ TABLE : contains
  TABLE ||--o{ COLUMN : defines
  TABLE ||--o{ CONSTRAINT : enforces
  TABLE ||--o{ INDEX : defines
  CONSTRAINT }o--o{ COLUMN : references
  INDEX }o--|{ COLUMN : orders
```

Format version 1 models namespace names, tables, columns, constraints, and indexes. Table and column IDs stay stable across edits. Composite key members and indexed columns are ordered. Foreign keys contain local and target IDs plus PostgreSQL update and delete actions. Primary and unique membership are derived from constraints. Coordinates live in a table-ID keyed layout document.

The validator catches malformed identifiers, duplicate objects, broken references, unsupported parameters, and incompatible keys. It reports missing primary keys and indexes as warnings. The API rejects dangling references at persistence boundaries while allowing repairable working drafts to show diagnostics. DDL generation blocks on structural errors and unsupported types.

## Import pipeline

```mermaid
flowchart LR
  Input["Bounded UTF-8 SQL"] --> Lex["Split statements without splitting strings"]
  Lex --> Import["Recognize supported DDL and expressions"]
  Import --> Resolve["Resolve table and column IDs"]
  Resolve --> Validate["Validate and report omitted syntax"]
  Validate --> Preview["User reviews preview"]
  Preview --> Apply["Create project or revision-checked replace"]
```

The preview returns the detected schema, diagnostics, and structural report. Applying the import parses the submitted text again, checks its diagnostics, and verifies ownership and the expected revision for replacements. SQL import has no path into SQLAlchemy execution.

## Comparison

```mermaid
flowchart LR
  Snapshots["Before and after canonical snapshots"] --> Match["Stable IDs, qualified names, explicit mappings"]
  Match --> Diff["Compare object definitions"]
  Diff --> ChangeSet["Structured changes and related foreign keys"]
  ChangeSet --> Viewer["Unified comparison"]
  ChangeSet --> Planner["Migration planning context"]
```

Comparison aligns identities first, then indexes elements by ID. Name matching is used for independent imports. Ambiguous old and new objects are surfaced for explicit mapping. Table and column order changes do not trigger SQL. Constraint and index column order retains relational meaning.

## Migration generation

```mermaid
flowchart TD
  Validate["Validate source and target"] --> DropFK["Remove affected foreign keys"]
  DropFK --> DropKeys["Remove affected local constraints and indexes"]
  DropKeys --> Tables["Drop, move, rename, and create tables"]
  Tables --> Columns["Alter columns and comments"]
  Columns --> AddKeys["Restore keys and indexes"]
  AddKeys --> AddFK["Attach foreign keys"]
  AddFK --> Review["Transaction, risk messages, and preflight queries"]
```

The planner works from the aligned structural definitions to identify affected dependencies, including constraints touched by type changes. It orders those operations separately from change detection. Cycles and self references are supported by deferred FK creation. Unsupported operations block the complete script for that direction, while the review can still show the proposed steps. Reverse planning swaps source and target definitions. Recovery of lost data requires a backup.

## API examples

Registration and login send the configured browser `Origin` and `X-SchemaFlow-CSRF: anonymous`. Authenticated mutations send the returned session CSRF value using that same header. Cookies are set by the server. Endpoints and input schemas are available in `/api/docs`.

| Request | Illustrative response |
| --- | --- |
| `POST /api/projects` with `{"name":"Catalog","description":"Storefront database"}` | 201 with an owned project, empty schema, layout, and revision 1 |
| `PUT /api/projects/{project_id}/working` with `{"revision":1,"schema":{"format_version":1,"dialect":"postgresql","namespaces":["public"],"tables":[]},"layout":{}}` | 200 with `{"revision":2}`, or 409 with a revision conflict |
| `POST /api/import/preview` with `{"sql":"CREATE TABLE products (id BIGINT PRIMARY KEY);"}` | 200 with a schema, diagnostics, and health totals |
| `POST /api/projects/{project_id}/versions` with `{"revision":2,"name":"Initial catalog"}` | 201 with immutable snapshot metadata, schema and layout |
| `POST /api/projects/{project_id}/migration` with `{"before":"<version-id>","after":"working"}` | 200 with forward and reverse plans, risks and SQL when supported |

See the security boundary and trade-offs. [Security](SECURITY.md) · [Decision log](docs/DECISIONS.md)
