# Engineering decision log

| Decision | Alternative considered | Rationale and trade-off |
| --- | --- | --- |
| Relational metadata and JSONB schema documents | Normalize each table, column, and graph object into its own rows | Whole-document snapshots and atomic working updates stay simple. Object-level querying and concurrent subsection edits are outside the persistence model. |
| Stable IDs plus explicit import rename mappings | Match objects by name everywhere or infer renames with similarity scores | IDs preserve relationships and rename meaning. Independent imports can be compared by qualified names, with humans resolving ambiguity. |
| Bounded DDL grammar plus SQLGlot expression parsing | Implement the entire PostgreSQL grammar or execute a dump into a temporary database | Text-only parsing exposes fewer execution capabilities. Unsupported statements and expression forms need explicit diagnostics. |
| Deferred foreign-key DDL | Topologically sort tables and emit foreign keys inline | Separate attachment works for cycles and self references. Plans use multiple DDL statements for each affected table. |
| Project revision checks and immutable saved versions | Last-writer-wins persistence or automatic snapshots per edit | A conditional write detects competing tabs. Users choose when to preserve history and resolve draft conflicts explicitly. |
| Deterministic column layout and React Flow | Add a general graph-layout solver and separate diagram data model | The canonical document remains authoritative. Larger schemas may need manual positioning. |
| Host schema review tooling entirely within one app | External design services or a direct connection to arbitrary databases | Self-hosting is straightforward, and data-level verification stays with the operator. Authentication rate limits are local to a process. |
