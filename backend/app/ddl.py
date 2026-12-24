"""Render PostgreSQL DDL as text. No execution facilities belong in this module."""

from .expressions import expression
from .schema import TYPES, Column, Constraint, Index, Schema, Table, type_name
from .validation import blocking


def quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def qualify(namespace: str, name: str) -> str:
    return f"{quote(namespace)}.{quote(name)}"


def table_name(table: Table) -> str:
    return qualify(table.namespace, table.name)


def literal(value: str) -> str:
    return "E'" + value.replace("\\", "\\\\").replace("'", "''") + "'"


def data_type(column: Column) -> str:
    kind = type_name(column.type)
    if kind not in TYPES:
        raise ValueError(f"Unsupported PostgreSQL type: {column.type}")
    params = ", ".join(map(str, column.parameters))
    return f"{kind}({params})" if params else kind


def column_sql(column: Column) -> str:
    parts = [quote(column.name), data_type(column)]
    if column.identity:
        parts.append(f"GENERATED {column.identity} AS IDENTITY")
    if column.default is not None:
        parts.append("DEFAULT " + expression(column.default))
    if not column.nullable:
        parts.append("NOT NULL")
    return " ".join(parts)


def columns_sql(table: Table, ids: list[str]) -> str:
    columns = {column.id: column.name for column in table.columns}
    return ", ".join(quote(columns[column]) for column in ids)


def constraint_sql(table: Table, key: Constraint, tables: dict[str, Table]) -> str:
    prefix = f"CONSTRAINT {quote(key.name)}"
    if key.kind == "check":
        return f"{prefix} CHECK ({expression(key.expression or '', check=True)})"
    local = columns_sql(table, key.columns)
    if key.kind == "primary":
        return f"{prefix} PRIMARY KEY ({local})"
    if key.kind == "unique":
        return f"{prefix} UNIQUE ({local})"
    target = tables[key.target or ""]
    remote = columns_sql(target, key.target_columns)
    return (
        f"{prefix} FOREIGN KEY ({local}) REFERENCES {table_name(target)} ({remote}) "
        f"ON DELETE {key.on_delete} ON UPDATE {key.on_update}"
    )


def create_table(table: Table) -> str:
    definitions = ",\n    ".join(column_sql(col) for col in table.columns)
    return (
        f"CREATE TABLE {table_name(table)} (\n    {definitions}\n);" if definitions else f"CREATE TABLE {table_name(table)} ();"
    )


def add_constraint(table: Table, key: Constraint, tables: dict[str, Table]) -> str:
    return f"ALTER TABLE {table_name(table)} ADD {constraint_sql(table, key, tables)};"


def create_index(table: Table, index: Index) -> str:
    keys = ", ".join(f"{columns_sql(table, [key.column])} {key.order}" for key in index.columns)
    unique = "UNIQUE " if index.unique else ""
    return f"CREATE {unique}INDEX {quote(index.name)} ON {table_name(table)} ({keys});"


def comment(table: Table, col: Column | None = None) -> str:
    name = table_name(table)
    if col:
        return f"COMMENT ON COLUMN {name}.{quote(col.name)} IS {literal(col.description) if col.description else 'NULL'};"
    return f"COMMENT ON TABLE {name} IS {literal(table.description) if table.description else 'NULL'};"


def ddl(schema: Schema) -> str:
    errors = blocking(schema)
    if errors:
        raise ValueError("; ".join(issue.description for issue in errors[:8]))
    tables = sorted(schema.tables, key=lambda item: (item.namespace, item.name))
    by_id = {table.id: table for table in tables}
    statements = [f"CREATE SCHEMA IF NOT EXISTS {quote(ns)};" for ns in sorted(set(schema.namespaces) - {"public"})]
    statements.extend(create_table(table) for table in tables)
    for table in tables:
        statements.extend(
            add_constraint(table, key, by_id)
            for key in sorted(table.constraints, key=lambda item: item.name)
            if key.kind != "foreign"
        )
        statements.extend(create_index(table, index) for index in sorted(table.indexes, key=lambda item: item.name))
    for table in tables:
        statements.extend(
            add_constraint(table, key, by_id)
            for key in sorted(table.constraints, key=lambda item: item.name)
            if key.kind == "foreign"
        )
        if table.description:
            statements.append(comment(table))
        statements.extend(comment(table, col) for col in table.columns if col.description)
    return "\n\n".join(statements) + ("\n" if statements else "")
