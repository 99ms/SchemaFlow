"""PostgreSQL structural diagnostics over the canonical model."""

import re
from collections import Counter
from dataclasses import asdict, dataclass

from .expressions import check_names, expression
from .schema import INTEGERS, TYPES, Schema, type_name


@dataclass(frozen=True)
class Issue:
    code: str
    severity: str
    table_id: str
    column_id: str | None
    description: str
    explanation: str
    resolution: str
    element_id: str | None = None


def health(schema: Schema) -> dict:
    issues = validate(schema)
    degrees = dict.fromkeys((table.id for table in schema.tables), 0)
    constraints = [part for table in schema.tables for part in table.constraints]
    foreign = [part for part in constraints if part.kind == "foreign"]
    for table in schema.tables:
        for part in table.constraints:
            if part.kind == "foreign":
                for endpoint in {table.id, part.target}:
                    if endpoint in degrees:
                        degrees[endpoint] += 1
    return {
        "tables": len(schema.tables),
        "columns": sum(len(table.columns) for table in schema.tables),
        "relationships": len(foreign),
        "constraints": len(constraints),
        "indexes": sum(len(table.indexes) for table in schema.tables),
        "errors": sum(item.severity == "error" for item in issues),
        "warnings": sum(item.severity == "warning" for item in issues),
        "missing_primary_keys": sum(item.code == "missing-primary" for item in issues),
        "missing_fk_indexes": sum(item.code == "unindexed-foreign" for item in issues),
        "connectivity": sorted(
            ({"id": table.id, "name": f"{table.namespace}.{table.name}", "count": degrees[table.id]} for table in schema.tables),
            key=lambda item: (-item["count"], item["name"]),
        ),
        "issues": [asdict(item) for item in issues],
    }


def validate(schema: Schema) -> list[Issue]:
    results: list[Issue] = []
    tables = {table.id: table for table in schema.tables}
    ids = Counter(item.id for table in schema.tables for item in (table, *table.columns, *table.constraints, *table.indexes))
    relations = Counter((table.namespace, table.name) for table in schema.tables)
    for table in schema.tables:
        relations.update((table.namespace, index.name) for index in table.indexes)
        relations.update((table.namespace, key.name) for key in table.constraints if key.kind in {"primary", "unique"})
    column_maps = {table.id: {col.id: col for col in table.columns} for table in schema.tables}
    uniqueness = {
        table.id: {frozenset(key.columns) for key in table.constraints if key.kind in {"primary", "unique"}}
        | {frozenset(item.column for item in idx.columns) for idx in table.indexes if idx.unique}
        for table in schema.tables
    }
    for table in schema.tables:

        def issue(code, detail, explanation, resolution, severity="error", column=None, element_id=None, table_id=table.id):
            results.append(Issue(code, severity, table_id, column, detail, explanation, resolution, element_id))

        if table.namespace not in schema.namespaces:
            issue(
                "missing-namespace",
                "Namespace is missing",
                "The table belongs to an undeclared namespace.",
                "Declare its namespace.",
            )
        if relations[table.namespace, table.name] > 1:
            issue(
                "duplicate-relation",
                "Duplicate relation name",
                "PostgreSQL shares relation names within a namespace.",
                "Choose a distinct name.",
            )
        names = Counter(col.name for col in table.columns)
        key_names = Counter(key.name for key in table.constraints)
        columns = column_maps[table.id]
        primary = [key for key in table.constraints if key.kind == "primary"]
        primary_columns = {column for key in primary for column in key.columns}
        paths = [tuple(key.columns) for key in table.constraints if key.kind in {"primary", "unique"}]
        paths.extend(tuple(item.column for item in idx.columns) for idx in table.indexes)
        if not primary:
            issue(
                "missing-primary",
                "No primary key",
                "A primary key gives each row a stable identifier.",
                "Consider a primary key.",
                "warning",
            )
        if len(primary) > 1:
            issue(
                "multiple-primary",
                "Multiple primary keys",
                "A table supports one primary key, including composite keys.",
                "Combine or remove primary keys.",
            )
        if len(columns) > 60:
            issue(
                "wide-table",
                "Wide table",
                "Many columns can make a table harder to maintain.",
                "Review the groups of data stored together.",
                "suggestion",
            )
        if not re.fullmatch(r"[a-z][a-z0-9_]*", table.name):
            issue(
                "name-style",
                "Table name uses a different style",
                "Quoted names can require extra care in queries.",
                "Consider lowercase snake_case.",
                "suggestion",
            )
        for item in (table, *table.columns, *table.indexes, *table.constraints):
            if ids[item.id] > 1:
                issue(
                    "duplicate-id",
                    f"Duplicate internal ID for {item.name}",
                    "References must identify one object.",
                    "Assign a unique ID.",
                )
            if len(item.name.encode()) > 63:
                issue(
                    "identifier-length",
                    f"Identifier exceeds 63 bytes: {item.name}",
                    "PostgreSQL truncates long identifiers.",
                    "Shorten the identifier.",
                )
        if len(table.namespace.encode()) > 63:
            issue(
                "identifier-length",
                "Namespace exceeds 63 bytes",
                "PostgreSQL truncates long identifiers.",
                "Shorten the namespace.",
            )
        for col in table.columns:

            def column_issue(code, detail, explanation, resolution, severity="error", column=col.id, report=issue):
                report(code, detail, explanation, resolution, severity, column)

            if names[col.name] > 1:
                column_issue(
                    "duplicate-column",
                    f"Duplicate column {col.name}",
                    "Names must be unique within a table.",
                    "Rename one column.",
                )
            kind = type_name(col.type)
            params = col.parameters
            valid = not params or (
                (kind in {"CHAR", "VARCHAR"} and len(params) == 1 and 1 <= params[0] <= 10485760)
                or (kind == "NUMERIC" and 1 <= params[0] <= 1000 and (len(params) == 1 or -1000 <= params[1] <= 1000))
                or (kind in {"TIME", "TIMESTAMP", "TIMESTAMPTZ"} and len(params) == 1 and 0 <= params[0] <= 6)
            )
            if kind not in TYPES:
                column_issue(
                    "unsupported-type",
                    f"Review the type of {col.name}",
                    f"{col.type} is preserved for inspection.",
                    "Select a supported type before generating SQL.",
                    "warning",
                )
            elif not valid:
                column_issue(
                    "type-parameters",
                    f"Invalid type parameters on {col.name}",
                    "The chosen type does not accept these parameters.",
                    "Review the PostgreSQL parameter range.",
                )
            if (col.id in primary_columns or col.identity) and col.nullable:
                column_issue(
                    "nullable-key",
                    f"{col.name} must be non-nullable",
                    "Primary key and identity columns require NOT NULL.",
                    "Turn off Nullable.",
                )
            if col.identity and (kind not in INTEGERS or col.default is not None):
                column_issue(
                    "identity-definition",
                    f"Invalid identity on {col.name}",
                    "Identity requires an integer type and its own sequence default.",
                    "Use an integer type and clear the explicit default.",
                )
            if col.default:
                try:
                    expression(col.default)
                except ValueError as error:
                    column_issue(
                        "unsupported-default",
                        f"Invalid default for {col.name}",
                        str(error),
                        "Enter a supported scalar expression.",
                    )
        for key in table.constraints:
            if key_names[key.name] > 1 or (key.kind in {"primary", "unique"} and relations[table.namespace, key.name] > 1):
                issue(
                    "duplicate-constraint",
                    f"Duplicate constraint {key.name}",
                    "Backing index names must also be unique in the namespace.",
                    "Rename the constraint.",
                )
            if key.kind != "check" and (
                not key.columns or len(set(key.columns)) != len(key.columns) or not set(key.columns) <= columns.keys()
            ):
                issue(
                    "constraint-columns",
                    f"Invalid columns in {key.name}",
                    "Columns must exist and appear once.",
                    "Select valid columns.",
                )
                continue
            if key.kind == "check":
                try:
                    missing = check_names(key.expression or "") - names.keys()
                    if missing:
                        raise ValueError("Unknown CHECK columns: " + ", ".join(sorted(missing)))
                except ValueError as error:
                    issue("invalid-check", f"Invalid CHECK {key.name}", str(error), "Enter a supported predicate.")
            if key.kind in {"primary", "unique", "foreign"} and any(
                type_name(columns[col].type) == "JSON" for col in key.columns
            ):
                issue(
                    "unsupported-key-type",
                    f"JSON is unsupported in {key.name}",
                    "PostgreSQL JSON has no default B-tree equality operator.",
                    "Choose a comparable type such as JSONB.",
                )
            if key.kind == "unique" and any(
                other.id != key.id and other.kind in {"unique", "primary"} and set(other.columns) == set(key.columns)
                for other in table.constraints
            ):
                issue(
                    "redundant-unique",
                    f"Review {key.name}",
                    "Another key covers the same columns.",
                    "Review whether both constraints are needed.",
                    "suggestion",
                )
            if key.kind != "foreign":
                continue
            if key.target not in tables:
                issue(
                    "missing-reference",
                    f"Missing target for {key.name}",
                    "The referenced table no longer exists.",
                    "Select an existing target table.",
                )
                continue
            target = column_maps[key.target]
            if (
                len(key.columns) != len(key.target_columns)
                or len(set(key.target_columns)) != len(key.target_columns)
                or not set(key.target_columns) <= target.keys()
            ):
                issue(
                    "foreign-columns",
                    f"Invalid referenced columns in {key.name}",
                    "The target columns must exist and pair one-to-one with the source columns.",
                    "Review the ordered column pairs.",
                )
                continue
            if frozenset(key.target_columns) not in uniqueness[key.target]:
                issue(
                    "foreign-unique-target",
                    f"{key.name} needs a unique target",
                    "PostgreSQL references require an eligible primary key or unique key.",
                    "Select or create a unique key on the target columns.",
                )
            for source_id, target_id in zip(key.columns, key.target_columns, strict=True):
                source_type, target_type = type_name(columns[source_id].type), type_name(target[target_id].type)
                if source_type != target_type and not {source_type, target_type} <= INTEGERS:
                    issue(
                        "foreign-type-mismatch",
                        f"Incompatible types in {key.name}",
                        f"{source_type} and {target_type} are outside the supported compatible pairs.",
                        "Align the column types.",
                        column=source_id,
                    )
            if "SET NULL" in {key.on_delete, key.on_update} and any(not columns[col].nullable for col in key.columns):
                issue(
                    "foreign-set-null",
                    f"{key.name} cannot set non-nullable columns to NULL",
                    "The foreign-key action conflicts with NOT NULL.",
                    "Change the action or nullability.",
                )
            if "SET DEFAULT" in {key.on_delete, key.on_update} and any(
                not columns[col].nullable and not columns[col].default and not columns[col].identity for col in key.columns
            ):
                issue(
                    "foreign-set-default",
                    f"{key.name} needs a default",
                    "SET DEFAULT would assign NULL to a non-nullable column.",
                    "Set a default or change the action.",
                )
            if not any(set(path[: len(key.columns)]) == set(key.columns) for path in paths):
                issue(
                    "unindexed-foreign",
                    f"No supporting index for {key.name}",
                    "Updates and deletes on the target may scan the referencing table.",
                    "Consider a B-tree index beginning with the foreign-key columns.",
                    "warning",
                    key.columns[0],
                    key.id,
                )
        index_shapes = Counter((tuple((c.column, c.order) for c in idx.columns), idx.unique) for idx in table.indexes)
        for idx in table.indexes:
            members = [item.column for item in idx.columns]
            if relations[table.namespace, idx.name] > 1:
                issue(
                    "duplicate-index",
                    f"Duplicate index {idx.name}",
                    "Table and index names share a namespace.",
                    "Rename the index.",
                )
            if not set(members) <= columns.keys() or len(set(members)) != len(members):
                issue(
                    "index-columns",
                    f"Invalid columns in {idx.name}",
                    "Indexed columns must exist and appear once.",
                    "Choose valid index columns.",
                )
            elif any(type_name(columns[col].type) == "JSON" for col in members):
                issue(
                    "unsupported-index-type",
                    f"JSON is unsupported in {idx.name}",
                    "Simple B-tree indexes require an orderable type.",
                    "Choose another indexed column or use JSONB.",
                )
            if index_shapes[(tuple((c.column, c.order) for c in idx.columns), idx.unique)] > 1:
                issue(
                    "redundant-index",
                    f"Redundant index {idx.name}",
                    "An index has the same columns and ordering.",
                    "Review whether both indexes are needed.",
                    "warning",
                )
    for namespace, count in Counter(schema.namespaces).items():
        if len(namespace.encode()) > 63 or count > 1:
            results.append(
                Issue(
                    "namespace-definition",
                    "error",
                    "",
                    None,
                    f"Invalid namespace {namespace}",
                    "Namespace names must be distinct and at most 63 bytes.",
                    "Review the namespace declarations.",
                )
            )
    return results


def blocking(schema: Schema) -> list[Issue]:
    return [item for item in validate(schema) if item.severity == "error" or item.code == "unsupported-type"]
