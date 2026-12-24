import html

from .ddl import data_type, ddl
from .schema import Schema


def escaped(value: str) -> str:
    return (
        html.escape(value)
        .replace("|", "&#124;")
        .replace("\r", "")
        .replace("\n", " ")
        .replace("`", "&#96;")
        .replace("*", "&#42;")
        .replace("[", "&#91;")
        .replace("]", "&#93;")
    )


def cardinality(table, key) -> str:
    local = set(key.columns)
    unique = any(set(other.columns) <= local for other in table.constraints if other.kind in {"primary", "unique"})
    unique |= any({part.column for part in idx.columns} <= local for idx in table.indexes if idx.unique)
    return "o|" if unique else "o{"


def documentation(schema: Schema, name: str, description: str, kind: str) -> str:
    if kind == "sql":
        return ddl(schema)
    if kind == "json":
        return schema.model_dump_json(indent=2) + "\n"
    tables = sorted(schema.tables, key=lambda t: (t.namespace, t.name))
    ids = {table.id: f"T{index}" for index, table in enumerate(tables, start=1)}
    targets = {table.id: table for table in tables}
    if kind == "mermaid":
        lines = ["erDiagram"]
        for table in tables:
            label = (
                f"{table.namespace}.{table.name}".replace("&", "#38;")
                .replace('"', "#34;")
                .replace("<", "#60;")
                .replace(">", "#62;")
                .replace("\n", " ")
                .replace("\r", " ")
                .replace("[", "#91;")
                .replace("]", "#93;")
                .replace("`", "#96;")
                .replace("\\", "#92;")
            )
            lines.append(f'    {ids[table.id]}["{label}"]')
        for table in tables:
            for key in sorted(table.constraints, key=lambda item: item.name):
                if key.kind == "foreign" and key.target in ids:
                    source = "o|" if any(c.nullable and c.id in key.columns for c in table.columns) else "||"
                    lines.append(f"    {ids[key.target]} {source}--{cardinality(table, key)} {ids[table.id]} : references")
        return "\n".join(lines) + "\n"
    lines = [f"# {escaped(name)}", "", escaped(description), "", "**Dialect** PostgreSQL", ""]
    for table in tables:
        lookup = {col.id: col.name for col in table.columns}
        lines += [
            f"## {escaped(table.namespace)}.{escaped(table.name)}",
            "",
            escaped(table.description),
            "",
            "| Column | Type | Nullable | Default | Identity | Description |",
            "| --- | --- | --- | --- | --- | --- |",
        ]
        for col in table.columns:
            try:
                kind_name = data_type(col)
            except ValueError:
                kind_name = col.type
            values = (
                col.name,
                kind_name,
                "Yes" if col.nullable else "No",
                col.default or "",
                col.identity or "",
                col.description,
            )
            lines.append("| " + " | ".join(escaped(value) for value in values) + " |")
        lines.append("")
        for key in sorted(table.constraints, key=lambda item: item.name):
            members = ", ".join(escaped(lookup.get(col, col)) for col in key.columns)
            text = f"- **{key.kind.title()}** {escaped(key.name)}"
            if members:
                text += f" ({members})"
            if key.expression:
                text += f" {escaped(key.expression)}"
            if key.target in targets:
                target = targets[key.target]
                target_lookup = {col.id: col.name for col in target.columns}
                remote = ", ".join(escaped(target_lookup.get(col, col)) for col in key.target_columns)
                text += f" → {escaped(target.namespace)}.{escaped(target.name)} ({remote}), ON DELETE {key.on_delete}, ON UPDATE {key.on_update}"
            lines.append(text)
        for index in sorted(table.indexes, key=lambda item: item.name):
            members = ", ".join(f"{escaped(lookup.get(part.column, part.column))} {part.order}" for part in index.columns)
            lines.append(f"- **{'Unique index' if index.unique else 'Index'}** {escaped(index.name)} ({members})")
        lines.append("")
    return "\n".join(lines) + "\n"
