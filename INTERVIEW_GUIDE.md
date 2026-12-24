# Interview guide

## Five-minute walkthrough

Register and copy the E-commerce example. Show the composite key on order items and the relationships to orders and products. Edit a name and demonstrate undo. Inspect the version history, compare the first two versions, then generate a migration from the second version to the third. Show the column data loss warning and the rollback operation that requires a backfill. Finish by opening the SQL export and downloading a project backup.

## Explain the architecture

FastAPI owns authentication, project access, validation, and saved revisions. The browser owns the current draft and undo stack. PostgreSQL stores relational metadata and JSONB documents. The canonical model connects references by stable IDs, while the diagram and SQL renderers resolve those IDs to current object names.

A save matches the client revision in the UPDATE predicate and increments it atomically. The UI captures the submitted snapshot and advances its saved pointer only to that snapshot. This lets a newer local draft remain dirty when the earlier save returns.

## Questions to prepare

| Question | Points to cover |
| --- | --- |
| Why JSONB? | The app reads and writes bounded documents and snapshots as units. Relational owners, revisions and snapshot ordinals still need database constraints. |
| How do you detect renames? | Compare stable IDs within related snapshots. Use qualified names for independently imported documents and explicit one-to-one mappings for ambiguous renames. |
| How do you handle cycles? | Drop foreign keys before key or column mutations. Create tables and eligible referenced keys before attaching foreign keys. |
| What can migration review guarantee? | The plan describes intended structural changes. Verification against data, lock impact, external dependencies, and backups belongs to the operator. |
| Why can a rollback be blocked? | Deleted data is absent and a required column on an existing table may need a backfill. Unknown casts and identity sequence changes need explicit handling. |
| What is untrusted? | Uploaded SQL, imported JSON, descriptions, identifiers, and expression input. Imports are parsed and the application has no user database execution endpoint. |
| What scales with schema size? | Validation traverses structural objects, comparison builds ID indexes, and canvas rendering depends on visible nodes. Bounded history and debounced validation limit draft work. |

Use the recorded benchmark measurements as local development results. [Benchmarks](docs/BENCHMARKS.md)
